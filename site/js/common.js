// What every source needs: polite fetching, reading a search the way the engine does, and doing several things at once.

/** An error whose message is meant for the person using the app. */
export class Plain extends Error { constructor(message, code = '') { super(message); this.code = code; } }

export const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

/**
 * A signal that stops after `ms`, or as soon as `signal` does. AbortSignal.any does the same in one line, but
 * Node 20 can forget it when it tidies up memory, and then a service that hangs is never given up on.
 */
export function within(ms, signal) {
  const c = new AbortController();
  const end = (why) => { clearTimeout(clock); signal?.removeEventListener('abort', stop); c.abort(why); };
  const stop = () => end(signal.reason);
  const clock = setTimeout(() => end(new DOMException('That took too long.', 'TimeoutError')), ms);
  // Outside a browser, a clock that's still running would keep the program from closing.
  clock.unref?.();
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop);
  return c.signal;
}

const lastCall = new Map();

/** Fetch JSON politely: spaced out, retried when the server is busy, and explained when it fails. */
export async function get(url, { name, gap = 250, signal, say = () => {}, explain = {}, tries = 4 }) {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
    lastCall.set(host, Date.now() + Math.max(0, wait));
    if (wait > 0) await sleep(wait, signal);
    let res;
    try { res = await fetch(url, { signal: within(45000, signal), credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (attempt < Math.min(2, tries - 1) && navigator.onLine !== false) { say(`${name} didn't answer. Trying again…`); await sleep(2000 * (attempt + 1), signal); continue; }
      throw new Plain(navigator.onLine === false ? 'You\'re offline.' : `${name} isn't answering. It may be down, or blocked by your network or an extension.`);
    }
    if (res.ok) { try { return await res.json(); } catch { throw new Plain(`${name} sent something unreadable. Try again in a minute.`); } }
    const body = await res.json().catch(() => ({}));
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const detail = [body?.error_message, body?.error?.message, body?.error, body?.message].find((x) => typeof x === 'string') ?? '';
    const special = explain[res.status] ?? explain[reason];
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    if (limited || [500, 502, 503, 504, 520, 522, 524].includes(res.status)) {
      const reset = Number(res.headers.get('retry-after')) || (Number(res.headers.get('x-ratelimit-reset')) || 0);
      const secs = Math.max(reset > 1e9 ? reset - Date.now() / 1000 : reset, 5 * 3 ** attempt);
      if (attempt < tries - 1 && secs <= 90) { say(`${name} asked us to slow down. Waiting ${Math.ceil(secs)} seconds…`); await sleep(secs * 1000, signal); continue; }
      throw new Plain(limited ? `${name}'s request limit is used up. Try again ${secs > 3600 ? 'later today' : `in about ${Math.max(1, Math.ceil(secs / 60))} minutes`}.` : `${name} is down right now${detail ? ` and says “${detail}”` : ` (error ${res.status})`}. Try again later.`);
    }
    throw new Plain(special ?? (detail ? `${name} said: ${detail}` : `${name} refused the request (error ${res.status}).`));
  }
}

export const url = (base, params) => { const u = new URL(base); for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v); return u.href; };
export const list = (s) => [...new Set(String(s ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
export const epoch = (d) => (d ? Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000) : null);
export const iso = (d) => (d ? `${d}T00:00:00Z` : null);
export const glue = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** "Handshake AI or HAI" is two names for one thing. The engine splits the same way. */
export function names(s) {
  const out = [''];
  let quoted = false;
  for (const w of String(s ?? '').replace(/[“”]/g, '"').split(/\s+/).filter(Boolean)) {
    if (!quoted && (/^or$/i.test(w) || w === '|')) { out.push(''); continue; }
    if ((w.match(/"/g) ?? []).length % 2) quoted = !quoted;
    out.push(`${out.pop()} ${w.replace(/,+$/, '').replaceAll('"', '')}`.trim());
    if (!quoted && w.endsWith(',')) out.push('');
  }
  return [...new Set(out.filter(Boolean))].slice(0, 4);
}
export const many = (s) => s.split(/\s+/).length;
/** Ways to write one name: the phrase itself and, for short names, HandshakeAI as one word. */
export const spellings = (name) => [`"${name}"`, ...(many(name) > 1 && many(name) < 4 ? [glue(name)] : [])];
export const ENOUGH = 15;
export const about = (posts) => posts.filter((p) => p.match > 0);
/** The conversations worth fetching replies for up front. The rest are fetched when someone opens them. */
export const busiest = (found, n) => about([...found.values()]).filter((p) => p.replies > 0).sort((a, b) => b.match - a.match || b.replies - a.replies).slice(0, n);

/** Run several fetches side by side and pass their results on as they come. `get` still spaces out the requests. */
export async function* together(jobs, atOnce) {
  const waiting = [...jobs];
  const live = new Set();
  const step = (x, report) => { x.next = x.run.next(report).then((s) => ({ x, s })); x.next.catch(() => {}); };
  for (;;) {
    while (live.size < atOnce && waiting.length) { const x = { run: waiting.shift()() }; live.add(x); step(x); }
    if (!live.size) return;
    const { x, s } = await Promise.race([...live].map((l) => l.next));
    if (s.done) live.delete(x); else step(x, yield s.value);
  }
}
/** The same small job for many items, with a running count. */
export async function* each(items, atOnce, what, work) {
  let n = 0;
  yield* together(items.map((item) => async function* one() { for await (const s of work(item)) yield { ...s, say: `${what}, ${Math.min(n + 1, items.length)} of ${items.length}`, done: ++n / items.length }; }), atOnce);
}

export const cleanSub = (s) => s.replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/?r\//i, '').split('/')[0].replace(/[^\w]/g, '');

/** The place a name like "r/notes" or "technology@lemmy.world" stands for, or null. */
export function place(text, lemmy = true) {
  const t = text.trim();
  const sub = /^(?:https?:\/\/(?:www\.|old\.)?reddit\.com\/)?\/?r\/(\w{2,})\/?(?:new\/?)?$/i.exec(t);
  if (sub) return { id: 'reddit', name: `r/${cleanSub(sub[1])}`, config: { subs: cleanSub(sub[1]) } };
  if (lemmy && /^!?[\w-]+@[\w-]+(\.[\w-]+)+$/.test(t)) return { id: 'lemmy', name: t.replace(/^!/, ''), config: { community: t.replace(/^!/, '') } };
  return null;
}

/** First words that say nothing about the topic, so names starting with them are no use. */
export const VAGUE = /^(best|good|great|what|when|where|which|does|with|from|that|this|make|making|free|cheap|cheapest|using|need|help|real|about|should|online|budget|like|learn|learning|most|more|other|high|small)$/;
/** The ones to switch on without being asked. Tiny ones named after something else are easy to add by hand. */
export const obvious = (found) => found.filter((s) => s.own).slice(0, 3);
