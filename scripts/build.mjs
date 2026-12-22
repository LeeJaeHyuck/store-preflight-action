import { build } from 'esbuild';

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/entry-action.js'], outfile: 'dist/index.js' });
await build({
  ...common,
  entryPoints: ['src/entry-cli.js'],
  outfile: 'dist/cli.js',
  banner: { js: '#!/usr/bin/env node' },
});
