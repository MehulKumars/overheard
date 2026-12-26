// Loads the WebAssembly engine and answers questions put to it. Normally runs in a worker (engine-worker.js).
// The MCP server has no page to load it from, so it passes the engine's `bytes` itself.

export function engine(post, bytes) {
  let wasm;
  let file = null;
  let offset = 0;
  let current = 0;
  let lastPanic = '';

  const host = {
    /** The engine asks for the next piece of the file being streamed. */
    read(ptr, len) {
      if (!file) return 0;
      try {
        const part = file.slice(offset, offset + Math.max(len, 0));
        const bytes = new Uint8Array(new FileReaderSync().readAsArrayBuffer(part));
        new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
        offset += bytes.length;
        post({ id: current, progress: offset / file.size });
        return bytes.length;
      } catch { return -1; }
    },
    report(ptr, len) { lastPanic = new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, ptr, len)); },
  };

  const ready = (async () => {
    const url = new URL('../engine.wasm', import.meta.url);
    let made;
    if (bytes) made = await WebAssembly.instantiate(bytes, { host });
    else try { made = await WebAssembly.instantiateStreaming(fetch(url), { host }); } catch {
      // Some servers send the wrong content type for .wasm; load it the long way.
      const res = await fetch(url);
      if (!res.ok) throw new Error(`The engine didn't load (${res.status}). Check your connection and reload.`);
      made = await WebAssembly.instantiate(await res.arrayBuffer(), { host });
    }
    wasm = made.instance.exports;
  })();

  function put(bytes) {
    const ptr = wasm.take_memory(bytes.length);
    new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
    return ptr;
  }

  function call(request, data) {
    const req = new TextEncoder().encode(JSON.stringify(request));
    const rp = put(req);
    const dp = data?.length ? put(data) : 0;
    const out = wasm.call(rp, req.length, dp, data?.length ?? 0);
    const view = new DataView(wasm.memory.buffer);
    const len = view.getUint32(out, true);
    const kind = view.getUint8(out + 4);
    const body = new Uint8Array(wasm.memory.buffer, out + 5, len).slice();
    wasm.give_memory(rp, req.length);
    if (dp) wasm.give_memory(dp, data.length);
    wasm.give_memory(out, len + 5);
    if (kind === 1) return body;
    const text = new TextDecoder().decode(body);
    if (kind === 2) throw new Error(text);
    return JSON.parse(text);
  }

  async function handle({ id, request, data, source }) {
    try {
      await ready;
      current = id;
      file = source ?? null;
      offset = 0;
      const result = call(request, data);
      if (result instanceof Uint8Array) post({ id, result }, [result.buffer]);
      else post({ id, result });
    } catch (e) {
      const crashed = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
      post({ id, error: crashed ? lastPanic || String(e) : e.message, crashed });
    } finally { file = null; }
  }

  return { ready, handle };
}
