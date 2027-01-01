import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, type BrowserWindow, dialog } from 'electron';
import type { DailyReport } from '../core/modules/reports';
import type { OrderView } from '../core/modules/orders';
import type { Settings } from '../core/modules/settings';
import type { ResultOf } from '../core/service';
import { AppError, bool, day, id, obj, str } from '../core/validate';
import type { DeviceInfo } from '../shared/types';
import type { Logger } from '../updater/logger';
import { isShopOnly, shopWords } from '../shared/business';
import type { ReturnView } from '../core/modules/returns';
import type { Receipt } from '../core/modules/credit';
import { billHtml, receiptHtml, returnHtml, statementHtml, dailyHtml, kitchenHtml } from './documents';
import type { Host } from './host';
import { printPage, printSlip, toPdf } from './printing';

interface Deps { host: Host; handle: (channel: string, action: (value: unknown) => unknown) => void; window: BrowserWindow; log: Logger; quiet: boolean }

export function registerApp({ host, handle, window, log, quiet }: Deps): () => void {
  /** Turns problems into messages the page can show. */
  const act = (channel: string, action: (value: unknown) => unknown, failed: string) => handle(channel, async (value) => {
    try {
      return { ok: true, result: (await action(value)) ?? null };
    } catch (e) {
      if (e instanceof AppError) return { ok: false, code: e.code, message: e.message };
      log('error', `${channel}.failed`, { error: String(e) });
      return { ok: false, code: 'ERROR', message: failed };
    }
  });
  const get = async <T>(method: string, params: unknown): Promise<T> => {
    const r = await host.call(method, params);
    if (!r.ok) throw new AppError(r.code as 'INPUT', r.message);
    return r.result as T;
  };

  handle('api:call', (v) => { const p = v as { method?: unknown; params?: unknown } | null; return host.call(String(p?.method), p?.params); });
  handle('api:sync', () => host.call('sync', {}));
  handle('api:people', () => host.call('auth.people', {}));
  handle('api:login', (v) => host.call('auth.login', v));
  handle('api:logout', () => host.call('auth.logout', {}));

  handle('device:get', async (): Promise<DeviceInfo> => {
    const { code: _secret, counterCode: _secret2, branchId: _id, ...saved } = host.saved;
    const printers = await window.webContents.getPrintersAsync().catch(() => []);
    return { ...saved, hasData: host.hasData, appName: app.getName(), user: host.user, lastBackup: host.lastBackup, backupProblem: host.backupProblem, branchProblem: host.branchProblem, shareProblem: host.shareProblem, printers: printers.map((p) => ({ name: p.name, label: p.displayName || p.name })) };
  });
  act('device:main', () => host.startMain(), 'The data file could not be created. Check that the disk is not full.');
  handle('device:setup', (v) => host.call('setup.create', v));
  act('device:demo', (v) => host.startDemo(v === 'shop' ? 'shop' : 'restaurant'), 'The sample data could not be created. Check that the disk is not full.');
  act('device:connect', (v) => { const p = obj({ address: str(100, 1), code: str(60, 1) })(v, 'request'); return host.connect(p.address, p.code); }, 'The connection could not be made.');
  act('device:counter', () => host.startCounter(), 'The connection could not be made.');
  act('device:save', (v) => {
    const p = obj({ receiptPrinter: str(200), kitchenPrinter: str(200), paper: (x) => (x === 58 ? 58 as const : 80 as const), printBill: bool, printKitchen: bool, backupFolder: str(500) })(v, 'request');
    // A folder is only accepted from the Windows folder window, never from the page.
    host.save({ ...p, backupFolder: p.backupFolder === '' ? '' : host.saved.backupFolder });
  }, 'The settings could not be saved.');
  act('device:share', (v) => host.setSharing(bool(v, 'share')), 'Sharing could not be changed.');
  act('device:sharing', () => host.sharingDetails(), 'The connection details are not available.');

  const noPrinter = 'Printing did not work. Check that the printer is on and has paper, then choose it under Settings.';
  act('print:bill', async (v) => {
    const order = await get<OrderView>('orders.get', { orderId: id(v, 'order') });
    await printSlip(billHtml(order, await get<Settings>('settings.get', {}), host.saved.paper), host.saved.paper, host.saved.receiptPrinter);
  }, noPrinter);
  act('print:return', async (v) => {
    const r = await get<ReturnView>('returns.get', { returnId: id(v, 'return') });
    await printSlip(returnHtml(r, await get<Settings>('settings.get', {}), host.saved.paper), host.saved.paper, host.saved.receiptPrinter);
  }, noPrinter);
  act('print:receipt', async (v) => {
    const r = await get<Receipt>('credit.receipt', { receiptId: id(v, 'receipt') });
    await printSlip(receiptHtml(r, await get<Settings>('settings.get', {}), host.saved.paper), host.saved.paper, host.saved.receiptPrinter);
  }, noPrinter);
  act('print:kitchen', async (v) => {
    const t = v as ResultOf<'orders.sendToKitchen'>;
    await printSlip(kitchenHtml(t, host.saved.paper), host.saved.paper, host.saved.kitchenPrinter || host.saved.receiptPrinter);
  }, noPrinter);
  const save = async (name: string, data: string | Buffer, kind: { name: string; extensions: string[] }): Promise<string | null> => {
    const r = await dialog.showSaveDialog(window, { defaultPath: join(app.getPath('documents'), name.replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '-')), filters: [kind] });
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, data);
    return r.filePath;
  };
  const label = async () => (isShopOnly((await get<Settings>('settings.get', {})).modules) ? shopWords : (x: string) => x);
  act('report:save', async (v) => save(`Daily report ${day(v, 'day')}.pdf`, await toPdf(dailyHtml(await get<DailyReport>('reports.day', { day: v }), await label(), (x) => x)), { name: 'PDF', extensions: ['pdf'] }), 'The report could not be saved.');
  const statement = async (v: unknown) => { const l = await get<ResultOf<'credit.ledger'>>('credit.ledger', v); return { l, html: statementHtml(l, await get<Settings>('settings.get', {})) }; };
  act('statement:save', async (v) => { const { l, html } = await statement(v); return save(`Statement ${l.customer.name} ${l.to}.pdf`, await toPdf(html), { name: 'PDF', extensions: ['pdf'] }); }, 'The statement could not be saved.');
  act('statement:print', async (v) => printPage((await statement(v)).html), 'Printing did not work. Check the printer, or save the statement as PDF.');
  act('file:save', (v) => { const p = obj({ name: str(120, 1), text: str(20_000_000) })(v, 'request'); return save(p.name, `\ufeff${p.text}\n`, { name: 'Excel (CSV)', extensions: ['csv'] }); }, 'The file could not be saved. If it is open in Excel, close it and try again.');

  act('backup:folder', async () => {
    host.requireOwner();
    const r = await dialog.showOpenDialog(window, { title: 'Folder for backup copies', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    host.save({ backupFolder: r.filePaths[0] });
    host.dailyBackup(true);
    if (host.backupProblem) throw new AppError('CONFLICT', host.backupProblem);
    return r.filePaths[0];
  }, 'The folder could not be used.');
  act('backup:now', () => {
    host.requireOwner();
    const where = host.dailyBackup(true);
    if (!where || host.backupProblem) throw new AppError('CONFLICT', host.backupProblem ?? 'There is nothing to back up yet.');
    return where;
  }, 'The backup failed.');
  act('backup:restore', async () => {
    host.requireOwner();
    const r = await dialog.showOpenDialog(window, { title: 'Choose a backup', properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['db'] }] });
    if (r.canceled || !r.filePaths[0]) return false;
    const sure = await dialog.showMessageBox(window, { type: 'warning', message: 'Replace all current data with this backup?', detail: 'Bills, stock and settings entered after the backup will no longer be shown. A copy of the current data is kept on this PC.', buttons: ['Replace data', 'Cancel'], defaultId: 1, cancelId: 1 });
    if (sure.response !== 0) return false;
    await host.restore(r.filePaths[0]);
    return true;
  }, 'The backup could not be restored. Your current data was kept.');

  act('branches:list', () => host.branches(), 'The branches could not be loaded.');
  act('branches:folder', async () => {
    host.requireOwner();
    const r = await dialog.showOpenDialog(window, { title: 'Shared folder for all branches', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    host.setBranchFolder(r.filePaths[0]);
    return r.filePaths[0];
  }, 'The folder could not be used.');
  act('branches:leave', () => host.setBranchFolder(''), 'The shared folder could not be disconnected.');

  // Daily work on the main PC. Also catches up on days when the PC was off.
  const work = async () => {
    if (host.saved.mode !== 'main' || !host.service) return;
    host.dailyBackup();
    host.publishBranch();
    for (const d of host.service.createReports()) {
      const row = host.service.db.get<{ data: string }>('SELECT data FROM daily_reports WHERE day = ?', d);
      if (!row) continue;
      const file = join(app.getPath('documents'), `${app.getName()} reports`, d.slice(0, 7), `${d}.pdf`);
      const { service } = host;
      const pdf = await toPdf(dailyHtml(JSON.parse(row.data) as DailyReport, isShopOnly(service.settings.modules) ? shopWords : undefined, (x) => service.speak(x)));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, pdf);
      log('info', 'report.saved', { day: d });
    }
  };
  if (quiet) return () => undefined;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    work().catch((e) => log('error', 'daily-work.failed', { error: String(e) })).finally(() => { busy = false; });
  }, 60_000);
  return () => clearInterval(timer);
}
