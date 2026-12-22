import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcSkills = resolve(rootDir, 'skills');
const targetSkills = resolve(rootDir, 'integrations/antigravity/ariq/skills');

await rm(targetSkills, { recursive: true, force: true });
await mkdir(targetSkills, { recursive: true });
await cp(srcSkills, targetSkills, { recursive: true });
console.log(`Synced skills/ -> ${targetSkills}`);
