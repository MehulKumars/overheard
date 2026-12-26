// Asks the real services through the built server, the way an assistant would: node build.mjs && node test/live.mjs [topic]
import assert from 'node:assert/strict';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const topic = process.argv[2] || 'obsidian notes';
const client = new Client({ name: 'live-check', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, '..', 'dist', 'overheard-mcp.mjs')], env: process.env, stderr: 'inherit' }));
const call = async (name, args = {}) => {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args }, { timeout: 90000 });
  const { text } = r.content[0];
  console.log(`\n===== ${name} ${JSON.stringify(args)}: ${((Date.now() - t) / 1000).toFixed(1)} s, ${text.length} characters${r.isError ? ', FAILED' : ''}\n${text.slice(0, 3500)}`);
  assert.ok(!r.isError, name);
  return text;
};
await call('check_platforms');
const found = await call('search_topic', { topic, days: 90 });
const search = /^search: (s\d+)$/m.exec(found)[1];
const talked = await call('list_conversations', { search, sort: 'discussed', limit: 3 });
await call('read_conversation', { search, conversation: /conversation: (\S+)/.exec(talked)[1] });
await call('find_quotes', { search });
await call('write_report', { search });
await call('read_community', { community: 'technology@lemmy.world', days: 2 });
await client.close();
// One service having a bad day is normal. Most of them failing means the fault is here.
const working = [...found.matchAll(/^- (Bluesky|Hacker News|App Store|Lemmy): [\d,]+ post/gm)].map((m) => m[1]);
console.log(`\nBrought something back: ${working.join(', ') || 'nothing'}`);
assert.ok(working.length >= 2, 'fewer than two platforms worked');
