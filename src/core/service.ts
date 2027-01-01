import { randomBytes } from 'node:crypto';
import { BUSINESS_TYPES, type BusinessType, isShopOnly, shopWords } from '../shared/business';
import { isoDay } from '../shared/format';
import { type Db, openDatabase } from './db';
import { allowed, type Ctx, type Method, type Role, type User } from './method';
import { menu } from './modules/menu';
import { orders } from './modules/orders';
import { credit } from './modules/credit';
import { customers } from './modules/customers';
import { cash } from './modules/cash';
import { returns } from './modules/returns';
import { products } from './modules/products';
import { purchasing } from './modules/purchasing';
import { createDueReports, reports } from './modules/reports';
import { checkGst, loadSettings, saveSettings, type Settings, settings } from './modules/settings';
import { expenses, pin as pinInput, staff, type StaffRow } from './modules/staff';
import { stock } from './modules/stock';
import { checkPin, hashPin } from './pin';
import { AppError, id, list, none, obj, oneOf, opt, str } from './validate';

export const methods = { ...settings, ...menu, ...stock, ...orders, ...products, ...returns, ...cash, ...customers, ...credit, ...purchasing, ...staff, ...expenses, ...reports };
export type Methods = typeof methods;
export type MethodName = keyof Methods;
export type ParamsOf<K extends MethodName> = Methods[K] extends Method<infer P, infer _R> ? P : never;
export type ResultOf<K extends MethodName> = Methods[K] extends Method<infer _P, infer R> ? R : never;

/** Raise this when an older app version could no longer work with this one over the shop network. */
export const PROTOCOL = 4; // 2: business types and shop products, 3: returns and cash drawers, 4: customers and udhaar
export interface Request { token: string | null; method: string; params: unknown; requestId: string; protocol: number }
export type Reply = { ok: true; result: unknown; revision: number } | { ok: false; code: string; message: string; revision: number };

/** Results with sentences written by the app. */
const SPOKEN = new Set(['analysis.sales', 'analysis.menu', 'analysis.waste', 'chat.ask', 'purchases.suggest', 'reports.day']);
const SESSION_MS = 16 * 3_600_000;
const setupInput = obj({
  restaurantName: str(80, 1), gstScheme: oneOf('regular', 'composition', 'unregistered'), gstin: str(15), ownerName: str(60, 1), pin: pinInput, tables: list(str(20, 1), 100),
  businessType: opt(oneOf(...(Object.keys(BUSINESS_TYPES) as BusinessType[]))),
});

/** The one place that reads and changes restaurant data. The main PC runs it; other PCs call it over the network. */
export class Service {
  readonly db: Db;
  #settings: { revision: number; value: Settings } | null = null;
  readonly #sessions = new Map<string, { userId: number; until: number }>();
  readonly #failures = new Map<number, { count: number; until: number }>();
  readonly #answered = new Map<string, { at: number; reply: Reply }>();

