#!/usr/bin/env node
// Overheard's MCP server. An AI app starts it on the person's own computer and talks to it over standard input and output.
import './node.mjs';
import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { Ask, INSTRUCTIONS, TOOLS } from '../../site/js/assistant.js';
import { desk } from './desk.mjs';
import { version } from '../package.json';

const searches = desk({ patience: Number(process.env.OVERHEARD_SECONDS) || undefined });
const text = (t, isError) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

serveStdio(() => {
  const server = new McpServer({ name: 'overheard', title: 'Overheard', version, websiteUrl: 'https://mehulkumars.github.io/overheard/' }, { instructions: INSTRUCTIONS });
  for (const t of TOOLS) {
    // Nothing here changes anything, anywhere. It does read from the open internet.
    server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: fromJsonSchema(t.inputSchema), annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } }, async (args, { mcpReq }) => {
      const token = mcpReq._meta?.progressToken;
      let n = 0;
      let last = 0;
      const say = (message) => {
        if (token == null || Date.now() - last < 400) return;
        last = Date.now();
        mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: ++n, message } }).catch(() => {});
      };
      try { return text(await t.run(args ?? {}, searches, { signal: mcpReq.signal, say })); } catch (e) {
        if (mcpReq.signal.aborted) return text('Cancelled.', true);
        if (!(e instanceof Ask)) console.error(e);
        return text(e instanceof Ask ? e.message : `That didn't work: ${e.message}`, true);
      }
    });
  }
  return server;
}, { onerror: (e) => console.error(e.message) });
console.error(`Overheard ${version} is ready.`);
