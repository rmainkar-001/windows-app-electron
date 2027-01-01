import { useEffect, useState } from 'react';
import { count, money, percent, rupees } from '../../shared/format';
import type { BranchSummary } from '../../shared/types';
import { ApiError, ask, attempt, refreshDevice, useStore, useUser } from '../api';
import { Button, Confirm, Empty, Figure, Loading, Page, Panel, RangePicker, rangeOf, Ranking, Table, Tag } from '../ui';

export function Branches() {
  const device = useStore((s) => s.device)!;
  const revision = useStore((s) => s.revision);
  const owner = useUser().role === 'owner';
  const [range, setRange] = useState(rangeOf('days30'));
  const [list, setList] = useState<BranchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let current = true;
    ask(window.api.branches()).then((b) => { if (current) { setList(b); setError(null); void refreshDevice(); } }, (e: unknown) => { if (current) setError(e instanceof ApiError ? e.message : 'The branches could not be loaded.'); });
    return () => { current = false; };
  }, [revision, tick, device.branchFolder]);
  const choose = () => attempt(async () => { if (await ask(window.api.chooseBranchFolder())) await refreshDevice(); });
  if (!list) return <Page title="Branches"><Loading error={error} /></Page>;
  const rows = list.map((b, i) => {
    const t = { sales: 0, orders: 0, foodCost: 0, waste: 0, profit: 0 };
    for (const d of b.days) if (d.day >= range.from && d.day <= range.to) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += d[k];
    return { ...t, id: b.id, name: b.branch || b.restaurant, here: i === 0, low: b.lowStock, updatedAt: b.updatedAt, hours: (Date.now() - b.updatedAt) / 3_600_000 };
  });
  const sum = (k: 'sales' | 'orders' | 'profit' | 'waste') => rows.reduce((s, r) => s + r[k], 0);
  const connected = device.mode === 'demo' || device.branchFolder !== '';
  return (
    <Page title="Branches" actions={<RangePicker value={range} onChange={setRange} />}>
      {device.branchProblem && <p className="error" role="alert">{device.branchProblem}</p>}
      {connected && <><div className="figures"><Figure label="Sales of all branches" value={rupees(sum('sales'))} note="without GST" /><Figure label="Profit" value={rupees(sum('profit'))} bad={sum('profit') < 0} /><Figure label="Bills" value={count(sum('orders'))} /><Figure label="Wastage" value={rupees(sum('waste'))} /></div>
        <Table rows={rows} id={(r) => r.id} columns={[{ head: 'Branch', cell: (r) => <><strong>{r.name}</strong> {r.here && <Tag>This PC</Tag>}</>, sort: (r) => r.name }, { head: 'Sales', right: true, cell: (r) => rupees(r.sales), sort: (r) => r.sales }, { head: 'Bills', right: true, cell: (r) => count(r.orders), sort: (r) => r.orders }, { head: 'Average bill', right: true, cell: (r) => (r.orders ? money(r.sales / r.orders) : ''), sort: (r) => r.sales / Math.max(r.orders, 1) }, { head: 'Food cost', right: true, cell: (r) => (r.sales ? percent(r.foodCost / r.sales) : ''), sort: (r) => r.foodCost / Math.max(r.sales, 1) }, { head: 'Wastage', right: true, cell: (r) => rupees(r.waste), sort: (r) => r.waste }, { head: 'Profit', right: true, cell: (r) => rupees(r.profit), sort: (r) => r.profit }, { head: 'Low stock', right: true, cell: (r) => r.low, sort: (r) => r.low }, { head: 'Updated', cell: (r) => (r.hours > 24 ? <Tag tone="warn">{Math.floor(r.hours / 24)} days ago</Tag> : r.hours < 1 ? 'Just now' : `${Math.floor(r.hours)} hours ago`), sort: (r) => r.updatedAt }]} />
        {rows.length > 1 && <Panel title="Sales by branch"><Ranking rows={[...rows].sort((a, b) => b.sales - a.sales).map((r) => ({ key: r.id, name: r.name, value: r.sales, text: rupees(r.sales) }))} /></Panel>}</>}
      {device.mode === 'main' && <Panel title="Shared folder">
        {device.branchFolder ? <><p>This branch saves its daily totals to <b>{device.branchFolder}</b> about once a minute, when something changes. {rows.length < 2 && 'No other branch has saved figures there yet.'}</p><p className="muted small">Anyone who can open that folder can see the totals. It holds no customer, staff or bill details.</p>{owner && <div className="actions"><Button onClick={() => void choose()}>Choose another folder</Button><Button kind="danger" onClick={() => setLeaving(true)}>Stop sharing</Button></div>}</>
          : <Empty action={owner && <Button kind="main" onClick={() => void choose()}>Choose the shared folder</Button>}>Install the app at each branch. Then, on every main PC, choose the same Google Drive, OneDrive or network folder here. All branches appear in one table. Give each branch a name in Settings.</Empty>}
      </Panel>}
      {leaving && <Confirm title="Stop sharing?" text="This branch's file is removed from the shared folder. Other branches no longer see it. Your own data stays." action="Stop sharing" onClose={() => setLeaving(false)} onYes={() => attempt(async () => { await ask(window.api.leaveBranchFolder()); await refreshDevice(); })} />}
    </Page>
  );
}
