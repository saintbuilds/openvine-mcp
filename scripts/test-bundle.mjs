// Tests the esbuild-bundled Vercel function in .vercel/output (the exact
// artifact Vercel serves) through a plain node:http server, driven by the
// official MCP client over Streamable HTTP.
// Run: npm run build && node scripts/test-bundle.mjs
import { createServer } from 'node:http';
import mcp from '../.vercel/output/functions/api/mcp.func/index.js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const server = createServer((req, res) => {
  void mcp(req, res).catch((err) => {
    console.error('adapter threw:', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/mcp`;
console.log(`test server: ${url}`);

let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures += 1;
}

const client = new Client({ name: 'openvine-bundle-test', version: '0.1.0' });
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
  const parsed = JSON.parse(res.content[0].text);
  const topNames = parsed.results.map((r) => r.name);
  check(
    'search_apis weather returns genuine results',
    parsed.total_matching >= 20 && topNames.includes('Open-Meteo Forecast'),
    `${parsed.total_matching} matching, top: ${topNames.join(', ')}`,
  );

  const api = await client.callTool({ name: 'get_api', arguments: { name: 'open-meteo-forecast' } });
  const detail = JSON.parse(api.content[0].text);
  check('get_api open-meteo-forecast health 100', detail.health_score === 100, `${detail.name} health ${detail.health_score}`);
} catch (err) {
  console.error('FAIL exception:', err);
  failures += 1;
} finally {
  await client.close().catch(() => {});
  server.close();
}

console.log(failures === 0 ? 'BUNDLE TEST: ALL PASS' : `BUNDLE TEST: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
