import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { MIGRATIONS } from './schema';
import { AppError } from './validate';

export type Value = string | number | boolean | null | undefined;
const APPLICATION_ID = 0x52535450; // marks files that belong to this app
const bind = (values: Value[]): SQLInputValue[] =>
  values.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));

export class Db {
  /** Goes up with every change, so other screens and PCs know when to reload. */
  revision = 1;
  readonly raw: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();
  #depth = 0;

  constructor(readonly file: string) {
    this.raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 });
    // FULL: a finished bill survives a power cut.
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  }
  #prepare(sql: string): StatementSync {
    let s = this.#statements.get(sql);
    if (!s) { s = this.raw.prepare(sql); this.#statements.set(sql, s); }
    return s;
  }
  all<T>(sql: string, ...values: Value[]): T[] { return this.#prepare(sql).all(...bind(values)) as T[]; }
  get<T>(sql: string, ...values: Value[]): T | undefined { return this.#prepare(sql).get(...bind(values)) as T | undefined; }
  /** Returns the id of the inserted row. */
  run(sql: string, ...values: Value[]): number { return Number(this.#prepare(sql).run(...bind(values)).lastInsertRowid); }
  value(sql: string, ...values: Value[]): number {
    const row = this.get<Record<string, number | null>>(sql, ...values);
    return row ? Number(Object.values(row)[0] ?? 0) : 0;
  }
  tx<T>(action: () => T): T {
    if (this.#depth) return action();
    this.raw.exec('BEGIN IMMEDIATE');
    this.#depth++;
    try {
      const result = action();
      this.raw.exec('COMMIT');
      this.revision++;
      return result;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.#depth--;
    }
  }
  backupTo(file: string): void {
    mkdirSync(dirname(file), { recursive: true });
    rmSync(file, { force: true });
    this.raw.prepare('VACUUM INTO ?').run(file);
  }
  close(): void { this.#statements.clear(); this.raw.close(); }
}

const version = (db: Db) => db.value('PRAGMA user_version');
const removeSidecars = (file: string) => { for (const s of ['-wal', '-shm']) rmSync(file + s, { force: true }); };

/**
 * Opens and upgrades the data file. A copy is made before every upgrade. If an app update is rolled
 * back, the older app finds a file it cannot read; it then sets that file aside and uses the copy.
 */
export function openDatabase(file: string, migrations: string[] = MIGRATIONS): Db {
  mkdirSync(dirname(file), { recursive: true });
  const copyName = (v: number) => join(dirname(file), `before-upgrade-v${v}.db`);
  let db = new Db(file);
  let v = version(db);
  if (v > migrations.length) {
    db.close();
    const copies = readdirSync(dirname(file)).map((f) => Number(/^before-upgrade-v(\d+)\.db$/.exec(f)?.[1] ?? 0)).filter((n) => n > 0 && n <= migrations.length);
    if (!copies.length) throw new Error(`Data file version ${v} is newer than this app (${migrations.length})`);
    renameSync(file, join(dirname(file), `newer-v${v}-${Date.now()}.db`));
    removeSidecars(file);
    copyFileSync(copyName(Math.max(...copies)), file);
    db = new Db(file);
    v = version(db);
  }
  if (v < migrations.length) {
    if (v > 0) db.backupTo(copyName(v));
    db.tx(() => {
      for (const sql of migrations.slice(v)) db.raw.exec(sql);
      db.raw.exec(`PRAGMA user_version = ${migrations.length}; PRAGMA application_id = ${APPLICATION_ID};`);
    });
  }
  return db;
}

/** Confirms that a chosen backup is one of ours and is not damaged. */
export function checkBackup(file: string): void {
  const wrong = new AppError('INPUT', 'This file is not a usable backup of this app.');
  if (!existsSync(file)) throw wrong;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const read = (p: string) => Object.values(db!.prepare(`PRAGMA ${p}`).get() as object)[0];
    if (read('application_id') !== APPLICATION_ID || read('quick_check') !== 'ok' || Number(read('user_version')) > MIGRATIONS.length) throw wrong;
  } catch {
    throw wrong;
  } finally {
    db?.close();
  }
}
