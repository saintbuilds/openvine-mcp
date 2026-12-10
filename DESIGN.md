# OPENVINE MCP Server — Design (Day 1, 2026-12-10)

Goal: let AI assistants query the OPENVINE catalog (1,312 verified no-key
APIs) through the Model Context Protocol. No new website — this is a tool
endpoint, not a page humans visit.

## Decisions

### Stack
- **TypeScript, Node 20+** (VM has Node v24.22.1). Official SDK v2:
  `@modelcontextprotocol/server` — `createMcpHandler` (stateless, one
  fresh server per request). Spec revision 2026-07-28.
- **No auth in v1.** Data is public, read-only. (Revisit if abused.)

### Transports (both, one codebase)
1. **stdio** — local use (Claude Desktop, MCP Inspector). Shipped as an
   npm package for Day 5.
2. **Streamable HTTP** — remote, at `POST /mcp` on a public HTTPS URL.
   This is the current remote transport; the old HTTP+SSE transport is
   deprecated since 2025-03-26, do not build on it.

### Hosting (remote)
- **Separate Vercel project** (e.g. `openvine-mcp`), Hobby free, NOT a
  route inside the `openvine` site project — keeps the site deploy
  untouched and the MCP deploy independent.
- Stateless handler: Vercel serverless is stateless per request, which
  fits `createMcpHandler`. No Redis, no session store (spec 2026-07-28
  removed protocol-level sessions).
- Endpoint: `https://<project>.vercel.app/mcp`.

### Tools (v1: 3 tools, 1 resource)
1. `search_apis` — args: `query` (text), `category` (optional),
   `cors_only` (bool, default false), `min_health` (0–100, default 0),
   `limit` (default 10, max 25). Returns: name, category, docs URL,
   health score/label, CORS, sample request when present.
2. `get_api` — args: `name` or `slug`. Returns full detail: description,
   health + breakdown, latency, last checked, sample request + status,
   rate limit, commercial use, docs URL.
3. `list_categories` — returns the 51 categories with counts.
4. Resource `openvine://stats` — catalog totals (1,312, health
   distribution, sample/CORS counts, last full re-check date).

Deliberately NOT in v1: write/submit tools, live re-checking, usage
tracking, paid tier.

### Data
- Source: `~/workspace/prism/data/prism-v1-verified.json` (1,312 entries,
  1.27 MB). A build script trims it to only the fields the tools return
  and writes `data/catalog.json` into the server package.
- Freshness: regenerate on each weekly full re-check (Mondays). Daily
  spot-checks do NOT rebuild the MCP data (same rule as the site's
  displayed dates).
- 1.27 MB bundle is fine for a serverless function.

### Testing (Day 2–4)
- MCP Inspector (`@modelcontextprotocol/inspector`) against stdio + HTTP.
- Claude Desktop config pointing at the local stdio build.
- curl smoke test: `POST /mcp` with `initialize` → tools/list.
- Checklist before publish: all 3 tools answer, bad input returns a
  clean MCP error (not a crash), cold start < ~5s.

### Publish (Day 5) — needs the user
- npm package (name TBD, e.g. `@saintbuilds/openvine-mcp`): needs an
  npm account + token from the user. Cannot publish without it.
- GitHub repo `saintbuilds/openvine-mcp` (public, MIT).
- Directories (all free submit): mcpservers.org, Glama, Smithery,
  PulseMCP, MCP.so, PR to the official modelcontextprotocol servers list.

### Risks / honest notes
- MCP spec moves fast (2026-07-28 revision); pin the SDK version.
- Vercel cold starts can make the first call slow; acceptable for v1.
- This advances the OPENVINE own-API decision the user deferred on
  2026-12-09 ("tunggu ada pemakai tetap") — same data, AI-shaped.
  User gassed the MCP schedule on 2026-12-10 19:34 WITA, so this is now
  explicitly approved work, not a quiet revival of the deferred API.
- Distribution is the same bottleneck as the site: listing ≠ users.

## Stage 2 result (2026-12-10, local build + test — DONE)

Built in `~/workspace/prism/mcp/`. No deploy, no publish, no repo.

### Files
- `package.json` — pinned: `@modelcontextprotocol/server 2.5.0`,
  `@modelcontextprotocol/client 2.5.0` (dev, smoke test only),
  `zod 4.6.7`, `typescript 7.0.2`, `@types/node 26.6.12` (dev).
