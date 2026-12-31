import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type * as NodeFs from 'node:fs';
import { join } from 'node:path';

/**
 * Electron patches `fs` so that app.asar looks like a folder. The updater copies whole
 * installations, so it must use the unpatched module ("original-fs"), which is passed in.
 */
export type Fs = typeof NodeFs;

export async function sha256File(fs: Fs, file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export async function copyTree(fs: Fs, from: string, to: string, rename: Record<string, string> = {}): Promise<void> {
  await fs.promises.mkdir(to, { recursive: true });
  for (const entry of await fs.promises.readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, rename[entry.name] ?? entry.name);
    if (entry.isDirectory()) await copyTree(fs, source, target);
    else if (entry.isSymbolicLink()) await fs.promises.symlink(await fs.promises.readlink(source), target);
    else await fs.promises.copyFile(source, target);
  }
}

export async function treeSize(fs: Fs, dir: string): Promise<number> {
  let total = 0;
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    total += entry.isDirectory() ? await treeSize(fs, p) : (await fs.promises.lstat(p)).size;
  }
  return total;
}

/** Windows keeps files locked briefly after a process exits or while antivirus scans them. */
export async function withRetry<T>(action: () => Promise<T>, attempts = 20, delayMs = 500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await action();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (i >= attempts || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(code)) throw e;
      await sleep(delayMs);
    }
  }
}

export const removeTree = (fs: Fs, path: string) =>
  withRetry(() => fs.promises.rm(path, { recursive: true, force: true }));

export async function writeJsonAtomic(fs: Fs, file: string, value: unknown): Promise<void> {
  const temp = `${file}.tmp`;
  const handle = await fs.promises.open(temp, 'w');
  try {
    await handle.writeFile(JSON.stringify(value, null, 2));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await withRetry(() => fs.promises.rename(temp, file));
}

/** Missing or damaged state files read as null; they are never fatal. */
export async function readJson<T>(fs: Fs, file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
