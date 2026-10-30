/**
 * Bundles recovery-logic.entry.ts (esbuild, with Firestore/Directions
 * stubs) and runs the seeded recovery-engine scenarios in plain Node.
 * Works on Windows without Git Bash path-mangling issues.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, rmSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const esbuildBin = join(repoRoot, 'Web_portal', 'node_modules', 'esbuild', 'bin', 'esbuild');
const tmpDir = join(repoRoot, 'node_modules', '.cache', 'tics-recovery-tests');
const bundle = join(tmpDir, 'recovery-logic.bundle.mjs');

if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

execFileSync(
  process.execPath,
  [
    esbuildBin,
    join(here, 'recovery-logic.entry.ts'),
    '--bundle',
    '--platform=node',
    '--format=esm',
    `--outfile=${bundle}`,
    `--alias:@/src/firebase/firebaseApp=${join(here, 'stubs', 'firebaseApp.mjs')}`,
    `--alias:firebase/firestore=${join(here, 'stubs', 'firestore.mjs')}`,
    `--alias:@/src/services/DirectionsService=${join(here, 'stubs', 'directions.mjs')}`,
  ],
  { stdio: 'inherit' },
);

try {
  execFileSync(process.execPath, [bundle], { stdio: 'inherit' });
} catch {
  // The bundle already printed its failure summary; mirror its exit code.
  process.exit(1);
} finally {
  rmSync(bundle, { force: true });
}