  constructor(file: string, private readonly log: (event: string, data: Record<string, unknown>) => void = () => undefined, private readonly clock: () => Date = () => new Date()) {
    this.db = openDatabase(file);
  }
  get settings(): Settings {
    if (this.#settings?.revision !== this.db.revision) this.#settings = { revision: this.db.revision, value: loadSettings(this.db) };
    return this.#settings!.value;
  }
  context(user: User, now = this.clock()): Ctx {
    return { db: this.db, user, now, settings: this.settings, day: isoDay(new Date(now.getTime() - this.settings.dayStartHour * 3_600_000)) };
  }
  /** In a shop the texts speak of products, not dishes. Names such as "Dish Wash Bar" stay as they are. */
  speak(text: string): string {
    if (!isShopOnly(this.settings.modules)) return text;
    const names = this.db.all<{ name: string }>("SELECT name FROM ingredients WHERE name LIKE '%dish%' OR name LIKE '%kitchen%' OR name LIKE '%menu%' OR name LIKE '%guest%' OR name LIKE '%restaurant%' OR name LIKE '%ingredient%' OR name LIKE '%recipe%' OR name LIKE '%portion%'")
      .map((n) => n.name).filter((n) => text.includes(n)).sort((a, b) => b.length - a.length);
    if (!names.length) return shopWords(text);
    const split = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
    return text.split(split).map((part) => (names.includes(part) ? part : shopWords(part))).join('');
  }
  #spoken(value: unknown, key = ''): unknown {
    if (typeof value === 'string') return ['title', 'detail', 'text', 'advice', 'reason', 'head'].includes(key) ? this.speak(value) : value;
    if (Array.isArray(value)) return value.map((v) => this.#spoken(v, key));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.#spoken(v, k)])) : value;
  }
  get needsSetup(): boolean { return !this.db.get('SELECT 1 FROM staff'); }

  userOf(token: string | null): User | null {
    const s = token ? this.#sessions.get(token) : undefined;
    if (!s || s.until < this.clock().getTime()) return null;
    return this.db.get<User>("SELECT id, name, role FROM staff WHERE id = ? AND active = 1 AND role <> 'staff'", s.userId) ?? null;
  }
  startSession(userId: number): string {
    const now = this.clock().getTime();
    for (const [k, s] of this.#sessions) if (s.until < now) this.#sessions.delete(k);
    const token = randomBytes(24).toString('base64url');
    this.#sessions.set(token, { userId, until: now + SESSION_MS });
    return token;
  }
  call<K extends MethodName>(ctx: Ctx, name: K, params: ParamsOf<K>): ResultOf<K> {
    const m = methods[name] as unknown as Method<unknown, unknown>;
    const p = m.parse(params, 'request');
    return (m.write ? this.db.tx(() => m.run(ctx, p)) : m.run(ctx, p)) as ResultOf<K>;
  }

  /** Every request, local or from another PC, ends here. A repeated request id returns the first answer. */
  handle(r: Request): Reply {
    const now = this.clock().getTime();
    for (const [k, a] of this.#answered) { if (now - a.at < 10 * 60_000) break; this.#answered.delete(k); }
    const key = `${r.token}:${r.requestId}`;
    const before = this.#answered.get(key);
    if (before) return before.reply;
    let reply: Reply;
    let isWrite = false;
    try {
      if (r.protocol !== PROTOCOL) throw new AppError('CONFLICT', 'This PC and the main PC have different app versions. Update both.');
      const m = Object.hasOwn(methods, r.method) ? methods[r.method as MethodName] as unknown as Method<unknown, unknown> : null;
      isWrite = m?.write ?? r.method === 'setup.create';
      reply = { ok: true, result: m ? SPOKEN.has(r.method) && isShopOnly(this.settings.modules) ? this.#spoken(this.#run(r, m)) : this.#run(r, m) : this.#open(r), revision: this.db.revision };
    } catch (e) {
      if (e instanceof AppError) reply = { ok: false, code: e.code, message: this.speak(e.message), revision: this.db.revision };
      else {
        this.log('request.failed', { method: r.method, error: String(e instanceof Error ? e.stack : e) });
        reply = { ok: false, code: 'ERROR', message: 'Something went wrong, and nothing was changed. Try again. If it keeps happening, restart the app.', revision: this.db.revision };
      }
    }
    if (isWrite && reply.ok) this.#answered.set(key, { at: now, reply });
    return reply;
  }
  #run(r: Request, m: Method<unknown, unknown>): unknown {
    const user = this.userOf(r.token);
    if (!user) throw new AppError('LOGIN', 'Sign in again.');
    if (!allowed(user.role, m.role)) throw new AppError('FORBIDDEN', `Only ${m.role === 'owner' ? 'the owner' : 'a manager'} can do this.`);
    return this.call(this.context(user), r.method as MethodName, r.params as never);
  }
  /** The few things that work before signing in. */
  #open(r: Request): unknown {
    switch (r.method) {
      case 'sync': return { signedIn: this.userOf(r.token) !== null };
      case 'auth.people': none(r.params, ''); return {
        needsSetup: this.needsSetup, restaurant: this.settings.restaurantName,
        people: this.db.all<{ id: number; name: string; role: Role }>("SELECT id, name, role FROM staff WHERE active = 1 AND role <> 'staff' AND pin_hash IS NOT NULL ORDER BY name"),
      };
      case 'auth.login': return this.#login(obj({ staffId: id, pin: pinInput })(r.params, 'request'));
      case 'auth.logout': if (r.token) this.#sessions.delete(r.token); return null;
      case 'setup.create': return this.#setup(setupInput(r.params, 'request'));
      default: throw new AppError('NOT_FOUND', 'This action does not exist in this version of the app.');
    }
  }
  #login(p: { staffId: number; pin: string }): { token: string; user: User } {
    const now = this.clock().getTime();
    const f = this.#failures.get(p.staffId);
    if (f && f.count >= 5 && f.until > now) throw new AppError('LOGIN', 'Too many wrong PINs. Wait one minute and try again.');
    const s = this.db.get<StaffRow>("SELECT * FROM staff WHERE id = ? AND active = 1 AND role <> 'staff'", p.staffId);
    if (!s?.pin_hash || !checkPin(p.pin, s.pin_hash)) {
      this.#failures.set(p.staffId, { count: f && f.until > now ? f.count + 1 : 1, until: now + 60_000 });
      throw new AppError('LOGIN', 'That PIN is not right.');
    }
    this.#failures.delete(p.staffId);
    return { token: this.startSession(s.id), user: { id: s.id, name: s.name, role: s.role as Role } };
  }
  #setup(p: ReturnType<typeof setupInput>): { token: string; user: User } {
    if (!this.needsSetup) throw new AppError('CONFLICT', 'This business is already set up.');
    p.gstin = p.gstin.toUpperCase();
    checkGst(p);
    if (new Set(p.tables.map((t) => t.toLowerCase())).size !== p.tables.length) throw new AppError('INPUT', 'Two tables have the same name.');
    const type = p.businessType ?? 'restaurant';
    const modules = [...BUSINESS_TYPES[type].modules];
    const userId = this.db.tx(() => {
      // Printed shop prices (MRP) include GST, menu prices usually do not.
      saveSettings(this.db, { businessType: type, modules, pricesIncludeTax: !modules.includes('restaurant'), ...(!modules.includes('restaurant') && { foodCostTarget: 80 }), restaurantName: p.restaurantName, gstScheme: p.gstScheme, gstin: p.gstScheme === 'unregistered' ? '' : p.gstin });
      if (modules.includes('restaurant')) p.tables.forEach((t, i) => this.db.run('INSERT INTO tables (name, sort) VALUES (?, ?)', t, i));
      return this.db.run("INSERT INTO staff (name, job, role, pin_hash, created_at) VALUES (?, 'Owner', 'owner', ?, ?)", p.ownerName, hashPin(p.pin), this.clock().getTime());
    });
    return { token: this.startSession(userId), user: { id: userId, name: p.ownerName, role: 'owner' } };
  }
  /** Background work on the main PC. Returns the days that got a new report. */
  createReports(): string[] {
    const owner = this.db.get<User>("SELECT id, name, role FROM staff WHERE role = 'owner' AND active = 1 ORDER BY id");
    if (!owner) return [];
    const { revision } = this.db;
    const made = this.db.tx(() => createDueReports(this.context(owner)));
    if (!made.length) this.db.revision = revision; // nothing changed, so other screens need not reload
    return made;
  }
  close(): void { this.db.close(); }
}
