#!/usr/bin/env node
// OPENVINE MCP server - stdio entry point.
//
// Creates the server (tools + resource) and connects it over stdio, so
// Claude Desktop / MCP Inspector can run it as a local subprocess:
//   node dist/server.js
// createServer() is exported for Stage 3, which will reuse the same
// server behind a Streamable HTTP handler instead of stdio.
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { getApi, getStats, listCategories, searchApis, currentDir } from './catalog.js';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';

const SERVER_NAME = 'openvine';
const SERVER_VERSION = '0.1.2';

function textResult(obj: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(obj, null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true };
}

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    'search_apis',
    {
      title: 'Search free APIs',
      description:
        'Search the OPENVINE catalog of 1,312 verified free public APIs that need no key. ' +
        'Matches the query against API names and descriptions. Filter by category, CORS support, ' +
        'and minimum health score (0-100). Results are ordered by health score.',
      inputSchema: z.object({
        query: z.string().optional().describe('Free-text search, e.g. "weather", "bitcoin price". Empty returns the highest-health APIs.'),
        category: z.string().optional().describe('Exact category name, e.g. "Weather", "Cryptocurrency".'),
        cors_only: z.boolean().default(false).describe('Only APIs callable directly from a browser.'),
        min_health: z.number().int().min(0).max(100).default(0).describe('Minimum health score 0-100.'),
        limit: z.number().int().min(1).max(25).default(10).describe('Max results, 1-25.'),
      }),
    },
    async (args) => textResult(searchApis(args)),
  );

  server.registerTool(
    'get_api',
    {
      title: 'Get API detail',
      description:
        'Full detail for one API by slug (e.g. "open-meteo-forecast") or exact name ' +
        '(e.g. "Open-Meteo Forecast"): description, health score and breakdown, latency, ' +
        'last check date, sample request, rate limit, commercial use, docs URL.',
      inputSchema: z.object({
        name: z.string().min(1).describe('API slug or name.'),
      }),
    },
    async ({ name }) => {
      const res = getApi(name);
      if (!res.found && res.reason === 'not_found') {
        return errorResult(`No API named "${name}" in the OPENVINE catalog. Try search_apis first.`);
      }
      if (!res.found) {
        return errorResult(
          `"${name}" matches several APIs: ${res.candidates.join(', ')}. Be more specific, or use the slug.`,
        );
      }
      return textResult(res.entry);
    },
  );

  server.registerTool(
    'list_categories',
    {
      title: 'List categories',
      description: 'All 51 API categories in the OPENVINE catalog with the number of APIs in each, most first.',
      inputSchema: z.object({}),
    },
    async () => textResult({ total_categories: 51, categories: listCategories() }),
  );

  server.registerResource(
    'openvine-stats',
    'openvine://stats',
    {
      title: 'OPENVINE catalog stats',
      description: 'Catalog totals: API count, health distribution, sample/CORS counts, latest check.',
      mimeType: 'application/json',
    },
    async (uri) => ({ contents: [{ uri: uri.href, text: JSON.stringify(getStats(), null, 2) }] }),
  );

  return server;
}

async function main() {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Protocol runs on stdout; diagnostics must go to stderr only.
  console.error(`[openvine-mcp] ${SERVER_NAME} v${SERVER_VERSION} listening on stdio`);
}

process.on('uncaughtException', (err) => {
  console.error('[openvine-mcp] uncaught exception:', err);
  process.exit(1);
});

// Only auto-start when run directly (node dist/server.js), not when
// Stage 3 imports createServer() for its HTTP handler — and never inside
// the CJS bundle, where the module file is bundle.cjs, not server.js.
// Compare real paths: npx runs the server through a .bin symlink, so
// process.argv[1] is the symlink, not dist/server.js — without realpath
// the guard fails silently and the process exits 0 doing nothing.
const entryFile = join(currentDir(), 'server.js');
let invokedFile = '';
try {
  invokedFile = realpathSync(process.argv[1] ?? '');
} catch {
  invokedFile = '';
}
if (invokedFile === entryFile) {
  main().catch((err) => {
    console.error('[openvine-mcp] failed to start:', err);
    process.exit(1);
  });
}
