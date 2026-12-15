#!/usr/bin/env node
// Thin MCP stdio wrapper for a Meta-MCP Builder app tool manifest.
//   node app-mcp-server.mjs --manifest ~/Kick/Apps/<app>/manifest.json
// Uses MCP SDK v2 (@modelcontextprotocol/server, 2026-07-28 spec). The manifest is only read here; the hands helper is
// never started until a tool call actually needs it.
import path from 'node:path';
import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadToolsFromManifest, runTool } from './apptools.mjs';

const args = process.argv.slice(2);
const arg = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const manifestArg = process.env.KICK_APPTOOL_MANIFEST || arg('--manifest');
if (!manifestArg) {
  console.error('usage: app-mcp-server.mjs --manifest <manifest.json>');
  process.exit(2);
}
const manifestPath = path.resolve(manifestArg);
const loaded = loadToolsFromManifest(manifestPath);

export function buildServer() {
  const server = new McpServer({ name: `kick-app-${(loaded.app?.id || loaded.name || 'tools').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}`, version: '1.0.0' });
  for (const tool of loaded.tools) {
    server.registerTool(tool.name, {
      title: tool.title ?? tool.name,
      description: tool.description,
      inputSchema: fromJsonSchema(tool.inputSchema),
      annotations: tool.annotations,
      _meta: {
        'kick/requiresApproval': tool.requiresApproval,
        'kick/app': tool.app?.id ?? loaded.app?.id ?? null,
        'kick/schemaVersion': tool.schemaVersion ?? 1,
      },
    }, async (input) => {
      try {
        // Kick's MCP client asks the user before calling a non-read-only tool (annotations above). The wrapper passes
        // the resulting host invocation through; the runtime itself still enforces the hard-coded risky-label blocklist.
        const result = await runTool(tool, input ?? {}, { manifestPath, appDir: loaded.dir, approved: true });
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: String(e?.message ?? e) }] };
      }
    });
  }
  return server;
}

serveStdio(buildServer);
