/**
 * Helper script for building all 7 Looker IIFE bundles sequentially (`npm run build`).
 */
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

// Run the Vite CLI with the current Node binary rather than through `npx`,
// so the build works on every OS and with any package manager.
const require = createRequire(import.meta.url);
const viteCli = join(
  dirname(require.resolve('vite/package.json')),
  'bin',
  'vite.js',
);

for (const entry of [
  'timeseries',
  'variance_bar',
  'pin',
  'waterfall',
  'line',
  'table',
  'tree',
]) {
  execFileSync(process.execPath, [viteCli, 'build'], {
    stdio: 'inherit',
    env: {...process.env, VIZ_ENTRY: entry},
  });
}
