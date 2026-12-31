import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { UpdateStatus } from '../shared/types';
import type { AuthenticodeCheck } from './authenticode';
import { downloadPackage, fetchManifest, type TransferOptions, verifyPackage } from './download';
import { errorInfo, UpdateError } from './errors';
import { copyTree, removeTree, treeSize } from './files';
import type { Logger } from './logger';
import { type SignedManifest, type UpdateConfig, verifyManifest } from './manifest';
import { recoveryExeName, supervisorRunning, type Transaction, type UpdateStore } from './transaction';
import { compareVersions } from './version';

export interface ManagerDeps {
  store: UpdateStore;
  config: UpdateConfig;
  log: Logger;
  currentVersion: string;
  installDir: string;
  exeName: string;
  transfer: TransferOptions;
  verifyAuthenticode: AuthenticodeCheck;
  /** Starts the recovery copy as supervisor. Resolves once the process exists. */
  startSupervisor: (recoveryExe: string) => Promise<void>;
  /** Registers / removes "resume at next sign-in", used only while an update is being installed. */
  setResume: (recoveryExe: string | null) => void;
  /** Reason why updates are off (development run, missing configuration), or null. */
  disabledReason: string | null;
}

export class UpdateManager extends EventEmitter<{ status: [UpdateStatus] }> {
  #status: UpdateStatus;
  #ready: SignedManifest | null = null;
  #running: Promise<void> | null = null;
  #applying = false;

