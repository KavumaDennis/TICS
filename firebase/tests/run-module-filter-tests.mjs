/**
 * Bundles module-filters.entry.ts with esbuild and executes the Explore,
 * Alerts, Recommendations, and Trip Recovery pure-logic regression tests.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, rmSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const esbuildBin = join(repoRoot, 'Web_portal', 'node_modules', 'esbuild', 'bin', 'esbuild');
const tmpDir = join(repoRoot, 'node_modules', '.cache', 'tics-recovery-tests');
const bundle = join(tmpDir, 'module-filters.bundle.mjs');

if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });

execFileSync(
  process.execPath,
  [
    esbuildBin,
    join(here, 'module-filters.entry.ts'),
    '--bundle',
    '--platform=node',
    '--format=esm',
    `--outfile=${bundle}`,
  ],
  { stdio: 'inherit' },
);

try {
  execFileSync(process.execPath, [bundle], { stdio: 'inherit' });
} catch {
  process.exit(1);
} finally {
  rmSync(bundle, { force: true });
}
