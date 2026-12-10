#!/usr/bin/env node
// Weekly MCP data refresh — keeps the OPENVINE MCP server's catalog in
// sync with the weekly full re-check.
//
// Flow (real run, when the catalog changed):
//   1. Regenerate data/catalog.json from the verified dataset
//      (CATALOG_SRC env or --src; default ~/workspace/prism/data/prism-v1-verified.json)
//   2. Compare the entries hash against data/.last-synced-hash
//      (bootstrapped from the committed catalog.json when absent).
//      Unchanged -> restore data/catalog.json, log "no change", exit 0.
//   3. On change: bump patch version (package.json + src/server.ts
//      SERVER_VERSION, kept in sync), rebuild, commit + push to master.
//   4. Deploy Vercel production from the pushed master (manual
//      create_deployment; the project does NOT auto-deploy from master),
//      poll until READY, verify the live /mcp endpoint.
//   5. npm pack + publish via the stored custom.npm credential
//      (~/workspace/custom-connectors/custom.npm/bin/publish.py),
//      then poll the registry until the new version is visible and its
//      tarball returns 200 (npm metadata + CDN lag: several minutes).
//
// Flags:
//   --dry-run   detect the change and print exactly what WOULD happen,
//               without deploying, publishing, or committing anything.
//   --force     treat as changed even when the hash matches (testing
//               only; NEVER use in the cron).
//   --src <path>  use this verified.json copy instead of the default.
//   --log <path>  log file (default: the goal's hidden_files log).
//
// Exit codes: 0 = ok (including no-change), 1 = failure. Every run
// appends one timestamped line to the log file (WITA).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, readFileSync, writeFileSync, appendFileSync, rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'data');
const CATALOG = join(DATA_DIR, 'catalog.json');
const HASH_FILE = join(DATA_DIR, '.last-synced-hash');
const PKG_JSON = join(ROOT, 'package.json');
const SERVER_TS = join(ROOT, 'src', 'server.ts');
const LOG_DEFAULT = '/home/hatch/workspace/goals/prism-free-api-directory/hidden_files/mcp-refresh.log';
const VERCEL = '/opt/hatch/bin/vercel';
const TEAM_ID = 'team_LDLo1SoOxokEPMXscNnmfPya';
const PROJECT = 'openvine-mcp';
const ENDPOINT = 'https://openvine-mcp.vercel.app/mcp';
const REGISTRY = 'https://registry.npmjs.org/openvine-mcp';
const PUBLISH_HELPER = '/home/hatch/workspace/custom-connectors/custom.npm/bin/publish.py';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const FORCE = args.includes('--force');
const srcIdx = args.indexOf('--src');
const SRC = srcIdx >= 0 ? args[srcIdx + 1] : (process.env.CATALOG_SRC || '/home/hatch/workspace/prism/data/prism-v1-verified.json');
const logIdx = args.indexOf('--log');
const LOG_FILE = logIdx >= 0 ? args[logIdx + 1] : LOG_DEFAULT;

function nowWita() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Makassar' }) + ' WITA';
}

function log(msg) {
  const line = `[${nowWita()}] ${msg}`;
  console.log(line);
  try { appendFileSync(LOG_FILE, line + '\n'); } catch { /* log file is best-effort */ }
}

function fail(msg) {
  log(`FAIL: ${msg}`);
  process.exit(1);
}

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf-8', ...opts });
  if (r.error) fail(`cannot run ${cmd}: ${r.error.message}`);
  return r;
}

function runOk(cmd, cmdArgs, opts = {}) {
  const r = run(cmd, cmdArgs, opts);
  if (r.status !== 0) {
    fail(`${cmd} ${cmdArgs.join(' ')} exited ${r.status}: ${(r.stderr || r.stdout || '').trim().slice(-500)}`);
  }
  return r.stdout || '';
}

function entriesHash(catalogPath) {
  const doc = JSON.parse(readFileSync(catalogPath, 'utf-8'));
  return createHash('sha256').update(JSON.stringify(doc.entries)).digest('hex');
}

function gitShowHeadCatalogHash() {
  const r = run('git', ['show', `HEAD:${'data/catalog.json'}`], { cwd: ROOT });
  if (r.status !== 0) return null;
  try {
    const doc = JSON.parse(r.stdout);
    return createHash('sha256').update(JSON.stringify(doc.entries)).digest('hex');
  } catch { return null; }
}

// --- step 1: regenerate -------------------------------------------------
if (!existsSync(SRC)) fail(`source dataset missing: ${SRC}`);
const hadCatalog = existsSync(CATALOG);
const catalogBackup = hadCatalog ? readFileSync(CATALOG, 'utf-8') : null;
runOk('node', [join(ROOT, 'scripts', 'build-catalog.mjs')], {
  cwd: ROOT, env: { ...process.env, CATALOG_SRC: SRC },
});
const newHash = entriesHash(CATALOG);

let storedHash = null;
if (existsSync(HASH_FILE)) {
  storedHash = readFileSync(HASH_FILE, 'utf-8').trim() || null;
}
if (!storedHash) storedHash = gitShowHeadCatalogHash();

const changed = FORCE || storedHash !== newHash;
log(`catalog hash ${newHash.slice(0, 12)} (stored: ${storedHash ? storedHash.slice(0, 12) : 'none'}${FORCE ? ', --force' : ''})`);

function restoreCatalog() {
  if (hadCatalog) writeFileSync(CATALOG, catalogBackup);
  else rmSync(CATALOG, { force: true });
}

