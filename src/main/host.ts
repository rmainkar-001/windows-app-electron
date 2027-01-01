import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:https';
import { join } from 'node:path';
import { app, safeStorage } from 'electron';
import { type BranchSummary, branchFile, branchSummary, readBranch } from '../core/branches';
import { checkBackup } from '../core/db';
import { type DemoKind, fillDemo } from '../core/demo';
import { fillShopDemo } from '../core/demoShop';
import type { User } from '../core/method';
import { PROTOCOL, type Reply, Service } from '../core/service';
import { AppError } from '../core/validate';
import { createCode, DEFAULT_PORT, LanClient, localAddresses, readCode, showCode, startLanServer } from '../net/lan';
import { isoDay } from '../shared/format';
import type { DeviceSettings, Mode } from '../shared/types';
import type { Logger } from '../updater/logger';

interface Saved extends DeviceSettings { mode: Mode; share: boolean; address: string; code: string; branchId: string; branchFolder: string; counterCode: string; demoKind: DemoKind }
const DEFAULTS: Saved = { mode: 'unset', share: false, address: '', code: '', branchId: '', branchFolder: '', counterCode: '', demoKind: 'restaurant', receiptPrinter: '', kitchenPrinter: '', paper: 80, printBill: true, printKitchen: true, backupFolder: '' };
const KEEP_BACKUPS = 30;

/** What this PC is: the main PC with the data, a counter PC, or a look around with sample data. */
export class Host {
  readonly #file = join(app.getPath('userData'), 'device.json');
  readonly #dataFile = join(app.getPath('userData'), 'data', 'restaurant.db');
  readonly #backups = join(app.getPath('userData'), 'backups');
  saved: Saved;
  service: Service | null = null;
  #client: LanClient | null = null;
  #server: Server | null = null;
  #token: string | null = null;
  user: User | null = null;
  backupProblem: string | null = null;
  shareProblem: string | null = null;
  branchProblem: string | null = null;
  #branchRevision = 0;

