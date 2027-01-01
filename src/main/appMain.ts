import { spawn } from 'node:child_process';
import * as originalFs from 'original-fs';
import { promises as fs } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, type IpcMainEvent, session, shell } from 'electron';
import { verifyAuthenticode } from '../updater/authenticode';
import { createLogger } from '../updater/logger';
import { PROBE_FLAG, SUPERVISOR_FLAG, TOKEN_FLAG, UpdateStore } from '../updater/transaction';
import { UpdateManager } from '../updater/updateManager';
import { registerApp } from './ipc';
import { Host } from './host';
import { arg, config, setResume, updatesRoot } from './paths';

const FIRST_CHECK_MS = 10_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60_000;
const RETRY_INTERVAL_MS = 15 * 60_000;

function disabledReason(): string | null {
  if (!app.isPackaged) return 'Updates are off while running from source.';
  if (dirname(process.execPath) === join(updatesRoot, 'recovery')) return 'Updates are off in the recovery copy.';
  if (config.manifestUrl.includes('OWNER/REPO') || !Object.keys(config.publicKeys).length) {
    return 'Updates are not configured in this build.';
  }
  return null;
}

export async function start(): Promise<void> {
  const probe = process.argv.includes(PROBE_FLAG);
  const token = arg(TOKEN_FLAG);
  if (!app.requestSingleInstanceLock()) return app.exit(0);

  const store = new UpdateStore(originalFs, updatesRoot);
  const log = createLogger(store.log, 'app');
  await app.whenReady();

  // A separate session, so that plain http is blocked for every request, including redirects.
  const net = session.fromPartition('updater');
  net.webRequest.onBeforeRequest((details, done) => {
    const loopback = config.allowInsecureLoopback === true && details.url.startsWith('http://127.0.0.1:');
    done({ cancel: !details.url.startsWith('https://') && !loopback });
  });

  const updates = new UpdateManager({
    store, config, log, verifyAuthenticode,
    currentVersion: app.getVersion(),
    installDir: dirname(process.execPath),
    exeName: basename(process.execPath),
    transfer: { fetch: (url, init) => net.fetch(url, init), allowInsecureLoopback: config.allowInsecureLoopback },
    disabledReason: disabledReason(),
    setResume: (exe) => setResume(exe, SUPERVISOR_FLAG),
    startSupervisor: (exe) => new Promise((resolve, reject) => {
      const child = spawn(exe, [SUPERVISOR_FLAG], { detached: true, stdio: 'ignore', cwd: dirname(exe) });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    }),
  });

  if ((await updates.reconcile(token)) === 'busy') {
    dialog.showErrorBox(app.getName(), 'An update is being installed. Please open the app again in a minute.');
    return app.exit(0);
  }

  const host = new Host(log, probe);
  try {
    await host.start(); // opens and, after an update, upgrades the data
  } catch (e) {
    log('error', 'data.failed', { error: String(e) });
    host.stop();
    if (!token) dialog.showErrorBox(app.getName(), 'Your restaurant data could not be opened. Nothing was deleted. Restart the PC and try again. If it still fails, keep the update log and ask for help before reinstalling.');
    return app.exit(1); // after an update, this brings the previous version back
  }

  const page = join(__dirname, '..', 'renderer', 'index.html');
  const pageUrl = pathToFileURL(page).href;
  const window = new BrowserWindow({
    width: 1280, height: 800, minWidth: 1000, minHeight: 600, backgroundColor: '#e9eef0', show: false, title: app.getName(),
    webPreferences: { preload: join(__dirname, '..', 'preload', 'index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  window.once('ready-to-show', () => { if (!probe) window.show(); });
  app.on('second-instance', () => { if (window.isMinimized()) window.restore(); window.focus(); });

  // Only our own page may call into the main process.
  const trusted = (e: IpcMainInvokeEvent | IpcMainEvent) =>
    e.senderFrame !== null && e.senderFrame === window.webContents.mainFrame && e.senderFrame.url.split('#')[0] === pageUrl;
  const handle = (channel: string, action: (value: unknown) => unknown) =>
    ipcMain.handle(channel, (e, value: unknown) => {
      if (!trusted(e)) throw new Error('Blocked');
      return action(value);
    });

  let quitting = false;
  const applyAndQuit = async (mode: 'restart' | 'quit'): Promise<boolean> => {
    const ok = await updates.apply(mode);
    if (ok) { quitting = true; host.stop(); app.exit(0); }
    return ok;
  };

  const stopTimers = registerApp({ host, handle, window, log, quiet: probe });
  app.on('will-quit', () => { stopTimers(); host.stop(); });
  handle('updates:status', () => updates.status);
  handle('updates:check', () => updates.check(true));
  handle('updates:install', () => applyAndQuit('restart'));
  handle('updates:logs', async () => { await fs.mkdir(updatesRoot, { recursive: true }); await shell.openPath(updatesRoot); });
  updates.on('status', (s) => { if (!window.isDestroyed()) window.webContents.send('updates:status', s); });

  // The page reports in only after React has rendered and a round trip to this process has worked.
  ipcMain.once('app:ready', (e) => {
    if (!trusted(e)) return;
    void updates.markHealthy(token).then(() => {
      if (probe) return setTimeout(() => { host.stop(); app.exit(0); }, 1000);
      setTimeout(() => void updates.cleanUp().then(schedule), FIRST_CHECK_MS);
      return undefined;
    });
  });

  const schedule = async (): Promise<void> => {
    await updates.check();
    const wait = ['offline', 'error'].includes(updates.status.state) ? RETRY_INTERVAL_MS : CHECK_INTERVAL_MS;
    setTimeout(() => void schedule(), wait * (0.9 + Math.random() * 0.2)); // spread server load
  };

  // An update that is ready installs after the user closes the app, so work is never interrupted.
  app.on('window-all-closed', () => {
    if (quitting) return;
    if (!probe && updates.canApply) void applyAndQuit('quit').then((ok) => { if (!ok) app.quit(); });
    else app.quit();
  });

  window.webContents.on('render-process-gone', (_e, details) => {
    log('error', 'renderer.gone', { reason: details.reason });
    if (token) app.exit(1); // during update verification this triggers the rollback
  });

  log('info', 'app.started', { version: app.getVersion(), channel: config.channel, probe });
  await window.loadFile(page);
}
