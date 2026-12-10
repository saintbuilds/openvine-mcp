// End-to-end test of the LIVE remote endpoint with the official MCP
// client over Streamable HTTP. No local code is involved — this proves
// the deployed function answers real MCP traffic.
// Run: node scripts/test-live.mjs [url]
// Default URL: https://openvine-mcp.vercel.app/mcp
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const url = process.argv[2] ?? 'https://openvine-mcp.vercel.app/mcp';
console.log(`live endpoint: ${url}`);

let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures += 1;
}

const client = new Client({ name: 'openvine-live-test', version: '0.1.0' });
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
    arguments: { query: 'weather', cors_only: true, limit: 3 },
  });
  const parsed = JSON.parse(res.content[0].text);
  check(
    'search_apis weather (cors_only) returns genuine results',
    parsed.total_matching >= 20 && parsed.results.every((r) => r.cors === true),
    `${parsed.total_matching} matching, top: ${parsed.results.map((r) => r.name).join(', ')}`,
  );

  const stats = await client.readResource({ uri: 'openvine://stats' });
  const s = JSON.parse(stats.contents[0].text);
  check(
    'resource openvine://stats matches site counts',
    s.total_apis === 1312 && s.categories === 51,
    `${s.total_apis} APIs, ${s.categories} categories`,
  );
} catch (err) {
  console.error('FAIL exception:', err);
  failures += 1;
} finally {
  await client.close().catch(() => {});
}

console.log(failures === 0 ? 'LIVE TEST: ALL PASS' : `LIVE TEST: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
