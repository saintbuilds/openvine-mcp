// Smoke test for the local stdio server. Spawns dist/server.js as a
// child process and drives it with the official MCP client:
//   node scripts/smoke-test.mjs
// Exits non-zero on any failed assertion. Run after `npm run build`.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Raw catalog, only to verify that search hits are genuine matches
// (the server matches name + description + category).
function loadCatalogForTest() {
  return JSON.parse(readFileSync(join(ROOT, 'data', 'catalog.json'), 'utf-8'));
}
let failures = 0;

function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures++;
}

function asText(result) {
  const part = result.content?.find((c) => c.type === 'text');
  return part ? JSON.parse(part.text) : null;
}

const client = new Client({ name: 'openvine-smoke-test', version: '0.1.0' });
const transport = new StdioClientTransport({
  command: 'node',
  args: [join(ROOT, 'dist', 'server.js')],
  stderr: 'ignore',
});

try {
  await client.connect(transport);

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  check('tools/list exposes 3 tools', names.join(',') === 'get_api,list_categories,search_apis', names.join(','));

  const weather = await client.callTool({ name: 'search_apis', arguments: { query: 'weather' } });
  const w = asText(weather);
  check('search_apis "weather" returns results', w && w.results.length > 0, w ? `${w.total_matching} matching, ${w.returned} returned` : 'no content');
  // Search matches name + description + category, so a hit may come from
  // the description (e.g. Carbon Intensity mentions weather). Verify the
  // match is real rather than requiring the word in the name/category.
  const cat = loadCatalogForTest();
  check(
    'search_apis results genuinely match "weather"',
    w && w.results.every((r) => {
      const full = cat.entries.find((e) => e.slug === r.slug);
      return full && /weather/i.test(`${full.name} ${full.description ?? ''} ${full.category}`);
    }),
    w ? w.results.slice(0, 3).map((r) => r.name).join(' | ') : '',
  );

  const bySlug = await client.callTool({ name: 'get_api', arguments: { name: 'open-meteo-forecast' } });
  const m = asText(bySlug);
  check('get_api by slug open-meteo-forecast', m && m.name === 'Open-Meteo Forecast', m ? `health ${m.health_score} ${m.health_label}` : 'no content');
  check('get_api returns full detail', m && m.sample_request && m.health_detail && m.docs_url, m ? `sample_status=${m.sample_status}` : '');

  const byName = await client.callTool({ name: 'get_api', arguments: { name: 'Open-Meteo Forecast' } });
  const m2 = asText(byName);
  check('get_api by exact name', m2 && m2.slug === 'open-meteo-forecast', m2 ? m2.slug : '');

  const cats = await client.callTool({ name: 'list_categories', arguments: {} });
  const c = asText(cats);
  check('list_categories returns 51', c && c.total_categories === 51 && c.categories.length === 51, c ? `top: ${c.categories[0].category} (${c.categories[0].count})` : '');
  const catSum = c ? c.categories.reduce((s, x) => s + x.count, 0) : 0;
  check('category counts sum to catalog total', catSum === cat.total, `sum=${catSum} total=${cat.total}`);

  const stats = await client.readResource({ uri: 'openvine://stats' });
  const s = JSON.parse(stats.contents[0].text);
  check('resource openvine://stats totals', s.total_apis === cat.total && s.categories === 51, `total=${s.total_apis}, cors_open=${s.cors_open}, with_sample=${s.with_sample_request}`);

  // Bad input: limit above the 1-25 range must be a clean MCP error, not a
  // crash. The SDK returns it as an isError result (it does not throw).
  const limitRes = await client.callTool({ name: 'search_apis', arguments: { query: 'weather', limit: 999 } });
  check(
    'bad input limit=999 rejected cleanly (isError, "Too big")',
    limitRes.isError === true && /Too big|Invalid arguments/.test(limitRes.content?.[0]?.text ?? ''),
    JSON.stringify(limitRes.content?.[0]?.text ?? '').slice(0, 100),
  );

  const missing = await client.callTool({ name: 'get_api', arguments: { name: 'definitely-not-an-api-xyz' } });
  check('get_api unknown name returns isError, no crash', missing.isError === true, JSON.stringify(missing.content?.[0]?.text ?? '').slice(0, 80));

  // "open-meteo" is NOT ambiguous: an entry is literally named "Open-Meteo".
  // Use "meteo", which matches several names without an exact hit.
  const ambiguous = await client.callTool({ name: 'get_api', arguments: { name: 'meteo' } });
  check('get_api ambiguous "meteo" returns isError with candidates', ambiguous.isError === true, JSON.stringify(ambiguous.content?.[0]?.text ?? '').slice(0, 100));
} catch (err) {
  console.log('FAIL  smoke test threw:', err);
  failures++;
} finally {
  await client.close().catch(() => {});
}

console.log(failures === 0 ? 'SMOKE TEST: all passed' : `SMOKE TEST: ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
