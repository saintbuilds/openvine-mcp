// Catalog access: loads data/catalog.json once and answers the queries
// the MCP tools expose. Pure data logic, no MCP types here, so Stage 3
// (HTTP transport) can reuse it unchanged.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Directory of the current module, in both ESM and CJS-bundle form.
// esbuild's CJS output replaces `import.meta` with an empty object, so
// `import.meta.url` is undefined in the Vercel bundle; __dirname is the
// reliable equivalent there. In ESM __dirname does not exist, so fall
// back to import.meta.url.
export function currentDir(): string {
  if (typeof __dirname === 'string' && __dirname) return __dirname;
  return dirname(fileURLToPath(import.meta.url));
}

// The catalog lives in different places per transport:
// - bundled Vercel function: <func>/data/catalog.json (files outside the
//   .func directory are NOT deployed with the function, so the copy must
//   live inside it — a copy at functions/data/ is invisible at runtime
//   and the function crashes with FUNCTION_INVOCATION_FAILED)
// - stdio / local builds: <root>/data/catalog.json (dist/../data/ or src/../data/)
function resolveCatalogPath(): string {
  const here = currentDir();
  for (const candidate of [
    join(here, 'data', 'catalog.json'),
    join(here, '..', 'data', 'catalog.json'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `catalog not found (looked in ${join(here, 'data', 'catalog.json')} and ${join(here, '..', 'data', 'catalog.json')})`,
  );
}

const CATALOG_PATH = resolveCatalogPath();

export interface CatalogEntry {
  slug: string;
  name: string;
  category: string;
  description: string | null;
  docs_url: string | null;
  health_score: number;
  health_label: string;
  health_detail: Record<string, number> | null;
  cors: boolean;
  sample_request: string | null;
  sample_status: number | null;
  rate_limit: unknown;
  commercial_use: unknown;
  latency_ms: number | null;
  last_checked: string | null;
}

export interface Catalog {
  generated_from: string;
  generated_at: string;
  total: number;
  entries: CatalogEntry[];
}

let cached: Catalog | null = null;

export function loadCatalog(): Catalog {
  if (!cached) {
    cached = JSON.parse(readFileSync(CATALOG_PATH, 'utf-8')) as Catalog;
  }
  return cached;
}

export function summary(e: CatalogEntry) {
  return {
    name: e.name,
    slug: e.slug,
    category: e.category,
    docs_url: e.docs_url,
    health_score: e.health_score,
    health_label: e.health_label,
    cors: e.cors,
    sample_request: e.sample_request,
  };
}

export interface SearchArgs {
  query?: string;
  category?: string;
  cors_only?: boolean;
  min_health?: number;
  limit?: number;
}

export function searchApis(args: SearchArgs) {
  const { entries } = loadCatalog();
  const q = (args.query ?? '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const cat = (args.category ?? '').trim().toLowerCase();
  const minHealth = args.min_health ?? 0;
  const limit = args.limit ?? 10;

  const hits = entries.filter((e) => {
    if (cat && e.category.toLowerCase() !== cat) return false;
    if (args.cors_only && !e.cors) return false;
    if (e.health_score < minHealth) return false;
    if (words.length) {
      const hay = `${e.name} ${e.description ?? ''} ${e.category}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  hits.sort((a, b) => b.health_score - a.health_score || a.name.localeCompare(b.name));
  return { total_matching: hits.length, returned: Math.min(limit, hits.length), results: hits.slice(0, limit).map(summary) };
}

export type GetApiResult =
  | { found: true; entry: CatalogEntry }
  | { found: false; reason: 'not_found' }
  | { found: false; reason: 'ambiguous'; candidates: string[] };

export function getApi(nameOrSlug: string): GetApiResult {
  const { entries } = loadCatalog();
  const key = nameOrSlug.trim().toLowerCase();
  const bySlug = entries.find((e) => e.slug === key);
  if (bySlug) return { found: true, entry: bySlug };
  const byName = entries.find((e) => e.name.toLowerCase() === key);
  if (byName) return { found: true, entry: byName };
  const partial = entries.filter(
    (e) => e.name.toLowerCase().includes(key) || e.slug.includes(key),
  );
  if (partial.length === 1) return { found: true, entry: partial[0] };
  if (partial.length > 1) {
    return { found: false, reason: 'ambiguous', candidates: partial.slice(0, 5).map((e) => e.name) };
  }
  return { found: false, reason: 'not_found' };
}

export interface CategoryCount {
  category: string;
  count: number;
}

export function listCategories(): CategoryCount[] {
  const { entries } = loadCatalog();
  // Merge case variants (Weather + weather) the way the site does:
  // 56 raw values -> 51 categories. Canonical name = most frequent variant.
  const byKey = new Map<string, Map<string, number>>();
  for (const e of entries) {
    const key = e.category.toLowerCase();
    let variants = byKey.get(key);
    if (!variants) {
      variants = new Map();
      byKey.set(key, variants);
    }
    variants.set(e.category, (variants.get(e.category) ?? 0) + 1);
  }
  const out: CategoryCount[] = [];
  for (const variants of byKey.values()) {
    let name = '';
    let count = 0;
    for (const [variant, n] of variants) {
      count += n;
      if (!name || n > (variants.get(name) ?? 0)) name = variant;
    }
    out.push({ category: name, count });
  }
  out.sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
  return out;
}

export function getStats() {
  const catalog = loadCatalog();
  const { entries } = catalog;
  const health: Record<string, number> = { Excellent: 0, Good: 0, Fair: 0 };
  let withSample = 0;
  let corsOpen = 0;
  let tryable = 0;
  let lastChecked: string | null = null;
  for (const e of entries) {
    health[e.health_label] = (health[e.health_label] ?? 0) + 1;
    if (e.sample_status === 200 || e.sample_status === 201) withSample++;
    if (e.cors) corsOpen++;
    if ((e.sample_status === 200 || e.sample_status === 201) && e.cors) tryable++;
    if (e.last_checked && (!lastChecked || e.last_checked > lastChecked)) lastChecked = e.last_checked;
  }
  return {
    catalog: 'OPENVINE — verified free no-key APIs',
    total_apis: entries.length,
    categories: listCategories().length,
    health,
    with_sample_request: withSample,
    cors_open: corsOpen,
    tryable_in_browser: tryable,
    most_recent_entry_check: lastChecked,
    catalog_generated_at: catalog.generated_at,
    source: 'https://openvine.vercel.app',
  };
}