- `tsconfig.json` — strict, NodeNext. Note: TS 7.0.2 does NOT pick up
  `@types/node` automatically; `"types": ["node"]` is required or tsc
  reports `Cannot find name 'process'` etc. (it still emitted JS despite
  the errors before the fix — now the build is error-free).
- `scripts/build-catalog.mjs` — trims `prism-v1-verified.json` to
  `data/catalog.json`: 1,312 entries, 776 KB (from 1.27 MB). Slug rule
  mirrors `dist-build/build.py` (lowercase, `[^a-z0-9]+` → `-`, dedupe
  `-2`/`-3` in dataset order).
- `src/catalog.ts` — data logic: search / get / categories / stats.
- `src/server.ts` — `createServer()` (reusable for Stage 3 HTTP) +
  stdio entry (`node dist/server.js`). Bad input returns a clean MCP
  `isError` result, never a crash; logs go to stderr only (stdout is
  the protocol).
- `scripts/smoke-test.mjs` — drives the server with the official MCP
  client (`npm test`).

### Test evidence (smoke test, exit 0, 12/12 PASS)
- `tools/list` exposes exactly `search_apis`, `get_api`, `list_categories`.
- `search_apis {query:"weather"}` → 37 matching, 10 returned; top hits
  Open-Meteo Forecast, SunriseSunset.io (all hits verified against the
  raw catalog as genuine name/description/category matches).
- `get_api {name:"open-meteo-forecast"}` → Open-Meteo Forecast, health
  100 Excellent, `sample_status=200`, full detail incl. `health_detail`.
  Same result by exact name `"Open-Meteo Forecast"`.
- `list_categories` → 51 categories, counts sum to 1,312; top
  Development (167).
- Resource `openvine://stats` → total 1,312, categories 51, CORS-open
  782, with-sample 680 (matches the site's published counts).
- `search_apis {limit:999}` → clean `isError`: "Input validation error:
  ... limit: Too big: expected number to be <=25" (SDK returns the
  error as a result; the client does not throw).
- `get_api {name:"definitely-not-an-api-xyz"}` → clean `isError`, no crash.
- `get_api {name:"meteo"}` → clean `isError` listing candidates
  (Open-Meteo Elevation, Open-Meteo Geocoding, Meteorologisk Institutt…).
  Note: `"open-meteo"` is NOT ambiguous — an entry is literally named
  "Open-Meteo", so exact-name match correctly wins.

### Deviations from the design (minor, intentional)
- Trimmed catalog also keeps `health_detail` (not in the design's field
  list) because `get_api` promises the health breakdown.
- Categories: the raw data has 56 distinct values; `list_categories`
  merges case variants (Weather + weather) to the site's 51, canonical
  name = most frequent variant.
- Smoke test used the scripted official-client test, not the interactive
  MCP Inspector CLI (stronger: scripted assertions, exit code).

### Still unverified / not done (Stage 3+)
- HTTP transport + Vercel deploy (Stage 3) — DONE, see "Stage 3 result"
  below.
- Claude Desktop end-to-end (config + live call) — not tested; only the
  scripted client was used.
- Cold-start latency on serverless — measured live in Stage 3
  (~2.2 s first request, see below).
- npm publish + GitHub repo + directory submissions (Stage 4) — repo
  created in Stage 3; npm publish + directories still need the user's
  npm account.

## Stage 3 result (2026-12-10, Vercel deploy + remote tests — DONE)

### What was deployed
- GitHub repo: `saintbuilds/openvine-mcp` (public, MIT), branch `master`.
  Commits: `702b0ea` (initial), `3d224cf` (functions key), `9c3cfe7`
  (Build Output API), `a91cfc6` (route fix), `71ffdd2` (CJS bundle fix),
  `3e25c9c` (live test script).
- Vercel project: `openvine-mcp`, ID `prj_PXQq116oshFf632nI2kMKcOAVeup`,
  team SMN `team_LDLo1SoOxokEPMXscNnmfPya` (same team as the site).
- Live endpoint: `https://openvine-mcp.vercel.app/mcp` (POST, Streamable
  HTTP, no auth in v1). Landing page at `/` (human-readable, links the
  endpoint + tools).
- Production deployment: `dpl_GWC1H3L3jpsJJSA9vSx4yHxrPbYN`, READY,
  sha `3e25c9c`.

### How it is built (the part that took 4 deployments to get right)
- `src/http.ts` wraps `createServer()` in the SDK v2 stateless handler
  (`createMcpHandler`) and adapts Vercel Node `(req, res)` ↔ web
  Request/Response. `vercel.json` is only `{"buildCommand": "npm run build"}`.
