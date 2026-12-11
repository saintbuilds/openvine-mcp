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

## Stage 4 result (2026-12-10, directory submissions — DONE, 0 of 6 submitted by this agent)

Every directory's live submission requirements were read first (site/repo
docs, fetched 2026-12-10). Honest outcome: **none of the six can be
completed from this VM** — each one needs either a published npm package,
a web form (browser), or an account sign-in. Nothing was faked and no
form was auto-filled by guessing endpoints.

### Per-directory status

| Directory | Status | Exact reason |
| --- | --- | --- |
| mcpservers.org | NOT submitted — needs browser | Web form only, at `mcpservers.org/submit` (fields: Server Name, Category, Short Description, Repository/Website/Docs, Official MCP Registry Name [optional], remote checkbox). Free plan, review within 2 weeks. Payload prepared below. |
| Glama (glama.ai) | NOT submitted — needs account + browser | "Add Server" form requires a Glama account (Google/GitHub/Discord). Remote servers go in as a hosted endpoint (HTTPS + `initialize` + `tools/list` scan). Repo is NOT indexed yet — searched `glama.ai/mcp/servers?query=openvine` 2026-12-10, only an unrelated "opencine" server matched. Glama auto-discovers from GitHub, so it may appear on its own. The `submit_server` MCP tool found in search results belongs to a third-party connector (`io.github.lbesecker195/mcp-registry-search-directory`), not to Glama itself — not called. Payload prepared below. |
| Smithery (smithery.ai) | BLOCKED — no submission path exists | Oct 31, 2026 shutdown killed the API, accounts, CLI and SDKs; `smithery.ai/new` now 404s. The site remains "a public, non-proxied directory of MCP servers, now part of Arcade.dev, with verified servers' pages showing their direct MCP URLs" and "the announcement doesn't publish a new submission process. If you need a listing there, contact Smithery or Arcade directly rather than relying on the old CLI-based publish flow, which was deprecated with the shutdown." (mcplisted.com, 2026-12-01). Even with an npm package there is no documented path. |
| PulseMCP | BLOCKED — submissions paused | Their own submit page, read 2026-12-10: "Apologies, submissions and changes are temporarily paused. We are not accepting new MCP server or client submissions right now... publish it to the Official MCP Registry. That is the best first step even when we are not paused, and we will pick it up automatically once we are back. Last updated: September 3, 2026". The Registry path needs npm (see below). |
| MCP.so | NOT submitted — needs browser (+ free route unconfirmed) | Web form at `mcp.so/submit` (JS-rendered; fields per Oct 2026 reports: Product name, Tagline, Tags, Website URL, repo URL, type = Remote MCP server). Live page fetched 2026-12-10 advertises only the paid tier: "A paid listing is a one-time $69 fee: it is published immediately without review and gets a verified badge, featured and priority placement and a dofollow project link." (Price rose from $39 in Oct 2026.) A free route was reported in Oct 2026 (form, reviewed, no fee) but is NOT confirmed on today's page — needs a browser check before submitting. No payment was made. |
| modelcontextprotocol/servers (GitHub) | BLOCKED — no community list anymore; upstream needs npm | The README now says the repo holds only "the small number of reference servers maintained by the MCP steering group" and: "If you are looking for a list of MCP servers, you can browse published servers on the MCP Registry (registry.modelcontextprotocol.io)." There is no community-servers section to PR into anymore. The upstream path (Official MCP Registry via `mcp-publisher`) requires a published npm package: "the registry cross-checks npm package ownership by requiring a matching field in the published npm package's package.json" and "server.json's version and the npm package version must be identical strings." No PR was opened. |

