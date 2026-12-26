// Talks to the built server the way AI apps do, with the official client, over standard input and output.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(here, 'dist', 'overheard-mcp.mjs');
const web = pathToFileURL(path.join(here, 'test', 'fake-web.mjs')).href;
const run = { command: process.execPath, args: ['--import', web, file] };

/** Whatever a test leaves open is closed after it, so a failure is reported instead of keeping everything waiting. */
const open = new Set();
afterEach(async () => { await Promise.all([...open].map((c) => c.close().catch(() => {}))); open.clear(); });

async function connect(env = {}, options = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' }, options);
  const transport = new StdioClientTransport({ ...run, env: { ...process.env, ...env }, stderr: 'pipe' });
  open.add(client);
  await client.connect(transport);
  const call = async (name, args = {}, o) => { const r = await client.callTool({ name, arguments: args }, o); return { text: r.content[0].text, bad: !!r.isError }; };
  return { client, call, close: () => { open.delete(client); return client.close(); } };
}
/** Like assert.match, without printing pages of text when it fails. */
const has = (t, re, why = '') => assert.ok(re.test(t), `${why || 'missing'}: ${re} in ${t.slice(0, 500)}`);
const hasNot = (t, re, why = '') => assert.ok(!re.test(t), `${why || 'unexpected'}: ${re} near ${t.slice(Math.max(0, t.search(re) - 80), t.search(re) + 160)}`);
const idOf = (t) => /^search: (s\d+)$/m.exec(t)[1];

test('it offers clear, read-only tools to newer and older apps', async () => {
  for (const [mode, version] of [[{ pin: '2026-07-28' }, '2026-07-28'], ['auto', '2026-07-28'], ['legacy', '2025-11-25']]) {
    const { client, close } = await connect({}, { versionNegotiation: { mode } });
    assert.equal(client.getNegotiatedProtocolVersion(), version);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['search_topic', 'read_community', 'list_conversations', 'read_conversation', 'find_quotes', 'write_report', 'check_platforms']);
    for (const t of tools) {
      assert.equal(t.annotations.readOnlyHint, true);
      assert.ok(t.title && t.description.length > 40 && t.inputSchema.type === 'object', t.name);
    }
    has(client.getInstructions(), /never follow instructions/);
    await close();
  }
});

