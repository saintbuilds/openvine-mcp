// Builds the Vercel Build Output API layout in .vercel/output/.
//
// Why this exists: Vercel's zero-config build never registered the MCP
// function — two production deployments failed with
// STATIC_BUILD_NO_OUT_DIR even though an api/ function existed and the
// functions key was declared in vercel.json. The Build Output API removes
// all detection magic: this script writes the exact output layout Vercel serves.
//
// Layout produced:
//   .vercel/output/config.json                          {"version": 3}
//   .vercel/output/functions/mcp.func/index.cjs        CJS wrapper (launcher entrypoint)
//   .vercel/output/functions/mcp.func/bundle.cjs       esbuild bundle of src/http.ts
//   .vercel/output/functions/mcp.func/.vc-config.json
//   .vercel/output/functions/mcp.func/data/catalog.json  trimmed catalog (runtime fs read)
//   .vercel/output/static/**                           copy of public/
//
// The function directory decides the route: functions/mcp.func serves
// POST /mcp (the designed endpoint).
//
// The catalog copy MUST live inside mcp.func: files outside a .func
// directory are not deployed with the function, and catalog.ts reads it
// with fs at runtime — a copy at functions/data/ is invisible at runtime
// and the function crashes with FUNCTION_INVOCATION_FAILED.
//
// The bundle is ESM; import.meta.url inside it points at the bundle file,
// so catalog.ts resolves ./data/catalog.json to
// functions/mcp.func/data/catalog.json — which is where the script copies it.
import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.vercel', 'output');
const FUNC = join(OUT, 'functions', 'mcp.func');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FUNC, { recursive: true });

// The Vercel Nodejs launcher loads the entrypoint with require() (CJS):
// an ESM bundle fails at load with "Cannot use import statement outside
// a module" (verified in runtime logs, dpl_CMskyLRWSCA2uWLEH3T2FsnWo4ZK).
// So the bundle is CJS, and index.cjs is a 1-line CJS wrapper re-exporting
// it as module.exports (the function the launcher calls with (req, res)).
// The entrypoint is .cjs (not .js) so Node treats it as CJS even though
// the repo root package.json says "type": "module".
// esbuild rewrites import.meta.url in the CJS bundle to a file-URL shim,
// so catalog.ts path resolution keeps working.
await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'http.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: join(FUNC, 'bundle.cjs'),
  logLevel: 'warning',
});

writeFileSync(
  join(FUNC, 'index.cjs'),
  "// CJS entrypoint the Vercel Nodejs launcher requires.\nmodule.exports = require('./bundle.cjs').default;\n",
);

writeFileSync(
  join(FUNC, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs26.x',
      handler: 'index.cjs',
      launcher: { type: 'Nodejs', entrypoint: 'index.cjs' },
      shouldAddHelpers: true,
      shouldAddSourcemapSupport: false,
      supportsResponseStreaming: true,
      maxDuration: 10,
    },
    null,
    2,
  ),
);

// Catalog data: copied INSIDE the .func dir, not bundled — catalog.ts
// reads it with fs at runtime (see the header comment: files outside
// .func are not deployed with the function).
mkdirSync(join(FUNC, 'data'), { recursive: true });
cpSync(join(ROOT, 'data', 'catalog.json'), join(FUNC, 'data', 'catalog.json'));

// Static landing page (humans visiting the URL).
if (existsSync(join(ROOT, 'public'))) {
  cpSync(join(ROOT, 'public'), join(OUT, 'static'), { recursive: true });
}

writeFileSync(join(OUT, 'config.json'), JSON.stringify({ version: 3 }, null, 2));
console.log(`vercel output: ${OUT}`);
