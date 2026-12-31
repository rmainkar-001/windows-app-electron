import { join, parse } from 'node:path';
import { type Fs, readJson, writeJsonAtomic } from './files';
import type { SignedManifest } from './manifest';

/** Tells a copy of the app to run as the update supervisor instead of opening its window. */
export const SUPERVISOR_FLAG = '--update-supervisor';
export const TOKEN_FLAG = '--update-token=';
/** Start hidden, report health, exit. Used when updating after the user has closed the app. */
export const PROBE_FLAG = '--update-probe';

export interface Transaction {
  token: string;
  from: string;
  to: string;
  phase: 'prepared' | 'installing' | 'verifying' | 'rolling-back';
  /** restart: reopen the app afterwards. quit: the user closed it, so leave it closed. */
  mode: 'restart' | 'quit';
  installDir: string;
  exeName: string;
  appPid: number;
  supervisorPid: number | null;
  startedAt: number;
  manifest: SignedManifest;
}

export interface FailedUpdate { version: string; sha256: string; reason: string; at: string }

export class UpdateStore {
  readonly downloads: string;
  readonly recovery: string;
  readonly log: string;
  readonly #tx: string;
  readonly #health: string;
  readonly #failed: string;

  constructor(readonly fs: Fs, readonly root: string) {
    this.downloads = join(root, 'downloads');
    this.recovery = join(root, 'recovery');
    this.log = join(root, 'update.log');
    this.#tx = join(root, 'transaction.json');
    this.#health = join(root, 'health.json');
    this.#failed = join(root, 'failed.json');
  }

  packagePath(version: string): string {
    return join(this.downloads, `update-${version}${process.platform === 'win32' ? '.exe' : ''}`);
  }

  readTransaction = () => readJson<Transaction>(this.fs, this.#tx);
  writeTransaction = (tx: Transaction) => writeJsonAtomic(this.fs, this.#tx, tx);

  async clearTransaction(): Promise<void> {
    await this.fs.promises.rm(this.#tx, { force: true });
    await this.fs.promises.rm(this.#health, { force: true });
  }

  /** Called by the new version once its window has loaded and works. */
  reportHealthy = (token: string, version: string) => writeJsonAtomic(this.fs, this.#health, { token, version });

  async isHealthy(tx: Transaction): Promise<boolean> {
    const h = await readJson<{ token: string; version: string }>(this.fs, this.#health);
    return h?.token === tx.token && h.version === tx.to;
  }

  readFailed = () => readJson<FailedUpdate>(this.fs, this.#failed);
  recordFailed = (tx: Transaction, reason: string) => writeJsonAtomic(this.fs, this.#failed,
    { version: tx.to, sha256: tx.manifest.sha256, reason, at: new Date().toISOString() } satisfies FailedUpdate);
  clearFailed = () => this.fs.promises.rm(this.#failed, { force: true });
}

/**
 * The recovery copy has a different process name because the installer closes every running
 * process named like the app. The supervisor must survive that.
 */
export function recoveryExeName(exeName: string): string {
  const { name, ext } = parse(exeName);
  return `${name}-recovery${ext}`;
}

export function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

export function supervisorRunning(tx: Transaction, now = Date.now()): boolean {
  const age = now - tx.startedAt;
  if (tx.supervisorPid === null) return age < 2 * 60_000; // just handed over
  return age < 30 * 60_000 && isAlive(tx.supervisorPid);
}
