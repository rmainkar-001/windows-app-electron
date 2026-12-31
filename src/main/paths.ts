import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UpdateConfig } from '../updater/manifest';

export const config = JSON.parse(readFileSync(join(__dirname, '..', 'update.config.json'), 'utf8')) as UpdateConfig;

/** Machine-local and outside the install folder, which the installer replaces. */
export const updatesRoot = join(process.env.LOCALAPPDATA ?? app.getPath('appData'), `${app.getName()}-updates`);

export const arg = (prefix: string): string | null =>
  process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length) ?? null;

/** Standard per-user sign-in entry. It exists only while an update is being installed. */
export function setResume(recoveryExe: string | null, flag: string): void {
  if (process.platform !== 'win32') return;
  app.setLoginItemSettings({
    openAtLogin: recoveryExe !== null, name: `${app.getName()} update recovery`,
    path: recoveryExe ?? process.execPath, args: [flag],
  });
}