  constructor(private readonly d: ManagerDeps) {
    super();
    this.#status = {
      state: d.disabledReason ? 'disabled' : 'idle', channel: d.config.channel, currentVersion: d.currentVersion,
      latestVersion: null, releaseNotes: null, mandatory: false, progress: null, message: d.disabledReason,
      lastCheckedAt: null, rolledBackFrom: null,
    };
  }

  get status(): UpdateStatus { return this.#status; }

  #set(patch: Partial<UpdateStatus>): void {
    this.#status = { ...this.#status, ...patch };
    this.emit('status', this.#status);
  }

  /**
   * Run at startup, before the window opens. Returns "busy" when a supervisor is replacing files
   * right now, in which case this process must exit.
   */
  async reconcile(token: string | null): Promise<'ok' | 'busy'> {
    const { store, log, currentVersion } = this.d;
    const tx = await store.readTransaction();
    if (tx && tx.token !== token) {
      if (supervisorRunning(tx)) return 'busy';
      if (tx.to !== currentVersion) {
        log('warn', 'update.interrupted', { version: tx.to, phase: tx.phase });
        await store.recordFailed(tx, 'The update was interrupted.');
        this.d.setResume(null);
        await store.clearTransaction();
      }
    }
    const failed = await store.readFailed();
    if (failed) {
      if (compareVersions(failed.version, currentVersion) > 0) this.#set({ rolledBackFrom: failed.version });
      else await store.clearFailed();
    }
    return 'ok';
  }

  /** Call once the window has loaded and answered. This is what allows an update to be kept. */
  async markHealthy(token: string | null): Promise<void> {
    const { store, currentVersion, log } = this.d;
    const tx = await store.readTransaction();
    if (!tx || tx.to !== currentVersion) return;
    if (tx.token === token && supervisorRunning(tx)) {
      await store.reportHealthy(tx.token, currentVersion);
    } else {
      // The supervisor was lost (for example a power cut) but this version demonstrably works.
      log('info', 'update.committed', { from: tx.from, to: tx.to, by: 'app' });
      this.d.setResume(null);
      await store.clearTransaction();
      await store.clearFailed();
    }
  }

  /** Removes the recovery copy and old packages. Safe to call at any time; does nothing mid-update. */
  async cleanUp(): Promise<void> {
    const { store, log } = this.d;
    if (this.#running || this.#applying || this.#ready || (await store.readTransaction())) return;
    for (const path of [store.recovery, store.downloads]) {
      await removeTree(store.fs, path).catch((e) => log('warn', 'cleanup.failed', errorInfo(e)));
    }
  }

  /** Checks and downloads. Never throws, never blocks the app, and joins a check already running. */
  check(manual = false): Promise<void> {
    if (this.d.disabledReason || this.#applying) return Promise.resolve();
    this.#running ??= this.#check(manual).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #check(manual: boolean): Promise<void> {
    const { store, config, log, currentVersion, transfer } = this.d;
    try {
      this.#set({ state: 'checking', message: null, progress: null });
      const manifest = verifyManifest(await fetchManifest(config.manifestUrl, transfer), config);
      this.#set({ lastCheckedAt: new Date().toISOString() });
      log('info', 'check.finished', { current: currentVersion, latest: manifest.version, manual });

      if (compareVersions(manifest.version, currentVersion) <= 0) {
        this.#ready = null;
        this.#set({ state: 'up-to-date', latestVersion: currentVersion, releaseNotes: null, mandatory: false, rolledBackFrom: null });
        return;
      }
      this.#set({ latestVersion: manifest.version, releaseNotes: manifest.release_notes, mandatory: manifest.mandatory });

      // A package that already failed here is not retried in the background, only on request.
      const failed = await store.readFailed();
      if (failed?.sha256 === manifest.sha256 && !manual) {
        this.#ready = null;
        this.#set({ state: 'idle', message: `Version ${failed.version} did not work on this computer. Waiting for a newer version.` });
        return;
      }

      if (this.#ready && this.#ready.sha256 !== manifest.sha256) this.#ready = null;
      this.#set({ state: 'downloading', progress: 0 });
      await this.#assertDiskSpace(manifest.size);
      let shown = 0;
      const target = store.packagePath(manifest.version);
      await downloadPackage(store.fs, { url: manifest.download_url, sha256: manifest.sha256, size: manifest.size }, target, transfer, (p) => {
        if (p - shown >= 0.01 || p === 1) { shown = p; this.#set({ progress: p }); }
      });
      if (config.publisherName) {
        try {
          await this.d.verifyAuthenticode(target, config.publisherName);
        } catch (e) {
          await store.fs.promises.rm(target, { force: true });
          throw e;
        }
      }
      this.#ready = manifest;
      log('info', 'download.verified', { version: manifest.version, sha256: manifest.sha256, publisher: config.publisherName || 'not enforced' });
      this.#set({ state: 'ready', progress: null, message: null });
    } catch (e) {
      const offline = e instanceof UpdateError && e.code === 'NETWORK';
      log(offline ? 'warn' : 'error', 'check.failed', errorInfo(e));
      if (offline && this.#ready) return this.#set({ state: 'ready', progress: null }); // still installable
      this.#ready = null;
      this.#set({
        state: offline ? 'offline' : 'error', progress: null,
        message: e instanceof UpdateError ? e.message : 'The update could not be completed. See the update log for details.',
      });
    }
  }

  get canApply(): boolean { return this.#ready !== null && !this.#applying; }

  /** Hands over to the supervisor. When this returns true the caller must quit the app promptly. */
  async apply(mode: Transaction['mode']): Promise<boolean> {
    const { store, log, installDir, exeName } = this.d;
    const manifest = this.#ready;
    if (!manifest || this.#applying) return false;
    this.#applying = true;
    this.#set({ state: 'installing', message: null });
    const recoveryExe = `${store.recovery}${process.platform === 'win32' ? '\\' : '/'}${recoveryExeName(exeName)}`;
    try {
      await verifyPackage(store.fs, store.packagePath(manifest.version), manifest);
      if (process.platform !== 'win32') await store.fs.promises.chmod(store.packagePath(manifest.version), 0o755);
      await this.#assertDiskSpace((await treeSize(store.fs, installDir)) * 2);
      await store.clearTransaction();
      await removeTree(store.fs, store.recovery);
      await copyTree(store.fs, installDir, store.recovery, { [exeName]: recoveryExeName(exeName) });
      await store.writeTransaction({
        token: randomUUID(), from: this.d.currentVersion, to: manifest.version, phase: 'prepared', mode, installDir, exeName,
        appPid: process.pid, supervisorPid: null, startedAt: Date.now(), manifest,
      });
      this.d.setResume(recoveryExe);
      await this.d.startSupervisor(recoveryExe);
      log('info', 'update.handed-over', { version: manifest.version, mode });
      return true;
    } catch (e) {
      log('error', 'apply.failed', errorInfo(e));
      this.d.setResume(null);
      await store.clearTransaction().catch(() => undefined);
      this.#applying = false;
      this.#ready = null;
      this.#set({ state: 'error', message: e instanceof UpdateError ? e.message : 'The update could not be started. Your current version was not changed.' });
      return false;
    }
  }

  async #assertDiskSpace(bytes: number): Promise<void> {
    const { store } = this.d;
    await store.fs.promises.mkdir(store.root, { recursive: true });
    const s = await store.fs.promises.statfs(store.root);
    if (s.bavail * s.bsize < bytes + 200 * 1024 * 1024) {
      throw new UpdateError('DISK_SPACE', 'There is not enough free disk space to install the update.');
    }
  }
}
