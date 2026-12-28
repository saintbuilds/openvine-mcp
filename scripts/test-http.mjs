// Local end-to-end test of the HTTP adapter (src/http.ts, compiled to
// dist/http.js) — the exact adapter code the Vercel bundle wraps.
// Spins up a plain node:http server that calls the default export with
// (req, res), then drives it with the official MCP client over
// Streamable HTTP: initialize -> tools/list -> tools/call search_apis.
// Run: npm run build && node scripts/test-http.mjs
import { createServer } from 'node:http';
import mcp from '../dist/http.js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { readFileSync } from 'node:fs';

const catalogTotal = JSON.parse(
  readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf-8'),
).total;

const server = createServer((req, res) => {
  void mcp(req, res).catch((err) => {
    console.error('adapter threw:', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/mcp`;
console.log(`test server: ${url}`);

let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures += 1;
}

const client = new Client({ name: 'openvine-http-test', version: '0.1.0' });
try {
  const t0 = Date.now();
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  check('initialize + connect', true, `${Date.now() - t0}ms`);

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  check(
    'tools/list exposes 3 tools',
    JSON.stringify(names) === JSON.stringify(['get_api', 'list_categories', 'search_apis']),
    names.join(', '),
  );

  const res = await client.callTool({
    name: 'search_apis',
    arguments: { query: 'weather', limit: 3 },
  });
  const text = res.content[0].text;
  const parsed = JSON.parse(text);
  const topNames = parsed.results.map((r) => r.name);
  check(
    'search_apis weather returns genuine results',
    parsed.total_matching >= 20 && parsed.results.length === 3,
    `${parsed.total_matching} matching, top: ${topNames.join(', ')}`,
  );

  const bad = await client.callTool({
    name: 'search_apis',
    arguments: { limit: 999 },
  });
  check('bad input returns clean isError', bad.isError === true);

  const cats = await client.callTool({ name: 'list_categories', arguments: {} });
  const catParsed = JSON.parse(cats.content[0].text);
  check(
    'list_categories totals catalog total',
    catParsed.total_categories === 51 &&
      catParsed.categories.reduce((a, c) => a + c.count, 0) === catalogTotal,
    `${catParsed.total_categories} categories`,
  );
} catch (err) {
  console.error('FAIL exception:', err);
  failures += 1;
} finally {
  await client.close().catch(() => {});
  server.close();
}

console.log(failures === 0 ? 'HTTP test: ALL PASS' : `HTTP test: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
