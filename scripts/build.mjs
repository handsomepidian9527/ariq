import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(rootDir, 'dist/server.mjs');
const parsersOutFile = resolve(rootDir, 'dist/config-parsers.mjs');
const agyBundleOut = resolve(rootDir, 'integrations/antigravity/ariq/dist/server.mjs');

await mkdir(dirname(outFile), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: outFile,
  banner: {
    js: [
      '#!/usr/bin/env node',
      'import { createRequire as __ariqCreateRequire } from "node:module";',
      'const require = __ariqCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  external: ['node:*'],
  logLevel: 'info',
});

await chmod(outFile, 0o755);

await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/cli/config-parsers.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  mainFields: ['module', 'main'],
  outfile: parsersOutFile,
  banner: {
    js: [
      'import { createRequire as __ariqCreateRequire } from "node:module";',
      'const require = __ariqCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  external: ['node:*'],
  logLevel: 'info',
});

await mkdir(dirname(agyBundleOut), { recursive: true });
await copyFile(outFile, agyBundleOut);
await chmod(agyBundleOut, 0o755);

console.log(`Built executable MCP server bundle: ${outFile}`);
console.log(`Built bundled CLI config parsers: ${parsersOutFile}`);
console.log(`Copied bundle into Antigravity plugin: ${agyBundleOut}`);
