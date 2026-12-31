import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AuthenticodeCheck } from './authenticode';
import { verifyPackage } from './download';
import { errorInfo, UpdateError } from './errors';
import { copyTree, removeTree, withRetry } from './files';
import type { Logger } from './logger';
import { type UpdateConfig, verifyManifest } from './manifest';
import { isAlive, PROBE_FLAG, recoveryExeName, TOKEN_FLAG, type Transaction, type UpdateStore } from './transaction';

export interface SupervisorDeps {
  store: UpdateStore;
  config: UpdateConfig;
  log: Logger;
  verifyAuthenticode: AuthenticodeCheck;
  /** Removes the "resume at next sign-in" entry. */
  clearResume: () => void;
  installerArgs?: string[];
  healthTimeoutMs?: number;
  /** After reporting healthy, the app must not crash for this long. */
  settleMs?: number;
}

const exitOf = (child: ChildProcess) => new Promise<number>((resolve) => {
  child.once('error', () => resolve(-1));
  child.once('exit', (code) => resolve(code ?? -1));
});

function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

/**
 * Runs in a copy of the OLD, known-good version, outside the install folder. It therefore keeps
 * working even when the new version cannot start at all.
 */
export async function runSupervisor(d: SupervisorDeps): Promise<'committed' | 'rolled-back' | 'aborted' | 'nothing-to-do'> {
  const { store, log } = d;
  const tx = await store.readTransaction();
  if (!tx) { d.clearResume(); return 'nothing-to-do'; }
  const resuming = tx.phase !== 'prepared';
  tx.supervisorPid = process.pid;
  tx.startedAt = Date.now();
  await store.writeTransaction(tx);
  log('info', resuming ? 'supervisor.resumed' : 'supervisor.started', { from: tx.from, to: tx.to, phase: tx.phase });

  const appExe = join(tx.installDir, tx.exeName);
  const launch = (args: string[] = []) => {
    const child = spawn(appExe, args, { detached: true, stdio: 'ignore', cwd: tx.installDir });
    child.on('error', (e) => log('error', 'launch.failed', errorInfo(e)));
    return child;
  };
  const setPhase = async (phase: Transaction['phase']) => { tx.phase = phase; await store.writeTransaction(tx); };
  const finish = async () => { d.clearResume(); await store.clearTransaction(); };

  // 1. Nothing is touched until the old app has closed and the package is verified again.
  if (!resuming) {
    try {
      for (let i = 0; isAlive(tx.appPid); i++) {
        if (i > 120) throw new UpdateError('INSTALL_FAILED', 'The app did not close, so the update was postponed.');
        await sleep(250);
      }
      const manifest = verifyManifest(tx.manifest, d.config);
      if (manifest.version !== tx.to) throw new UpdateError('MANIFEST_INVALID', 'The update information is not valid.');
      await verifyPackage(store.fs, store.packagePath(tx.to), manifest);
      if (d.config.publisherName) await d.verifyAuthenticode(store.packagePath(tx.to), d.config.publisherName);
    } catch (e) {
      log('error', 'supervisor.aborted', errorInfo(e));
      await store.recordFailed(tx, e instanceof Error ? e.message : String(e));
      await finish();
      if (tx.mode === 'restart' && !isAlive(tx.appPid)) launch().unref();
      return 'aborted';
    }
  }

  // 2. Install and prove that the new version works. An interrupted run goes straight to rollback.
  let app: ChildProcess | null = null;
  try {
    if (resuming) {
      if (tx.phase !== 'verifying' || !(await store.isHealthy(tx))) {
        throw new UpdateError('INSTALL_FAILED', 'The update was interrupted.', `phase ${tx.phase}`);
      }
    } else {
      await setPhase('installing');
      const installer = spawn(store.packagePath(tx.to), d.installerArgs ?? ['--updated', '/S'], { stdio: 'ignore', windowsHide: true });
      const code = await Promise.race([exitOf(installer), sleep(10 * 60_000, 'timeout' as const, { ref: false })]);
      if (code !== 0) {
        killTree(installer);
        throw new UpdateError('INSTALL_FAILED', 'The installer did not finish.', `result ${code}`);
      }
      log('info', 'installer.finished', { version: tx.to });

      await setPhase('verifying');
      const args = [`${TOKEN_FLAG}${tx.token}`, ...(tx.mode === 'quit' ? [PROBE_FLAG] : [])];
      app = launch(args);
      let exited: number | null = null;
      void exitOf(app).then((c) => { exited = c; });
      const deadline = Date.now() + (d.healthTimeoutMs ?? 180_000);
      while (!(await store.isHealthy(tx))) {
        if (exited !== null) throw new UpdateError('INSTALL_FAILED', 'The new version could not start.', `exit code ${exited}`);
        if (Date.now() > deadline) throw new UpdateError('INSTALL_FAILED', 'The new version did not respond.');
        await sleep(200);
      }
      for (const end = Date.now() + (d.settleMs ?? 10_000); Date.now() < end && exited === null;) await sleep(200);
      if (exited !== null && exited !== 0) {
        throw new UpdateError('INSTALL_FAILED', 'The new version stopped unexpectedly.', `exit code ${exited}`);
      }
      app.unref();
    }
    log('info', 'update.committed', { from: tx.from, to: tx.to });
    await store.clearFailed();
    await finish();
    return 'committed';
  } catch (e) {
    log('error', 'update.failed', { version: tx.to, ...errorInfo(e) });
    if (app) killTree(app);
    await setPhase('rolling-back');
    await store.recordFailed(tx, e instanceof Error ? e.message : String(e));
  }

  // 3. Put the old version back. The copy is completed first and then swapped in by rename.
  const { fs } = store;
  const restore = `${tx.installDir}.restore`;
  const broken = `${tx.installDir}.failed`;
  try {
    await removeTree(fs, restore);
    await copyTree(fs, store.recovery, restore, { [recoveryExeName(tx.exeName)]: tx.exeName });
    if (fs.existsSync(tx.installDir)) {
      await removeTree(fs, broken);
      await withRetry(() => fs.promises.rename(tx.installDir, broken), 60);
    }
    await withRetry(() => fs.promises.rename(restore, tx.installDir), 60);
  } catch (e) {
    // Keep the transaction and the sign-in entry, so the next sign-in tries again.
    log('error', 'rollback.failed', errorInfo(e));
    throw e;
  }
  log('info', 'rollback.finished', { restored: tx.from });
  await finish();
  await removeTree(fs, broken).catch((e) => log('warn', 'cleanup.failed', errorInfo(e)));
  if (tx.mode === 'restart' || resuming) launch().unref();
  return 'rolled-back';
}