- `npm run build` = `build:catalog` + `tsc` + `scripts/build-vercel-output.mjs`,
  which writes the Vercel Build Output API layout directly into
  `.vercel/output/`: `config.json` (`{"version": 3}`),
  `functions/mcp.func/` (bundle + `.vc-config.json`, runtime
  `nodejs26.x`, `maxDuration: 10`), `functions/mcp.func/data/catalog.json`,
  `static/` (landing page).
- Three failures on the way, all fixed and worth remembering:
  1. **Zero-config never registered the function.** Two deployments
     failed `STATIC_BUILD_NO_OUT_DIR` even though `api/mcp.ts` existed
     and `functions` was declared in `vercel.json`. Fix: Build Output
     API (`.vercel/output`) instead of relying on detection.
  2. **Wrong route.** Functions route by directory: `functions/api/mcp.func`
     serves `/api/mcp`, not `/mcp` — first live deploy 404'd at `/mcp`
     while `/api/mcp` answered. Fix: function at `functions/mcp.func`.
     The `/api/mcp` answer on that deploy was Vercel's zero-config
     detection registering `api/mcp.ts` as a second function; moving the
     entry to `src/http.ts` removed it (`/api/mcp` now 404s).
  3. **ESM bundle + CJS launcher.** The Vercel Nodejs launcher
     `require()`s the entrypoint: an ESM bundle died at load with
     `Cannot use import statement outside a module`
     (FUNCTION_INVOCATION_FAILED on every request, incl. GET).
     Fix: esbuild `format: 'cjs'` (`bundle.cjs`) + CJS wrapper entrypoint
     (`index.cjs`, `module.exports = require('./bundle.cjs').default`).
     Related: esbuild's CJS output replaces `import.meta` with `{}`,
     so `catalog.ts`/`server.ts` now resolve their directory via
     `__dirname` in CJS and `import.meta.url` in ESM (`currentDir()`),
     and the catalog copy must live INSIDE the `.func` dir — files
     outside it are not deployed with the function.
- Local tests (all pass): `npm test` (stdio smoke), `npm run test:http`
  (adapter), `npm run test:bundle` (the exact `.vercel/output` bundle),
  `npm run test:live` (official client against the live URL).

### Test evidence (live, 2026-12-10 ~20:10 WITA)
- `POST /mcp` initialize → HTTP 200, `serverInfo {name: "openvine",
  version: "0.1.0"}`, protocol `2025-03-26`. First request 2.22 s
  (cold start, measured from this VM through the egress proxy — the
  proxy adds latency, so true function cold start is lower; warm
  requests from here measure ~2 s the same way, i.e. the proxy
  dominates what curl sees).
- `tools/list` → exactly `search_apis`, `get_api`, `list_categories`.
- `search_apis {query:"weather"}` → 37 matching; top Carbon Intensity
  (Great Britain), Open-Meteo Forecast, SunriseSunset.io. With
  `cors_only:true` → 26 matching, all `cors: true`.
- `get_api {name:"open-meteo-forecast"}` → health 100 Excellent,
  `sample_status: 200`.
- `list_categories` → 51 categories, counts sum to 1,312.
- `openvine://stats` → 1,312 APIs, 51 categories, health 504/789/19,
  680 with sample, 782 CORS-open, 597 tryable — matches the site.
- Bad input (`limit: 999`) → HTTP 200 with clean `isError`, no crash.
- `GET /` → 200 landing page. `GET /api/mcp` → 404 (only `/mcp` exists).

### Known warts / still unverified
- The Vercel project was created with production branch `main`, but the
  repo's branch is `master`; the connector has no way to change the
  production branch, so pushes to `master` do NOT auto-deploy —
  production deploys are manual `create_deployment` calls (same pattern
  as the site). Preview deployments are created from `main`, which has
  only the LICENSE commit.
- Claude Desktop end-to-end (config + live call) — still untested.
- Stage 4 (npm publish + directory submissions) — still blocked on the
  user's npm account (not yet created).

## Schedule (agreed 2026-12-10)
- Day 1 (today): research + this design — DONE.
- Day 2–3: build stdio + HTTP server, local tests. — stdio DONE in Stage 2
  (2026-12-10, 12/12 smoke checks pass); HTTP moved to Stage 3.
- Day 4: Vercel remote deploy + remote tests. — DONE 2026-12-10
  (deployment dpl_GWC1H3L3jpsJJSA9vSx4yHxrPbYN, live tests pass).
- Day 5: npm + GitHub + directory submissions (needs npm account).
- Day 6: announcement (Dev.to + README).
