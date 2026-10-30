/**
 * Bundles recovery-e2e.entry.ts and runs it. The real RecoveryService and
 * NotificationService are inlined (via stub aliases for the app-only modules);
 * `firebase/*` and `@firebase/*` stay EXTERNAL so the bundle shares the exact
 * same Firestore client class that @firebase/rules-unit-testing hands out.
 *
 * Must run inside `firebase emulators:exec` so FIRESTORE_EMULATOR_HOST is set:
 *   firebase emulators:exec --project demo-tics --only firestore \
 *     "node firebase/tests/run-e2e-tests.mjs"
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const require = createRequire(join(repoRoot, 'Web_portal', 'package.json'));
const esbuild = require('esbuild');

const outDir = join(here, '.build');
const bundle = join(outDir, 'recovery-e2e.bundle.mjs');

/** App modules that have no Node implementation — swapped for test stubs. */
const stubAliases = {
  name: 'tics-e2e-aliases',
  setup(build) {
    build.onResolve({ filter: /^@\/src\/firebase\/firebaseApp$/ }, () => ({
      path: join(here, 'stubs', 'e2e-firebaseApp.mjs'),
    }));
    build.onResolve({ filter: /^@\/src\/services\/DirectionsService$/ }, () => ({
      path: join(here, 'stubs', 'directions.mjs'),
    }));
  },
};

async function main() {
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  await esbuild.build({
    entryPoints: [join(here, 'recovery-e2e.entry.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    packages: 'external',
    outfile: bundle,
    plugins: [stubAliases],
    logLevel: 'warning',
  });

  execFileSync(process.execPath, [bundle], {
    cwd: repoRoot, // the entry resolves firebase/firestore.rules from the repo root
    stdio: 'inherit',
  });
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
