import { symlinkSync } from 'node:fs';
import type { TestContext } from 'vitest';

// A directory junction still exercises the installer's lstat guard on Windows
// machines without the privilege to create symbolic links.
export function directoryLink(target: string, link: string) {
  try {
    symlinkSync(target, link, 'dir');
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    symlinkSync(target, link, 'junction');
  }
}

export function fileLinkOrSkip(ctx: TestContext, target: string, link: string) {
  try {
    symlinkSync(target, link, 'file');
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    ctx.skip('Creating a file symlink requires Windows Developer Mode or symlink privileges');
  }
}