### What this agent DID do in Stage 4
- README fix (commit `99889ba`, pushed to `master`): the README
  advertised `npx -y openvine-mcp`, which does not resolve until the
  package is published. It now points at the live remote endpoint and
  the from-source stdio path, so directory scanners don't trip on a dead
  install command. No redeploy needed (README is not in the function
  bundle; `master` doesn't auto-deploy anyway).

### Prepared submission payloads (for the browser tasks)
All values are true facts; nothing invented. Contact email where a form
asks for one: `hello.openvine@gmail.com` (OPENVINE's public contact).

**mcpservers.org** (`mcpservers.org/submit`, free plan):
- Server Name: `openvine-mcp`
- Category: `Search`
- Short Description: `MCP server for the OPENVINE directory of 1,312 verified free no-key APIs — search, detail and categories, no auth`
- Repository, Website or Documentation: `https://github.com/saintbuilds/openvine-mcp`
- Official MCP Registry Name: leave blank (not published yet)
- "This server supports remote connections": YES (Streamable HTTP at `https://openvine-mcp.vercel.app/mcp`)

**Glama** (`glama.ai/mcp/servers` → Add Server, needs Glama account):
- name: `io.github.saintbuilds/openvine-mcp`
- title: `OPENVINE`
- description: same as above
- transport: `streamable-http`
- remote_url: `https://openvine-mcp.vercel.app/mcp`
- repository_url: `https://github.com/saintbuilds/openvine-mcp`
- website_url: `https://openvine.vercel.app`
- license: `MIT`, version: `0.1.0`
- tools: `search_apis, get_api, list_categories`
- tags: `api, search, directory, developer-tools`
- After listing: add `glama.json` (maintainer `saintbuilds`) to the repo
  root and run the Claim ownership flow.

**MCP.so** (`mcp.so/submit`, needs browser check first):
- Type: Remote MCP server; Product name: `openvine-mcp`
- Tagline: `MCP server for the OPENVINE free API directory`
- Website URL: `https://openvine-mcp.vercel.app`
- Repository URL: `https://github.com/saintbuilds/openvine-mcp`
- Tags: `api, search, directory, developer-tools`
- Check in the browser whether the free route still exists; if the form
  only offers the $69 paid path, STOP and ask the user — do not pay.

### What is needed next (not done here)
1. **Browser tasks** (parent agent): submit the three prepared payloads
   above — mcpservers.org, Glama (needs a Glama account sign-in first),
   MCP.so (check free route first).
2. **npm account** (user): publish the package, then the Official MCP
   Registry (`mcp-publisher`, `server.json`, namespace
   `io.github.saintbuilds/openvine-mcp`) unblocks PulseMCP auto-ingest.
   Short description for the registry must be ≤100 chars; prepared:
   `MCP server for OPENVINE: search 1,312 verified free no-key APIs, no auth`
3. **Smithery**: no action available — contact Smithery/Arcade directly
   if a listing there is wanted; there is no form, CLI, or API anymore.
4. Optional extra, not in the original six: PR to
   `punkpeye/awesome-mcp-servers` — needs a Glama badge first, and it is
   for local (npm) servers; our server is remote, so it belongs in
   `punkpeye/awesome-remote-mcp-servers` instead. Defer until npm exists.

## Schedule (agreed 2026-10-10, stages not days — user 2026-12-10 19:44 WITA)
- Stage 1: research + this design — DONE 2026-12-10.
- Stage 2: build stdio + HTTP server, local tests. — stdio DONE 2026-12-10
  (12/12 smoke checks pass); HTTP moved to Stage 3.
- Stage 3: Vercel remote deploy + remote tests. — DONE 2026-12-10
  (deployment dpl_GWC1H3L3jpsJJSA9vSx4yHxrPbYN, live tests pass).
- Stage 4: npm + GitHub + directory submissions (needs npm account).
- Stage 5: announcement (Dev.to + README).

## Stage 4 addendum — npm publish (2026-12-10 evening, DONE to live)
- npm account: `openvine` (verified via registry whoami). Token stored as
  custom.npm connector (bearer, registry.npmjs.org); publish helper
  `~/workspace/custom-connectors/custom.npm/bin/publish.py` (registry PUT API,
  tarball base64). Connector doc: `~/workspace/custom-connectors/custom.npm/`.
- npm staged publishing (new, Oct 2026): a PUT publish only STAGES the
  version; a new package shows public placeholder `0.0.0-stage` and the real
  version stays hidden until a maintainer approves it with 2FA on npmjs.com
  (Account Settings → Staged Packages tab → Add to batch → Approve).
- Token gotchas, in order: (1) first granular token had "No access" —
  needs "Read and write (publish and stage)" + "All packages" (package does
  not exist yet, cannot scope to it); (2) publish 403 until the token had
  "Bypass two-factor authentication (2FA)" checked — account enforces 2FA.
- v0.1.0: staged 21:20 WITA, user approved, LIVE (latest 0.1.0, 2 versions).
  BUT `npx openvine-mcp` was broken: dist/server.js had no
  `#!/usr/bin/env node` shebang, so the shell tried to run JS directly.
- v0.1.1: shebang added to src/server.ts + chmod +x dist/server.js, staged
  21:25 WITA — awaiting user approval in Staged Packages. After approval,
  verify with `npx -y openvine-mcp` (pipe an MCP initialize request) and
  `npm view openvine-mcp version`.
- CORRECTION (2026-12-10 21:27 WITA): the user pressed NOTHING — the
  bypass-2FA token publishes DIRECTLY; the 0.0.0-stage placeholder seen right
  after the PUT was a transitional state, not a real approval gate. The
  "approve in Staged Packages" instruction was a misread of that stale
  state. 0.1.0 and 0.1.1 both went live on their own ~1-2 min after the PUT.
- v0.1.2 (2026-12-10 ~21:30 WITA): `npx openvine-mcp` was STILL broken even
  with the shebang — the server exited 0 silently. Root cause: the entry
  guard `process.argv[1] === join(currentDir(), 'server.js')` fails when
  run through the npx `.bin` symlink, because argv[1] is the symlink path.
  Fix: compare `realpathSync(process.argv[1])` against the entry file.
  Verified via a simulated .bin symlink BEFORE publishing, then published.
  Registry metadata showed 0.1.2 after ~5 min; the tarball URL 404'd for a
  while after that (stale negative CDN cache — `?x=1` returned 200 while the
  canonical URL 404'd), then went 200. Final end-to-end test 21:38 WITA:
  real `npx -y --prefer-online openvine-mcp` downloads 0.1.2, initialize
  responds, search_apis "weather" returns real results. NPX WORKS.
- Lesson: always test the real `npx` path (symlink), not just `node dist/`.
  The entry guard must use realpath. Expect several minutes of registry
  propagation + CDN cache lag after each publish before npx sees it.
- Repo pushed: shebang fix (0ae45d3) + tarball cleanup (2ef6016); *.tgz now
  gitignored. package.json `private` flag removed for publish.
- Still open after npm: Official MCP Registry submission (needs live npm
  package, `server.json`, namespace `io.github.saintbuilds/openvine-mcp`) —
  unblocks PulseMCP auto-ingest. Glama submission needs the user's Glama
  account. mcpservers.org submission already sent, review ≤2 weeks.

## Registry submission (2026-12-10, Official MCP Registry — PUBLISHED, status active)
- `server.json` written to repo root (commit `01ff63e`, pushed to `master`):
  `$schema` 2025-12-11 (current; 2025-07-09 is deprecated per
  `mcp-publisher validate`), name `io.github.saintbuilds/openvine-mcp`,
  description 72 chars, version `0.1.2`, `websiteUrl`
  `https://openvine.vercel.app`, repository `saintbuilds/openvine-mcp`
  (id `1491233985`, source `github`), `remotes` only:
  `[{type: "streamable-http", url: "https://openvine-mcp.vercel.app/mcp"}]`.
  No `packages` entry on purpose: the published npm package.json has no
  `mcpName` field, so a package entry would fail ownership verification;
  remotes-only needs just the GitHub namespace auth. `mcp-publisher
  validate` passes clean (v1.8.23, downloaded to /tmp/mcp-publisher).
- Auth: `mcp-publisher login github -token "$(gh auth token)"` REJECTED —
  the gh CLI token is an OAuth token (`gho_...`); the registry only
  accepts a PAT starting `ghp_` or `github_pat_`. Interactive device flow
  used instead: user authorized code ECBB-2EF0 at github.com/login/device
  (~21:44 WITA).
- PUBLISHED 2026-12-10 21:44 WITA: `mcp-publisher publish
  ~/workspace/prism/mcp/server.json` → "Successfully published",
  io.github.saintbuilds/openvine-mcp version 0.1.2. Verified via Registry
  search API: status `active`, `publishedAt` 2026-12-10T13:44:48Z,
  `isLatest: true`, count 1. (The per-server detail URL pattern 404s;
  search is the verified check.) PulseMCP auto-ingest should pick it up
  from the Registry now that it is listed.

## Stage 5 result (2026-12-10, announcement — draft + README done, Dev.to NOT published)
- Dev.to draft saved to `~/workspace/prism/promo/devto-mcp-announcement.md`
  (NOT published, NOT committed to any repo — publishing needs the user's
  Dev.to action). 467 words, frontmatter `published: false`, title "I
  turned my free API directory into an MCP server so AI can actually use
  it". Voice: plain English, real builder, no em dashes, no trumpeted
  count (no 1,312 mention at all). Covers: why the server exists, the 3
  tools + stats resource, remote URL + npx usage with a Claude Desktop
  config snippet, honest limits (no live re-checking, weekly + daily
  spot-check data, read-only, no tracking), links to npm, GitHub repo,
  remote endpoint, OPENVINE site, and the Official MCP Registry listing.
- OPENVINE README updated (`~/workspace/prism/site/README.md`): new
  "MCP server" section right after the intro/preview image, before
  "The catalog" — remote URL, npx usage, 3 tools + stats resource, links
  to the openvine-mcp repo and npm, Registry name. No other README content
  touched (note: its catalog counts still say 1,311/679/595/780 from the
  7 Dec re-check; updating those is the weekly re-check's job, not this
  stage's). Commit `8695cd1c`, pushed to saintbuilds/openvine master.
  Verified via raw.githubusercontent.com (HTTP 200, "## MCP server" at
  line 17). No website deploy: README-only change, Vercel project is not
  git-linked, site content untouched.
- Still open: user publishes the Dev.to draft when ready. Glama and
  mcpservers.org submissions pending review (Stage 4).

## Data refresh automation (2026-12-10, weekly — DONE, cron set)
- Problem: `data/catalog.json` is a snapshot of the verified dataset.
  After each Monday full re-check updates `prism-v1-verified.json`, the
  MCP catalog (and the npm package + Vercel function built from it) goes
  stale unless refreshed.
- Script: `scripts/refresh-data.mjs` (Node, no deps). Regenerates the
  catalog via `scripts/build-catalog.mjs`, then compares the sha256 of
  the catalog `entries` array against `data/.last-synced-hash`
  (committed; bootstrapped from the committed `data/catalog.json` when
  absent). The hash covers entries only, NOT `generated_at` — the build
  stamps a new timestamp on every run, so hashing the whole file would
  report a phantom change every week.
- No change: restores `data/catalog.json`, logs "no change", exits 0.
  Nothing is deployed, published, or committed.
- On change: bumps the patch version in `package.json` AND
  `src/server.ts` `SERVER_VERSION` (kept in sync), rebuilds
  (`npm run build` + `chmod +x dist/server.js`), commits catalog +
  hash + version and pushes to `master`, creates a Vercel production
  deployment from master (`create_deployment`, target production,
  gitSource saintbuilds/openvine-mcp master — pushes do NOT auto-deploy,
  the project production branch is `main`), polls `get_deployment`
  until READY (10 min cap), verifies the live `/mcp` endpoint returns
  the new `serverInfo` version, then `npm pack` + publish via the
  stored custom.npm credential
  (`~/workspace/custom-connectors/custom.npm/bin/publish.py`), and
  polls the registry until the new version is listed AND its tarball
  returns 200 (npm metadata + CDN lag: several minutes; do not trust
  the first 404 — the tarball can 404 while the metadata already lists
  the version).
- Flags: `--dry-run` (detect + print exactly what WOULD happen, no
  deploy/publish/commit), `--force` (treat as changed; testing only,
  NEVER in the cron), `--src <path>` (test against a modified dataset
  copy; also honored via `CATALOG_SRC` env, which build-catalog reads),
  `--log <path>`.
- Tests 2026-12-10: `--dry-run` → no change (hash matched HEAD,
  exit 0); modified `/tmp` dataset copy + `--dry-run` → change
  detected, WOULD bump 0.1.2 -> 0.1.3; `--force --dry-run` → treated
  as changed. No real version was published during testing.
- Cron: `openvine-mcp-weekly-refresh`, Mondays 11:00 WITA (after the
  07:00-10:00 weekly re-check window), owner
  `goal:prism-free-api-directory`. Runs the script with no flags,
  appends to `~/workspace/goals/prism-free-api-directory/hidden_files/mcp-refresh.log`,
  reports only when it deployed/published something or failed; silent
  on no-change runs. Vercel deploy / npm publish steps may surface
  approval cards; they are part of this authorized weekly refresh.
- Known gaps (not in this automation): the `0.0.0-stage`
  placeholder version stays in the registry; ignore it.

## Registry sync in weekly refresh (2026-12-10 — DONE, wired into refresh)
- Problem it closes: the Registry listing (`server.json` version) drifted
  behind npm after the first data-driven publish.
- `scripts/refresh-data.mjs` step 6, runs only AFTER a successful npm
  publish: bumps `server.json` "version" to the new npm version, commits
  + pushes it to master, republishes with `mcp-publisher` (binary at
  `~/workspace/prism/mcp/bin/mcp-publisher`, durable; moved from
  `/tmp/mcp-publisher` which is ephemeral tmpfs), then polls the Registry
  search API (`https://registry.modelcontextprotocol.io/v0.1/servers?search=openvine-mcp`)
  until the listing shows the new version with status `active` (5 min
  cap). `--dry-run` prints the Registry step in its WOULD-do line.
- The binary is in `bin/`, which is gitignored — so it is NOT committed
  to the repo and NOT included in the npm tarball (verified: `npm pack
  --dry-run` lists no `bin/` entry; package.json has no `files` field,
  so npm falls back to `.gitignore`).
- Auth: GitHub login lives in `~/.config/mcp-publisher/token.json`
  (method `github`, from the 2026-12-10 21:44 WITA device-flow
  authorization by the user). No expiry is recorded in the file, so its
  validity can only be proven by a real publish; if the Registry step
  fails in a cron run, the script FAILS LOUDLY (non-zero exit, FAIL log
  line naming expired auth as the likely cause) and the npm publish that
  already happened stays live — never rolled back. Recovery: re-run
  `mcp-publisher login github` (device flow, user authorizes) and
  re-run the refresh; do NOT start a device flow or request a PAT
  unattended.
- Tests 2026-12-10: `--dry-run` → no change, exit 0; modified `/tmp`
  dataset copy + `--dry-run` → change detected, WOULD run the full chain
  including the Registry republish to 0.1.3. No real npm or Registry
  version was published during testing. Cron schedule unchanged
  (Mondays 11:00 WITA, `openvine-mcp-weekly-refresh`).

## Addendum 2026-12-11: icon + title, v0.1.3

- mcptry listing showed a default "O" because `server.json` had no
  `icons`/`title`. Added `title: "Openvine MCP"` and
  `icons: [{src: "https://openvine.vercel.app/assets/openvine-wordmark.png",
  mimeType: "image/png", sizes: ["540x183"]}]` (wordmark 540x183, live 200).
- Registry REJECTS republishing the same version ("cannot publish duplicate
  version"), so a metadata-only change still needs a patch bump: 0.1.2 ->
  0.1.3 across package.json + `SERVER_VERSION` + server.json, full chain
  (rebuild, symlink test, push, Vercel production deploy, live /mcp check,
  npm publish, Registry publish). Commits: 5628c77 (icon+title), 1b87898
  (bump), 1d8e93c (server.json 0.1.3). Vercel deploy dpl_FYwD3timkPPPynoqZ4ALUchhMa5o
  READY; live /mcp returns 0.1.3; npm 0.1.3 latest, tarball 200; Registry
  0.1.3 active + isLatest, icons + title present.
- Registry auth from 2026-12-10 had EXPIRED by 2026-12-11 12:12 WITA
  (401 "Invalid or expired Registry JWT token"). Re-authorized via
  `mcp-publisher login github` device flow (user authorized code 8F40-C29D
  at github.com/login/device, 12:17 WITA); new token in
  `~/.config/mcp-publisher/token.json`. Lesson: the stored Registry JWT
  lasts ~1 day; do NOT assume it survives to the next publish — a cron
  refresh that hits 401 fails loudly and needs a fresh user device-flow
  authorization, it cannot self-heal.
- mcptry claimed 2026-12-11 11:54 WITA ("Maintained by @saintbuilds",
  verified), score 72 -> 77/100, security A 100/100. mcptry still showed
  0.1.2 at 12:22 WITA — it re-syncs from the Registry on its own schedule
  (claimed servers checked ~every 30 min), so the wordmark appears after
  its next sync, not instantly.
- Note: `server.json` on disk is compact (no spaces after colons) — use
  python/json to edit its version, not sed with a spaced pattern.
