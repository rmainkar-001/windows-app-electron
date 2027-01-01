import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { branchFile, branchSummary, readBranch } from '../../src/core/branches';
import { summarise } from '../../src/core/analytics/summary';
import { fillDemo } from '../../src/core/demo';
import { Service } from '../../src/core/service';
import { addDays } from '../../src/shared/format';

it('gives the same figures as the reports, and skips damaged or foreign files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'branch-'));
  const s = new Service(join(dir, 'a.db'));
  fillDemo(s);
  const c = s.context(s.db.get<{ id: number; name: string; role: 'owner' }>("SELECT id, name, role FROM staff WHERE role = 'owner'")!);
  const id = '123e4567-e89b-42d3-a456-426614174000';
  const b = branchSummary(c, id);
  const from = addDays(c.day, -29);
  const sum = (k: 'sales' | 'orders' | 'profit' | 'waste') => b.days.filter((d) => d.day >= from).reduce((a, d) => a + d[k], 0);
  const r = summarise(c, from, c.day);
  expect([sum('sales'), sum('orders')]).toEqual([r.netSales, r.orders]);
  expect(Math.abs(sum('profit') - r.profit)).toBeLessThan(100); // each day is rounded to a paisa

  const text = JSON.stringify(b);
  for (const private_ of ['customer', 'phone', 'pin']) expect(text).not.toContain(private_);
  writeFileSync(join(dir, branchFile(id)), text);
  expect(readBranch(dir, branchFile(id))).toEqual(b);
  const other = branchFile(id.replace('123', '999'));
  writeFileSync(join(dir, other), text); // a copy under another name
  expect(readBranch(dir, other)).toBeNull();
  writeFileSync(join(dir, branchFile(id)), text.slice(0, -5)); // half synchronised
  expect(readBranch(dir, branchFile(id))).toBeNull();
  expect(readBranch(dir, 'notes.json')).toBeNull();
  s.close();
});
