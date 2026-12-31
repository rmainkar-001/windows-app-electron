import { app } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

/** Sample feature. Replace this module (and Notes.tsx) with your own application logic. */
export function registerNotes(handle: (channel: string, action: (value: unknown) => unknown) => void): void {
  const file = join(app.getPath('userData'), 'notes.txt');
  handle('notes:load', () => fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return '';
    throw e;
  }));
  let queue = Promise.resolve();
  handle('notes:save', (text) => {
    if (typeof text !== 'string' || text.length > 1_000_000) throw new Error('Invalid note');
    const save = queue.then(async () => {
      await fs.writeFile(`${file}.tmp`, text);
      await fs.rename(`${file}.tmp`, file);
    });
    queue = save.catch(() => undefined);
    return save;
  });
}
