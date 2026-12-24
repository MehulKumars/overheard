// The page's handle on the engine worker.

export class EngineError extends Error {}

export class Engine {
  #next = 1; #waiting = new Map(); #send; #stop; #up;
  /** Called after a crash with a fresh, empty engine, so the page can reload its data. */
  onrestart = null;

  constructor() { this.#start(); }

  /** A worker keeps the page smooth. Some places don't allow one, and there the engine runs in the page itself. */
  #start() { this.#up = this.#away().catch(() => this.#here()); this.#up.catch(() => {}); }

  #away() {
    return new Promise((ok, no) => {
      const worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
      let up = false;
      worker.onmessage = ({ data }) => { if (!('up' in data)) this.#hear(data); else if (data.up) { up = true; ok(); } else { worker.terminate(); no(new Error(data.error)); } };
      worker.onerror = (e) => {
        e.preventDefault?.();
        worker.terminate();
        if (!up) { no(new Error('no worker')); return; }
        this.#fail(new EngineError('The engine stopped and was started again. Try once more.'));
        this.#start();
        this.onrestart?.();
      };
      this.#send = (message, transfer) => worker.postMessage(message, transfer);
      this.#stop = () => worker.terminate();
    });
  }

  async #here() {
    const { engine } = await import('./engine-core.js');
    const { ready, handle } = engine((message) => this.#hear(message));
    this.#send = handle;
    this.#stop = () => {};
    try { await ready; } catch (e) { throw new EngineError(e instanceof TypeError || e instanceof WebAssembly.CompileError ? 'The engine couldn\'t start. Overheard needs a browser from 2023 or later with WebAssembly turned on.' : e.message); }
  }

  #hear(data) {
    const w = this.#waiting.get(data.id);
    if (!w) return;
    if ('progress' in data) { w.progress?.(data.progress); return; }
    this.#waiting.delete(data.id);
    if (data.crashed) this.#crash(w, data.error);
    else if ('error' in data) w.reject(new EngineError(data.error));
    else w.resolve(data.result);
  }

  #fail(why) { const all = [...this.#waiting.values()]; this.#waiting.clear(); for (const w of all) w.reject(why); }

  async #crash(first, detail) {
    console.error('Engine stopped:', detail);
    this.#stop();
    const rest = [...this.#waiting.values()];
    this.#waiting.clear();
    this.#start();
    try { await this.onrestart?.(); } catch (e) { console.error(e); }
    const why = new EngineError('That was more than this browser tab could hold, so it was stopped. Your saved collection is safe. Try again with a filter, a date range or a smaller file.');
    first.reject(why);
    for (const w of rest) w.reject(why);
  }

  call(op, params = {}, { data, source, progress } = {}) {
    return new Promise((resolve, reject) => {
      const request = { op, now: Math.floor(Date.now() / 1000), ...params };
      this.#up.then(() => {
        const id = this.#next++;
        this.#waiting.set(id, { resolve, reject, progress });
        this.#send({ id, request, data, source }, data ? [data.buffer] : []);
      }).catch(reject);
    });
  }
}
