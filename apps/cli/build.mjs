// Bundles the CLI into dist/index.js. The runner imports the desktop app's
// request resolver, HTTP engine and script sandbox, so `chita run` sends a
// request exactly as the app does; esbuild pulls those files in.
import { build } from 'esbuild';
import { chmodSync } from 'node:fs';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  // Native module: resolved from node_modules at run time.
  external: ['better-sqlite3'],
  logLevel: 'warning',
});
chmodSync('dist/index.js', 0o755);
