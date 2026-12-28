// Trims the verified OPENVINE dataset to only the fields the MCP tools
// return, and writes data/catalog.json. Run with `npm run build:catalog`.
// Regenerate on each weekly full re-check (Mondays); daily spot-checks
// do NOT rebuild this file (same rule as the site's displayed dates).
//
// Slug rule mirrors dist-build/build.py: lowercase, [^a-z0-9]+ -> '-',
// strip '-', deduped in dataset order (first bare, then -2, -3 ...).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CATALOG_SRC
  || '/home/hatch/workspace/prism/data/prism-v1-verified.json';
const OUT = join(ROOT, 'data', 'catalog.json');

// On Vercel the source dataset does not exist (it lives in the OPENVINE
// workspace, not this repo). The committed data/catalog.json is the
// fallback: skip regeneration and keep it, so `npm run build` stays green
// on deploy. Regeneration happens locally on each weekly re-check, and
// the fresh catalog.json is committed with the repo.
if (!existsSync(SRC)) {
  // Inline (non-git) deploys ship the catalog as split gzip parts because
  // the raw JSON is too large for one deployment file argument.
  const parts = [0, 1, 2].map((i) => join(ROOT, 'data', `catalog.json.gz.part${i}`));
  if (!existsSync(OUT) && parts.every((p) => existsSync(p))) {
    const { gunzipSync } = await import('node:zlib');
    const gz = Buffer.concat(parts.map((p) => readFileSync(p)));
    writeFileSync(OUT, gunzipSync(gz));
    console.log(`catalog: restored ${OUT} from split gzip parts`);
    process.exit(0);
  }
  if (existsSync(OUT)) {
    console.log(`catalog: source ${SRC} not present, keeping committed ${OUT}`);
    process.exit(0);
  }
  console.error(`catalog: source ${SRC} missing and no committed ${OUT} — cannot build`);
  process.exit(1);
}

const KEEP = [
  'name', 'category', 'description', 'docs_url', 'health_score',
  'health_label', 'health_detail', 'cors', 'sample_request',
  'sample_status', 'rate_limit', 'commercial_use', 'latency_ms',
  'last_checked',
];

function slugify(s) {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return out || 'x';
}

const data = JSON.parse(readFileSync(SRC, 'utf-8'));
const seen = new Map();
const entries = data.map((e) => {
  const base = slugify(e.name);
  const n = (seen.get(base) || 0) + 1;
  seen.set(base, n);
  const slug = n === 1 ? base : `${base}-${n}`;
  const out = { slug };
  for (const k of KEEP) out[k] = e[k] ?? null;
  return out;
});

mkdirSync(join(ROOT, 'data'), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  generated_from: 'prism-v1-verified.json',
  generated_at: new Date().toISOString(),
  total: entries.length,
  entries,
}, null, 1));

const bytes = Buffer.byteLength(JSON.stringify(entries));
console.log(`catalog: ${entries.length} entries -> ${OUT} (${(bytes / 1024).toFixed(0)} KB trimmed)`);
