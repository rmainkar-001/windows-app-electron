import { EXAMPLES } from '../../src/shared/format';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { findPeriod } from '../../src/core/analytics/chat';
import { daysOfStock, forecastSeries } from '../../src/core/analytics/forecast';
import { fillDemo } from '../../src/core/demo';
import type { Ctx } from '../../src/core/method';
import { type MethodName, type ParamsOf, type ResultOf, Service } from '../../src/core/service';

const NOW = new Date(2026, 11, 31, 16, 0);
let s: Service;
let c: Ctx;
const api = <K extends MethodName>(m: K, p: ParamsOf<K>): ResultOf<K> => s.call(c, m, p);
beforeAll(() => {
  s = new Service(join(mkdtempSync(join(tmpdir(), 'pos-')), 'demo.db'), undefined, () => NOW);
  fillDemo(s, NOW);
  c = s.context({ id: 1, name: 'Owner', role: 'owner' });
});

describe('forecast', () => {
  it('learns a weekday pattern and reports an honest error', () => {
    const week = [30, 10, 12, 14, 16, 22, 28];
    const f = forecastSeries(Array.from({ length: 56 }, (_, i) => week[i % 7]!), 7);
    f.values.forEach((v, i) => expect(v).toBeCloseTo(week[i]!, 0));
    expect(f.error).toBeLessThan(1);
    const flat = forecastSeries(Array.from({ length: 56 }, (_, i) => (i % 2 ? 5 : 15)), 3);
    expect(flat.error).toBeGreaterThan(2);
  });
  it('ignores days when the restaurant was closed, and admits a short history', () => {
    const h = Array.from({ length: 42 }, (_, i) => (i === 38 || i === 35 ? null : 20));
    expect(forecastSeries(h, 7).values.every((v) => Math.abs(v - 20) < 0.01)).toBe(true);
    expect(forecastSeries([5, 6], 2).error).toBeNull();
    expect(forecastSeries([], 2).values).toEqual([0, 0]);
  });
  it('works out how long stock lasts', () => {
    expect(daysOfStock(25, [10, 10, 10])).toBeCloseTo(2.5);
    expect(daysOfStock(25, undefined)).toBe(Infinity);
    expect(daysOfStock(-5, [10])).toBe(0);
  });
});

describe('analysis on 90 days of sample data', () => {
  it('has books that agree with each other', () => {
    const r = api('analysis.sales', { from: '2026-12-01', to: '2026-12-30' }).now;
    const sum = (xs: { sales: number }[]) => xs.reduce((a, x) => a + x.sales, 0);
    for (const part of [r.byChannel, r.byCategory, r.byItem, r.byDay, r.byHour]) expect(sum(part)).toBe(r.netSales);
    expect(r.byMethod.reduce((a, m) => a + m.amount, 0)).toBe(r.collected);
    expect(r.byItem.reduce((a, i) => a + i.cost, 0)).toBe(r.foodCost);
    expect(r.profit).toBe(r.netSales - r.foodCost - r.waste - r.stockDifference - r.commission - r.expenses);
    expect(s.db.value('SELECT COUNT(*) FROM ingredients g WHERE ABS(stock - (SELECT SUM(qty) FROM stock_moves WHERE ingredient_id = g.id)) > 0.05')).toBe(0);
    const g = api('reports.gst', { from: '2026-12-01', to: '2026-12-30' });
    expect(g.rates.reduce((a, x) => a + x.cgst + x.sgst, 0)).toBe(r.gst);
  });
  it('forecasts better than one fifth off', () => {
    const f = api('analysis.forecast', { days: 7 });
    const average = f.history.reduce((a, d) => a + d.sales, 0) / f.history.length;
    expect(f.error! / average).toBeLessThan(0.2);
    expect(f.days[3]!.sales).toBeGreaterThan(f.days[4]!.sales * 1.3); // Sunday against Monday
  });
  it('suggests purchases, finds the excess cream and grades the menu', () => {
    const buy = api('purchases.suggest', {});
    expect(buy.length).toBeGreaterThan(3);
    for (const b of buy) expect(b.packs * (b.packQty ?? 0) + Math.max(b.stock, 0) + b.onOrder).toBeGreaterThanOrEqual(Math.min(b.need, b.packs * (b.packQty ?? 0)));
    expect(api('analysis.waste', {}).risks.find((r) => r.name === 'Cream')).toMatchObject({ kind: 'expiring', daysLeft: 3 });
    expect(new Set(api('analysis.menu', { days: 30 }).rows.map((r) => r.group)).size).toBeGreaterThanOrEqual(4);
  });
  it('writes a report for every finished day, once', () => {
    expect(s.createReports()).toHaveLength(31);
    expect(s.createReports()).toHaveLength(0);
    expect(api('reports.day', { day: '2026-12-30' }).summary.orders).toBeGreaterThan(20);
  });
});