  constructor(private readonly log: Logger, private readonly quiet: boolean) {
    let saved: Partial<Saved> = {};
    try { saved = JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<Saved>; } catch { /* first start */ }
    this.saved = { ...DEFAULTS, ...saved };
  }
  save(change: Partial<Saved>): void {
    this.saved = { ...this.saved, ...change };
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.saved, null, 2));
    renameSync(`${this.#file}.tmp`, this.#file);
  }
  /**
   * Saved as it is, next to the data file it gives access to, which Windows protects for this user.
   * Encrypting it with safeStorage was not safe against power cuts: its key reaches the disk later.
   * Older versions did that, so such codes are still read. null = missing or not readable.
   */
  #unlock(saved: string): string | null {
    try { return readCode(saved.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(saved.slice(4), 'base64')) : saved.replace(/^raw:/, '')); } catch { return null; }
  }

  async start(): Promise<void> {
    this.stop();
    if (this.saved.mode === 'main') {
      this.service = new Service(this.#dataFile, (event, data) => this.log('error', event, data));
      if (!this.quiet) { this.dailyBackup(); await this.#share(); }
    } else if (this.saved.mode === 'demo') this.#openDemo();
    else if (this.saved.mode === 'counter') {
      const code = this.#unlock(this.saved.counterCode);
      if (code) this.#client = new LanClient(this.saved.address, DEFAULT_PORT, code, 8000, (reason) => this.log('warn', 'counter.offline', { reason }));
    }
  }
  stop(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
    this.#client?.close();
    this.service?.close();
    this.#server = null; this.#client = null; this.service = null; this.#token = null; this.user = null;
  }
  async #share(): Promise<void> {
    this.shareProblem = null;
    if (!this.saved.share || !this.service) return;
    const service = this.service;
    const code = this.#unlock(this.saved.code);
    if (!code) { // never share without a real code
      this.save({ share: false, code: '' });
      this.shareProblem = 'The connection code was lost, so sharing was turned off. Turn it on again and enter the new code on the other counters.';
      return;
    }
    try {
      this.#server = await startLanServer({ port: DEFAULT_PORT, code, handle: (r) => service.handle(r) });
    } catch (e) {
      this.log('error', 'share.failed', { error: String(e) });
      this.shareProblem = 'Other PCs cannot connect, because another program uses the same network port. Restart this PC.';
    }
  }
  #openDemo(): void {
    const dir = join(app.getPath('userData'), this.saved.demoKind === 'shop' ? 'demo-shop' : 'demo');
    const file = join(dir, `sample-${isoDay(new Date())}.db`);
    const fresh = !existsSync(file);
    if (fresh) rmSync(dir, { recursive: true, force: true }); // so the sample always ends today
    this.service = new Service(file, (event, data) => this.log('error', event, data));
    if (this.service.needsSetup) { (this.saved.demoKind === 'shop' ? fillShopDemo : fillDemo)(this.service); this.service.createReports(); }
    const owner = this.service.db.get<User>("SELECT id, name, role FROM staff WHERE role = 'owner'")!;
    this.#token = this.service.startSession(owner.id);
    this.user = { ...owner };
  }

  async call(method: string, params: unknown): Promise<Reply> {
    const request = { token: this.#token, method, params, requestId: randomUUID(), protocol: PROTOCOL };
    const reply = this.service ? this.service.handle(request) : this.#client ? await this.#client.call(request)
      : this.saved.mode === 'counter' ? { ok: false as const, code: 'OFFLINE', message: 'The saved connection code cannot be read. Enter the address and code again.', revision: 0 }
      : { ok: false as const, code: 'SETUP', message: 'Set up this PC first.', revision: 0 };
    if (reply.ok && (method === 'auth.login' || method === 'setup.create')) {
      const { token, user } = reply.result as { token: string; user: User }; // the page never sees the token
      this.#token = token;
      this.user = user;
      return { ...reply, result: { user } };
    }
    if (method === 'auth.logout' || (!reply.ok && reply.code === 'LOGIN' && method !== 'auth.login')) { this.#token = null; this.user = null; }
    return reply;
  }
  requireOwner(): void {
    const current = this.service?.userOf(this.#token);
    if (this.saved.mode === 'main' && current?.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can do this.');
  }

  get hasData(): boolean { return existsSync(this.#dataFile); }
  /**
   * The three choices shown at every start. They work only while nobody is signed in to the real
   * restaurant. Each one keeps its own data and settings, so changing between them loses nothing.
   */
  async #use(mode: Mode): Promise<void> {
    this.#mustBeFree();
    if (this.saved.mode === mode && (this.service || this.#client)) return; // already running, other counters stay connected
    this.save({ mode });
    await this.start();
  }
  #mustBeFree(): void { if (this.saved.mode !== 'demo' && this.user) throw new AppError('CONFLICT', 'Sign out first.'); }
  startMain = (): Promise<void> => this.#use('main');
  async startDemo(kind: DemoKind): Promise<void> {
    this.#mustBeFree();
    if (kind !== this.saved.demoKind) { if (this.saved.mode === 'demo') this.stop(); this.save({ demoKind: kind }); }
    await this.#use('demo');
  }
  async startCounter(): Promise<void> {
    if (!this.saved.address || !this.saved.counterCode) throw new AppError('CONFLICT', 'Enter the address and code first.');
    await this.#use('counter');
  }
  async connect(address: string, typed: string): Promise<void> {
    this.#mustBeFree();
    const code = readCode(typed);
    if (!/^[A-Za-z0-9.-]{1,100}$/.test(address)) throw new AppError('INPUT', 'Enter the address shown on the main PC, for example 192.168.1.20.');
    if (!code) throw new AppError('INPUT', 'The connection code has 20 letters and numbers. Check it on the main PC.');
    const client = new LanClient(address, DEFAULT_PORT, code, 4000);
    const reply = await client.call({ token: null, method: 'auth.people', params: {}, requestId: randomUUID(), protocol: PROTOCOL });
    client.close();
    if (!reply.ok) throw new AppError('OFFLINE', reply.code === 'OFFLINE' ? 'No connection. Check the address and the code, that the app is open on the main PC, and that Windows Firewall there allows this app on private networks.' : reply.message);
    this.save({ mode: 'counter', address, counterCode: code });
    await this.start();
  }
  async setSharing(on: boolean): Promise<void> {
    this.requireOwner();
    if (this.saved.mode !== 'main') throw new AppError('CONFLICT', 'Only the main PC can be shared.');
    this.#server?.closeAllConnections();
    this.#server?.close();
    this.#server = null;
    this.save({ share: on, code: on ? createCode() : '' }); // a new code each time locks old PCs out
    await this.#share();
    if (this.shareProblem) throw new AppError('CONFLICT', this.shareProblem);
  }
  sharingDetails(): { addresses: string[]; code: string } {
    this.requireOwner();
    return { addresses: localAddresses(), code: showCode(this.#unlock(this.saved.code) ?? '') };
  }

  #ownSummary(): BranchSummary | null {
    const s = this.service;
    const owner = s?.db.get<User>("SELECT id, name, role FROM staff WHERE role = 'owner' AND active = 1 ORDER BY id");
    return s && owner ? branchSummary(s.context(owner), this.saved.branchId || 'this') : null;
  }
  /** Saves this branch's figures in the shared folder, when something changed. */
  publishBranch(force = false): void {
    const { branchFolder, mode } = this.saved;
    if (mode !== 'main' || !this.service || !branchFolder || (!force && this.#branchRevision === this.service.db.revision)) return;
    const { revision } = this.service.db;
    const summary = this.#ownSummary();
    if (!summary) return;
    const file = join(branchFolder, branchFile(summary.id));
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(summary));
      renameSync(`${file}.tmp`, file);
      this.#branchRevision = revision;
      this.branchProblem = null;
    } catch (e) {
      this.log('error', 'branch.failed', { error: String(e) });
      this.branchProblem = `This branch could not save its figures to ${branchFolder}. Check that the folder is available.`;
    }
  }
  branches(): BranchSummary[] {
    const user = this.service?.userOf(this.#token);
    if (!this.service) throw new AppError('CONFLICT', 'Open this screen on the main PC of the branch.');
    if (!user || user.role === 'cashier') throw new AppError('FORBIDDEN', 'Only a manager can do this.');
    const own = this.#ownSummary();
    if (!own) return [];
    if (this.saved.mode === 'demo') return sampleBranches(own);
    const folder = this.saved.branchFolder;
    if (!folder) return [own];
    let names: string[] = [];
    try { names = readdirSync(folder); } catch {
      this.branchProblem = `The shared folder ${folder} is not available, so other branches are missing.`;
      return [own];
    }
    const others = names.flatMap((name) => {
      if (name === branchFile(own.id)) return [];
      const b = readBranch(folder, name);
      return b ? [b] : [];
    });
    return [own, ...others.sort((a, b) => a.branch.localeCompare(b.branch))];
  }
  setBranchFolder(folder: string): void {
    this.requireOwner();
    if (this.saved.mode !== 'main') throw new AppError('CONFLICT', 'Choose the folder on the main PC of the branch.');
    if (!folder && this.saved.branchFolder) rmSync(join(this.saved.branchFolder, branchFile(this.saved.branchId)), { force: true });
    this.save({ branchFolder: folder, branchId: this.saved.branchId || randomUUID() });
    this.branchProblem = null;
    this.publishBranch(true);
    if (this.branchProblem) { const problem = this.branchProblem; this.save({ branchFolder: '' }); this.branchProblem = null; throw new AppError('CONFLICT', problem); }
  }

  get lastBackup(): string | null {
    const all = existsSync(this.#backups) ? readdirSync(this.#backups).filter((f) => /^\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort() : [];
    return all.at(-1)?.slice(0, 10) ?? null;
  }
  /** Once a day by itself: a copy on this PC and, if chosen, one in a second folder. */
  dailyBackup(force = false): string | null {
    if (this.saved.mode !== 'main' || !this.service || this.service.needsSetup) return null;
    const name = `${isoDay(new Date())}.db`;
    const file = join(this.#backups, name);
    if (!force && existsSync(file)) return null;
    try {
      this.service.db.backupTo(`${file}.tmp`);
      renameSync(`${file}.tmp`, file);
      for (const old of readdirSync(this.#backups).filter((f) => /^\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS)) rmSync(join(this.#backups, old));
      this.backupProblem = null;
    } catch (e) {
      this.log('error', 'backup.failed', { error: String(e) });
      this.backupProblem = 'The last backup failed. Check that the disk is not full.';
      return null;
    }
    if (this.saved.backupFolder) {
      try { copyFileSync(file, join(this.saved.backupFolder, `restaurant-backup-${name}`)); return this.saved.backupFolder; } catch (e) {
        this.log('error', 'backup.copy-failed', { error: String(e) });
        this.backupProblem = `The backup could not be copied to ${this.saved.backupFolder}. Check that the drive is connected.`;
      }
    }
    return this.#backups;
  }
  /** Replaces all data. The current file is kept next to it. */
  async restore(from: string): Promise<void> {
    this.requireOwner();
    if (this.saved.mode !== 'main') throw new AppError('CONFLICT', 'Restore on the main PC.');
    checkBackup(from);
    this.stop();
    const aside = this.#dataFile.replace(/\.db$/, `-before-restore-${Date.now()}.db`);
    if (existsSync(this.#dataFile)) renameSync(this.#dataFile, aside);
    for (const s of ['-wal', '-shm']) rmSync(this.#dataFile + s, { force: true });
    try {
      copyFileSync(from, this.#dataFile);
      await this.start();
    } catch (e) {
      this.stop();
      rmSync(this.#dataFile, { force: true });
      if (existsSync(aside)) copyFileSync(aside, this.#dataFile);
      await this.start();
      throw e;
    }
  }
}

/** Two invented branches next to the sample restaurant, so the comparison can be tried out. */
function sampleBranches(own: BranchSummary): BranchSummary[] {
  const like = (id: string, branch: string, size: number, cost: number): BranchSummary => ({
    ...own, id, branch, lowStock: Math.round(own.lowStock * size), days: own.days.map((d) => {
      const scale = (v: number) => Math.round(v * size);
      const foodCost = Math.round(d.foodCost * size * cost);
      const x = { ...d, sales: scale(d.sales), orders: scale(d.orders), foodCost, waste: scale(d.waste), commission: scale(d.commission), expenses: scale(d.expenses) };
      return { ...x, profit: x.sales - foodCost - x.waste - scale(d.stockDifference) - x.commission - x.expenses, stockDifference: scale(d.stockDifference) };
    }),
  });
  return [{ ...own, branch: own.branch || 'Main branch' }, like('sample-2', 'Station Road (sample)', 0.7, 1.25), like('sample-3', 'College Road (sample)', 1.2, 0.95)];
}