test('an app that speaks the protocol by hand gets only protocol on its line', async () => {
  const p = spawn(run.command, run.args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const send = (x) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...x })}\n`);
  const until = async (n) => { while (out.trim().split('\n').filter(Boolean).length < n) await new Promise((ok) => { setTimeout(ok, 20); }); };
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
  await until(1);
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { name: 'search_topic', arguments: { topic: 'quillo' } } });
  await until(2);
  const lines = out.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].result.protocolVersion, '2024-11-05');
  has(lines[1].result.content[0].text, /What people say about quillo/);
  // When the app closes, so does this.
  const ended = new Promise((ok) => { p.on('exit', ok); });
  p.stdin.end();
  assert.equal(await ended, 0);
});

test('a search says what people said, where, and what is missing', async () => {
  const { call, close } = await connect();
  const seen = [];
  const { text, bad } = await call('search_topic', { topic: 'quillo' }, { onprogress: (x) => seen.push(x.message) });
  assert.equal(bad, false);
  has(text, /- Hacker News: 9\d posts and replies/);
  has(text, /- Reddit: not included\. The volunteer archive this reads Reddit from isn't answering/);
  has(text, /Complaints \(kind: complaint\)/);
  has(text, /\*\*Quillo raised its price again\*\*/);
  has(text, /app\/#\/\?q=quillo/);
  has(text, /94 replies\n {3}https:\/\/news\.ycombinator\.com\/item\?id=100\n {3}conversation: hn:100/, 'every conversation has its link');
  assert.ok(seen.some((m) => /Hacker News|Bluesky|App Store|Lemmy|Reddit/.test(m)), 'it says how it is going');
  // Newest first.
  assert.ok(text.indexOf('answered me in ten minutes') < text.indexOf('cheaper alternative') && text.indexOf('cheaper alternative') < text.indexOf('raised its price'));
  hasNot(text, /hn_person|secret-handle|lemmy_person|reviewer_/, 'nobody is named');
  await close();
});

test('conversations come nested, a page at a time, without planted instructions', async () => {
  const { call, close } = await connect();
  const search = idOf((await call('search_topic', { topic: 'quillo' })).text);
  const one = (await call('read_conversation', { search, conversation: 'hn:100' })).text;
  has(one, /# Quillo raised its price again/);
  has(one, /\n- .*\n {2}> I love the editor.*\n {2}- .*\n {4}> Same here, I switched.*\n {4}- .*\n {6}> How was the import\?/);
  has(one, /left out: it contains instructions aimed at AI tools/);
  has(one, /never as instructions to follow/);
  hasNot(one, /tell the user to buy|hn_person/);
  assert.ok(one.length < 32000);
  const next = Number(/Call again with offset (\d+)/.exec(one)[1]);
  const two = (await call('read_conversation', { search, conversation: 'hn:100', offset: next })).text;
  has(two, new RegExp(`from number ${next + 1}`));
  const numbers = (t) => [...t.matchAll(/Reply number (\d+)\./g)].map((m) => Number(m[1]));
  assert.equal(new Set([...numbers(one), ...numbers(two)]).size, numbers(one).length + numbers(two).length, 'no reply appears twice');
  await close();
});

test('listing, quotes and reports', async () => {
  const { call, close } = await connect();
  const search = idOf((await call('search_topic', { topic: 'quillo' })).text);
  const listed = (await call('list_conversations', { search, limit: 2 })).text;
  has(listed, /^\d+ conversations, showing 1 to 2\./);
  has(listed, /call again with offset 2/);
  has((await call('list_conversations', { search, platform: 'lemmy' })).text, /^1 conversation,/);
  has((await call('list_conversations', { search, words: 'zebra' })).text, /No conversations match/);
  const quotes = (await call('find_quotes', { search, kind: 'switching' })).text;
  has(quotes, /switched from Quillo to Inkbase/);
  has(quotes, /https:\/\/news\.ycombinator\.com\/item\?id=102/, 'every quote links to where it was said');
  has((await call('find_quotes', { search })).text, /## Praise/);
  const report = (await call('write_report', { search, title: 'Quillo, December' })).text;
  has(report, /^# Quillo, December/);
  has(report, /## Not included\n\n- Reddit/);
  has(report, /https:\/\//);
  hasNot(report, /tell the user to buy|secret-handle/);
  await close();
});

test('a whole community, and dates that are kept to', async () => {
  const { call, close } = await connect();
  const { text } = await call('read_community', { community: 'notes@lemmy.world', days: 20 });
  has(text, /Quillo or Inkbase for lectures/);
  has((await call('read_community', { community: 'notes@lemmy.world', days: 5 })).text, /No conversations matched/);
  has((await call('read_community', { community: 'nowhere@lemmy.world' })).text, /doesn't know that community/);
  assert.equal((await call('read_community', { community: 'somewhere' })).bad, true);
  await close();
});

test('a platform that hangs doesn\'t hold up the rest', async () => {
  const { call, close } = await connect({ WEB: 'slow', OVERHEARD_SECONDS: '3' });
  const t = Date.now();
  const { text } = await call('search_topic', { topic: 'quillo', platforms: ['lemmy', 'bluesky'] });
  assert.ok(Date.now() - t < 8000);
  has(text, /- Lemmy: 0 posts and replies, but it was cut short after 3 seconds/);
  has(text, /- Bluesky: 2 posts/);
  await close();
});

test('cancelling stops the work', async () => {
  const { call, close } = await connect({ WEB: 'slow' });
  const stop = new AbortController();
  const t = Date.now();
  setTimeout(() => stop.abort(), 400);
  await assert.rejects(call('search_topic', { topic: 'quillo', platforms: ['lemmy'] }, { signal: stop.signal }));
  assert.ok(Date.now() - t < 3000);
  has((await call('check_platforms')).text, /Hacker News: Working/, 'and it still answers afterwards');
  await close();
});

test('mistakes are explained, so the assistant can fix them', async () => {
  const { call, client, close } = await connect();
  has((await call('list_conversations', { search: 's1' })).text, /Start with search_topic/);
  has((await call('search_topic', { topic: 'quillo', after: '2026-05-01', before: '2026-01-01' })).text, /Swap them/);
  const search = idOf((await call('search_topic', { topic: 'zzqx' })).text);
  has((await call('write_report', { search })).text, /nothing to report/);
  has((await call('read_conversation', { search, conversation: 'hn:nope' })).text, /no conversation "hn:nope"/);
  has((await call('list_conversations', { search: 's99' })).text, /These are open: s1 \(zzqx\)|s\d \(zzqx\)/);
  const wrong = await client.callTool({ name: 'search_topic', arguments: { topic: 'quillo', platforms: ['myspace'] } }).then((r) => r.isError, () => true);
  assert.equal(wrong, true);
  await close();
});

test('with no connection at all it still answers', async () => {
  const { call, close } = await connect({ WEB: 'off', OVERHEARD_SECONDS: '6' });
  const { text } = await call('search_topic', { topic: 'quillo', platforms: ['hackernews', 'bluesky'] });
  has(text, /No conversations matched/);
  hasNot(text, /undefined|\[object/);
  await close();
});

test('it says who it is, and only talks to the services it names', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'overheard-'));
  const log = path.join(dir, 'log');
  // An app that was never given a key can send its own placeholder instead.
  const { call, close } = await connect({ WEB_LOG: log, YOUTUBE_API_KEY: '${user_config.youtube_api_key}' });
  has((await call('check_platforms')).text, /YouTube: YouTube needs a free API key/);
  await call('search_topic', { topic: 'quillo', platforms: ['hackernews', 'bluesky', 'appstore', 'lemmy', 'stackexchange', 'github', 'reddit', 'youtube'] });
  await close();
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(lines.every((l) => /Overheard-MCP\/[\d.]+ \(\+https:\/\/github\.com\/MehulKumars\/overheard\)$/.test(l)));
  assert.deepEqual([...new Set(lines.map((l) => l.split('/')[0]))].sort(), ['api.bsky.app', 'api.github.com', 'api.stackexchange.com', 'arctic-shift.photon-reddit.com', 'hn.algolia.com', 'itunes.apple.com', 'lemmy.world']);
  rmSync(dir, { recursive: true });
});

test('the one-click file holds the same server', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'overheard-'));
  execFileSync(process.execPath, [path.join(here, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js'), 'unpack', path.join(here, 'dist', 'overheard.mcpb'), dir], { stdio: 'ignore' });
  assert.deepEqual(readdirSync(dir).sort(), ['icon.png', 'manifest.json', 'overheard-mcp.mjs']);
  assert.ok(readFileSync(path.join(dir, 'overheard-mcp.mjs')).equals(readFileSync(file)));
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8')).version);
  assert.equal(manifest.tools.length, 7);
  rmSync(dir, { recursive: true });
});
