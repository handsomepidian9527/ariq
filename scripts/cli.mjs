#!/usr/bin/env node
// Preserve the published no-args stdio ABI; management actions must be explicit.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length === 2) {
  await import('../dist/server.mjs');
} else if (process.argv.length === 3 && ['--version', '-v'].includes(process.argv[2])) {
  const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  console.log(pkg.version);
} else {
  const { manage, parseManage, help } = await import('./scoped-manager.mjs');
  if (process.argv.length === 3 && ['--help', '-h'].includes(process.argv[2])) {
    console.log(help);
  } else {
    try {
      const result = await manage(parseManage(process.argv.slice(2)));
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.ok ? 0 : 2;
    } catch (e) {
      console.error('[ariq manager] ' + e.message);
      process.exitCode = 1;
    }
  }
}
