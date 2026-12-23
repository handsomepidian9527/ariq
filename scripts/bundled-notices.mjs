/** Generate from exact lockfile-installed dependency texts, no network access. Usage:
 * node bundled-notices.mjs PATH_TO_ARIQ > RUNTIME_NOTICES.txt
 * Treat absent licenses as build failures. */
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const require = createRequire(join(root, 'package.json'));
const { build } = require('esbuild');
const b = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts', 'src/cli/config-parsers.ts'],
  outdir: 'dist',
  write: false,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  mainFields: ['module', 'main'],
  external: ['node:*'],
  metafile: true,
});
const pkgDirs = new Set();
for (const out of Object.values(b.metafile.outputs)) {
  for (const [input, weight] of Object.entries(out.inputs)) {
    if (!weight.bytesInOutput || !input.startsWith('node_modules/')) continue;
    const parts = input.split('node_modules/').at(-1).split('/');
    const pkg = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    const dir = input.substring(0, input.lastIndexOf('node_modules/') + 'node_modules/'.length) + pkg;
    pkgDirs.add(dir);
  }
}
const chunks = [
  'ARIQ runtime & CLI bundles: licenses of packages contributing bytes',
  'Generated from the local locked dependency tree using esbuild metafile.',
];
for (const d of [...pkgDirs].sort()) {
  const dir = join(root, d);
  const p = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const files = (await readdir(dir))
    .filter((f) => /^(?:licen[cs]es?|copying|notice)(?:$|[.-])/i.test(f))
    .sort();
  if (!files.some((f) => /^(?:licen[cs]es?|copying)(?:$|[.-])/i.test(f))) {
    throw Error('License missing: ' + p.name);
  }
  for (const f of files) {
    const raw = (await readFile(join(dir, f), 'utf8')).replace(/\r\n/g, '\n').trimEnd();
    chunks.push(
      '\n===== ' + p.name + '@' + p.version + ' / ' + f + ' =====\n' + raw,
    );
  }
}
console.log(chunks.join('\n'));
