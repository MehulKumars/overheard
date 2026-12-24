// The page's handle on the engine worker.

export class EngineError extends Error {}

export class Engine {
  #worker; #next = 1; #waiting = new Map();
  /** Called after a crash with a fresh, empty engine, so the page can reload its data. */
  onrestart = null;

  constructor() { this.#start(); }

  #start() {
    this.#worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
    this.#worker.onmessage = ({ data }) => {
      const w = this.#waiting.get(data.id);
      if (!w) return;
      if ('progress' in data) { w.progress?.(data.progress); return; }
      this.#waiting.delete(data.id);
      if (data.crashed) this.#crash(w, data.error);
      else if ('error' in data) w.reject(new EngineError(data.error));
      else w.resolve(data.result);
    };
    this.#worker.onerror = (e) => {
      e.preventDefault?.();
      const all = [...this.#waiting.values()];
      this.#waiting.clear();
      for (const w of all) w.reject(new EngineError('The engine couldn\'t start. Overheard needs a browser from 2023 or later with WebAssembly turned on.'));
    };
  }

  async #crash(first, detail) {
    console.error('Engine stopped:', detail);
    this.#worker.terminate();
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
      const id = this.#next++;
      this.#waiting.set(id, { resolve, reject, progress });
      const request = { op, now: Math.floor(Date.now() / 1000), ...params };
      this.#worker.postMessage({ id, request, data, source }, data ? [data.buffer] : []);
    });
  }
}