describe('questions', () => {
  it('understands every example it offers', () => {
    for (const text of EXAMPLES) expect(api('chat.ask', { text }), text).toMatchObject({ understood: true });
    expect(api('chat.ask', { text: 'who won the cricket match' }).text).not.toContain('Sales');
    expect(api('chat.ask', { text: 'xyz' }).understood).toBe(false);
  });
  it('finds the right numbers', () => {
    const y = api('analysis.sales', { from: '2026-12-30', to: '2026-12-30' }).now;
    expect(api('chat.ask', { text: 'How much did we sell yesterday?' }).text).toContain(Math.round(y.netSales / 100).toLocaleString('en-IN'));
    expect(api('chat.ask', { text: 'काल विक्री किती झाली?' }).text).toContain(Math.round(y.netSales / 100).toLocaleString('en-IN'));
    const naan = y.byItem.find((i) => i.name === 'Butter Naan')!;
    expect(api('chat.ask', { text: 'how many butter naans did we sell yesterday' }).text).toContain(`${naan.qty} portions`);
    expect(api('chat.ask', { text: 'how much paneer is left' }).text).toMatch(/^Paneer: /);
    expect(api('chat.ask', { text: 'cheapest supplier for paneer' }).text).toContain('cheapest');
  });
  it('takes the number of days from the question, with or without "last"', () => {
    const full = api('chat.ask', { text: 'Sales in the last 30 days' });
    expect(full.table!.rows).toHaveLength(30);
    for (const text of ['show 30 day data', '30 days sales', 'sales 30 days', 'last 30 days', '30 day', '30 din ki bikri', '३० दिवस', 'ask 30 days sales']) {
      expect(api('chat.ask', { text }), text).toEqual(full);
    }
    expect(api('chat.ask', { text: '90 days sales' }).table!.rows).toHaveLength(13);
    expect(api('chat.ask', { text: 'profit 30 days' }).text).toContain('in the last 30 days');
    expect(api('chat.ask', { text: 'sales next 7 days' }).text).toContain('in the next 7 days');
    expect(api('chat.ask', { text: 'who won the match 3 days ago' }).text).not.toContain('Sales');
    expect(api('chat.ask', { text: 'cricket match yesterday' }).understood).toBe(false);
  });
  it('reads periods', () => {
    const p = (t: string) => { const r = findPeriod(` ${t} `, '2026-12-31', 'today'); return [r.from, r.to]; };
    expect(p('last week')).toEqual(['2026-12-21', '2026-12-27']);
    expect(p('last month')).toEqual(['2026-11-01', '2026-11-30']);
    expect(p('last 7 days')).toEqual(['2026-12-25', '2026-12-31']);
    expect(p('on 25 december')).toEqual(['2026-12-25', '2026-12-25']);
    expect(p('in october')).toEqual(['2026-10-01', '2026-10-31']);
    expect(p('on sunday')).toEqual(['2026-12-27', '2026-12-27']);
  });
});
