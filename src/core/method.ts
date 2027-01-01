import type { Db } from './db';
import type { Settings } from './modules/settings';
import { type Module, MODULES } from '../shared/business';
import { AppError, type Parser } from './validate';

export type Role = 'cashier' | 'manager' | 'owner';
export interface User { id: number; name: string; role: Role }
export interface Ctx {
  db: Db;
  user: User;
  now: Date;
  /** Business day: a bill at 1 am still belongs to the evening before. */
  day: string;
  settings: Settings;
}
export interface Method<P, R> { role: Role; write: boolean; parse: Parser<P>; run: (c: Ctx, p: P) => R }

export const read = <P, R>(role: Role, parse: Parser<P>, run: (c: Ctx, p: P) => R): Method<P, R> => ({ role, write: false, parse, run });
/** Runs in one transaction: everything is saved, or nothing is. */
export const write = <P, R>(role: Role, parse: Parser<P>, run: (c: Ctx, p: P) => R): Method<P, R> => ({ role, write: true, parse, run });

const RANK: Record<Role, number> = { cashier: 1, manager: 2, owner: 3 };
export const allowed = (have: Role, need: Role): boolean => RANK[have] >= RANK[need];
/** Modules that the owner switched off are also closed here, not only hidden on the screen. */
export function needs(c: Ctx, module: Module): void {
  if (!c.settings.modules.includes(module)) throw new AppError('FORBIDDEN', `This is switched off. The owner can switch on "${MODULES[module].split(':')[0]}" in Settings.`);
}
export const audit = (c: Ctx, action: string, detail: string): void => {
  c.db.run('INSERT INTO audit (at, staff_id, action, detail) VALUES (?, ?, ?, ?)', c.now.getTime(), c.user.id, action, detail);
};