if (!changed) {
  restoreCatalog();
  if (!existsSync(HASH_FILE)) writeFileSync(HASH_FILE, newHash + '\n');
  log('no change: MCP catalog matches the verified dataset, nothing to deploy or publish');
  process.exit(0);
}

// --- dry-run: report only ----------------------------------------------
const pkg = JSON.parse(readFileSync(PKG_JSON, 'utf-8'));
const [maj, min, pat] = pkg.version.split('.').map(Number);
const newVersion = `${maj}.${min}.${pat + 1}`;

if (DRY_RUN) {
  restoreCatalog();
  log(`DRY-RUN: change detected (or --force). WOULD bump ${pkg.version} -> ${newVersion}, rebuild, commit + push catalog + version to master, deploy Vercel production (openvine-mcp), verify ${ENDPOINT}, npm pack + publish openvine-mcp@${newVersion}, poll registry until live. Nothing was deployed, published, or committed.`);
  process.exit(0);
}

// --- step 3: version bump + build + commit + push -----------------------
log(`change detected: bumping ${pkg.version} -> ${newVersion}`);
pkg.version = newVersion;
writeFileSync(PKG_JSON, JSON.stringify(pkg, null, 2) + '\n');
const serverTs = readFileSync(SERVER_TS, 'utf-8');
const bumped = serverTs.replace(
  /const SERVER_VERSION = '[^']+';/,
  `const SERVER_VERSION = '${newVersion}';`,
);
if (bumped === serverTs) fail('SERVER_VERSION pattern not found in src/server.ts');
writeFileSync(SERVER_TS, bumped);
writeFileSync(HASH_FILE, newHash + '\n');
runOk('npm', ['run', 'build'], { cwd: ROOT });
runOk('chmod', ['+x', join(ROOT, 'dist', 'server.js')]);
runOk('git', ['add', 'data/catalog.json', 'data/.last-synced-hash', 'package.json', 'src/server.ts'], { cwd: ROOT });
runOk('git', ['commit', '-m', `chore: weekly data refresh — catalog sync, v${newVersion}`], { cwd: ROOT });
runOk('git', ['push', 'origin', 'master'], { cwd: ROOT });
log(`committed + pushed v${newVersion} to master`);

// --- step 4: Vercel deploy ----------------------------------------------
function vercelCall(name, argsJson) {
  const out = runOk(VERCEL, ['call-tool', '--name', name, '--arguments-json', JSON.stringify(argsJson)]);
  const outer = JSON.parse(out);
  const inner = JSON.parse(outer.content[0].text);
  return inner.result;
}

log('creating Vercel production deployment from master...');
const dep = vercelCall('create_deployment', {
  teamId: TEAM_ID,
  requestBody: {
    name: PROJECT,
    target: 'production',
    gitSource: { type: 'github', org: 'saintbuilds', repo: PROJECT, ref: 'master' },
  },
});
const depId = dep.deployment.id;
log(`deployment ${depId} created, polling for READY...`);
const deadline = Date.now() + 10 * 60 * 1000;
let state = '';
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 20000));
  const cur = vercelCall('get_deployment', { idOrUrl: depId, teamId: TEAM_ID });
  state = cur.deployment.state;
  if (state === 'READY') break;
  if (['ERROR', 'CANCELED', 'FAILED'].includes(state)) {
    fail(`Vercel deployment ${depId} ended in state ${state}`);
  }
}
if (state !== 'READY') fail(`Vercel deployment ${depId} did not reach READY within 10 min (last state: ${state})`);
log(`Vercel deployment ${depId} READY`);

// Verify the live endpoint serves the new version.
const initBody = JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'refresh-check', version: '1.0' } },
});
const check = run('curl', ['-s', '-m', '30', '-X', 'POST', ENDPOINT,
  '-H', 'Content-Type: application/json', '-H', 'Accept: application/json, text/event-stream',
  '-d', initBody]);
if (check.status !== 0 || !check.stdout.includes(`"version":"${newVersion}"`)) {
  fail(`live endpoint check failed after deploy (curl status ${check.status}, body: ${(check.stdout || '').slice(0, 300)})`);
}
log(`live endpoint verified: serverInfo version ${newVersion}`);

// --- step 5: npm publish -------------------------------------------------
runOk('npm', ['pack'], { cwd: ROOT });
const pub = run('python3', [PUBLISH_HELPER], { cwd: ROOT });
if (pub.status !== 0) {
  fail(`npm publish failed: ${(pub.stderr || pub.stdout || '').trim().slice(-500)}`);
}
log(`npm publish accepted for openvine-mcp@${newVersion}, polling registry...`);
const regDeadline = Date.now() + 10 * 60 * 1000;
let live = false;
while (Date.now() < regDeadline) {
  await new Promise((r) => setTimeout(r, 30000));
  const meta = run('curl', ['-s', '-m', '30', REGISTRY]);
  try {
    const doc = JSON.parse(meta.stdout);
    if (doc.versions && doc.versions[newVersion]) {
      const tar = run('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '30',
        `https://registry.npmjs.org/openvine-mcp/-/openvine-mcp-${newVersion}.tgz`]);
      if (tar.stdout.trim() === '200') { live = true; break; }
      log(`registry lists ${newVersion} but tarball not 200 yet, waiting...`);
    }
  } catch { /* retry on parse/network blips */ }
}
if (!live) fail(`openvine-mcp@${newVersion} not live on the registry within 10 min`);
rmSync(join(ROOT, `openvine-mcp-${newVersion}.tgz`), { force: true });
log(`DONE: MCP data refreshed — Vercel ${depId} READY, npm openvine-mcp@${newVersion} live`);
