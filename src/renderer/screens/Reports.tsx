import { useState } from 'react';
import { CHANNELS, count, dayLabel, EXPENSE_CATEGORIES, longDay, METHODS, money, percent, qty, rupees } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { ask, attempt, call, paise, rupeeText, toast, useQuery } from '../api';
import { inShop, t } from '../words';
import { Button, csv, Empty, Field, Figure, FormDialog, Loading, Page, Panel, RangePicker, rangeName, rangeOf, Select, Table, Tabs, Tag } from '../ui';

const TABS = { daily: 'Daily reports', expenses: 'Expenses', gst: 'GST', export: 'Excel export' };
const saved = (p: string | null) => { if (p) toast('Saved'); };
export function Reports() {
  const [tab, setTab] = useState<keyof typeof TABS>('daily');
  return <Page title="Reports" actions={<Tabs label="Show" value={tab} options={TABS} onChange={setTab} />}>{tab === 'daily' && <Daily />}{tab === 'expenses' && <Expenses />}{tab === 'gst' && <Gst />}{tab === 'export' && <Export />}</Page>;
}

function Daily() {
  const list = useQuery('reports.days', {});
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? rangeOf('today').from;
  const { data: r, error } = useQuery('reports.day', { day });
  const s = r?.summary;
  const fixed = list.data?.some((d) => d.day === day);
  return (
    <div className="side">
      <Panel title="Days"><p className="muted small">Made automatically after closing, and saved as PDF in Documents.</p><ul className="days"><li><button type="button" aria-pressed={!picked} onClick={() => setPicked(null)}>Today so far</button></li>{list.data?.map((d) => <li key={d.day}><button type="button" aria-pressed={picked === d.day} onClick={() => setPicked(d.day)}>{dayLabel(d.day)}</button></li>)}</ul></Panel>
      <div>
        {!r || !s ? <Loading error={error} /> : <>
          <div className="page-head"><h2>{longDay(day)}</h2><div className="actions">{!fixed && <Tag>Not final</Tag>}<Button onClick={() => void attempt(async () => saved(await ask(window.api.saveReport(day))))}>Save as PDF</Button></div></div>
          <div className="figures"><Figure label="Sales without GST" value={rupees(s.netSales)} /><Figure label="Profit" value={rupees(s.profit)} bad={s.profit < 0} note={s.expenses ? `after ${rupees(s.expenses)} of expenses entered for this day` : undefined} /><Figure label="Bills" value={count(s.orders)} /><Figure label="Average bill" value={rupees(s.averageBill)} /><Figure label="Stock value" value={rupees(r.stockValue)} /></div>
          <div className="split">
            <Panel title="Money received, with GST"><ul className="lines">{s.byMethod.map((m) => <li key={m.method}><span>{METHODS[m.method]}</span><span>{money(m.amount)}</span></li>)}{!!s.credit?.given && <li><span>Udhaar given (not money yet)</span><span>{money(s.credit.given)}</span></li>}{!!s.credit?.collected && <li><span>Of this, for older udhaar</span><span>{money(s.credit.collected)}</span></li>}<li><span>Unpaid bills</span><span>{s.unpaid.count}, {money(s.unpaid.total)}</span></li><li><span>Cancelled bills</span><span>{s.cancelled.count}, {money(s.cancelled.total)}</span></li>{!!s.returns?.count && <li><span>Returns</span><span>{s.returns.count}, {money(s.returns.total)}</span></li>}</ul></Panel>
            <Panel title="Costs"><ul className="lines">{([[inShop() ? 'Cost of goods' : 'Ingredients', s.foodCost], ['Wastage', s.waste], ['Commission (estimate)', s.commission], ['Expenses', s.expenses], ['Discounts given', s.discount]] as const).map(([k, v]) => <li key={k}><span>{k}</span><span>{money(v)}</span></li>)}</ul></Panel>
            <Panel title="Orders"><ul className="lines">{s.byChannel.map((x) => <li key={x.channel}><span>{inShop() && x.channel === 'takeaway' ? 'Counter sales' : CHANNELS[x.channel]}</span><span>{count(x.orders)}, {rupees(x.sales)}</span></li>)}</ul></Panel>
            <Panel title="Buy next">{r.buy.length ? <ul className="lines">{r.buy.slice(0, 10).map((b) => <li key={b.name}><span>{b.name}</span><span>{qty(b.qty, b.unit)}</span></li>)}</ul> : <Empty>Nothing needed.</Empty>}</Panel>
          </div>
          <Panel title="What stands out"><ul className="insights">{r.insights.map((i) => <li key={i.title} className={i.tone}><strong>{i.title}</strong><span>{i.detail}</span></li>)}</ul></Panel>
        </>}
      </div>
    </div>
  );
}

type Expense = ResultOf<'expenses.list'>[number];
function Expenses() {
  const [range, setRange] = useState(rangeOf('days30'));
  const { data, error } = useQuery('expenses.list', range);
  const [edit, setEdit] = useState<Expense | 'new' | null>(null);
  return <><div className="filters"><RangePicker value={range} onChange={setRange} /><span className="grow" /><Button kind="main" onClick={() => setEdit('new')}>Add expense</Button></div>
    {!data ? <Loading error={error} /> : <><p><strong>Total {money(data.reduce((s, e) => s + e.amount, 0))}</strong> <span className="muted">{t('Do not add ingredients here. They are counted when the dish is sold.')}</span></p>
      <Table rows={data} id={(r) => r.id} onRow={setEdit} empty="No expenses in this period." columns={[{ head: 'Date', cell: (r) => dayLabel(r.day), sort: (r) => r.day }, { head: 'Type', cell: (r) => r.category, sort: (r) => r.category }, { head: 'Note', cell: (r) => r.note }, { head: 'Entered by', cell: (r) => r.staff }, { head: 'Amount', right: true, cell: (r) => money(r.amount), sort: (r) => r.amount }]} /></>}
    {edit && <ExpenseForm e={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}</>;
}
function ExpenseForm({ e, onClose }: { e: Expense | null; onClose: () => void }) {
  const [f, setF] = useState({ day: e?.day ?? rangeOf('today').from, category: (e?.category ?? 'Other') as (typeof EXPENSE_CATEGORIES)[number], amount: rupeeText(e?.amount), note: e?.note ?? '' });
  return (
    <FormDialog title={e ? 'Expense' : 'Add expense'} save="Save" onClose={onClose} onSave={() => attempt(() => call('expenses.save', { id: e?.id ?? null, day: f.day, category: f.category, amount: paise(f.amount), note: f.note }))} extra={e && <Button kind="danger" onClick={() => void attempt(() => call('expenses.delete', { id: e.id })).then((ok) => { if (ok) onClose(); })}>Delete</Button>}>
      <Select label="Type" value={f.category} onChange={(x) => setF({ ...f, category: x.target.value as 'Other' })}>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select><Field label="Amount in ₹" inputMode="decimal" value={f.amount} onChange={(x) => setF({ ...f, amount: x.target.value })} required autoFocus />
      <Field label="Date" type="date" value={f.day} onChange={(x) => setF({ ...f, day: x.target.value })} required /><Field label="Note" value={f.note} onChange={(x) => setF({ ...f, note: x.target.value })} />
    </FormDialog>
  );
}

function Gst() {
  const [range, setRange] = useState(rangeOf('last'));
  const { data, error } = useQuery('reports.gst', range);
  const file = () => attempt(async () => saved(await ask(window.api.saveFile(`GST bills ${range.from} to ${range.to}`, csv(['Bill', 'Date', 'Type', 'Customer GSTIN', 'Status', 'Taxable', 'CGST', 'SGST', 'Round off', 'Total'], data!.bills.map((b) => [b.bill_no, b.day, CHANNELS[b.channel], b.customer_gstin, b.status === 'void' ? 'Cancelled' : 'Valid', b.taxable / 100, b.cgst / 100, b.sgst / 100, b.round_off / 100, b.total / 100]))))));
  const notes = () => attempt(async () => saved(await ask(window.api.saveFile(`Credit notes ${range.from} to ${range.to}`, csv(['Credit note', 'Date', 'For bill', 'Bill date', 'Customer GSTIN', 'Taxable', 'CGST', 'SGST', 'Round off', 'Total'], data!.notes.map((n) => [n.no, n.day, n.bill_no, n.bill_day, n.customer_gstin, n.taxable / 100, n.cgst / 100, n.sgst / 100, n.round_off / 100, n.total / 100]))))));
  return <><div className="filters"><RangePicker value={range} onChange={setRange} /><span className="grow" /><Button disabled={!data?.bills.length} onClick={() => void file()}>Save bill list for Excel</Button>{!!data?.notes.length && <Button onClick={() => void notes()}>Save returns for Excel</Button>}</div>
    {!data ? <Loading error={error} /> : <><Panel title={`GST on your own bills, ${rangeName(range)}`}><Table rows={data.rates} id={(r) => r.gst_bp} empty="No GST was charged in this period." columns={[{ head: 'Rate', cell: (r) => percent(r.gst_bp / 10_000, r.gst_bp % 100 ? 2 : 0) }, { head: 'Bills', right: true, cell: (r) => count(r.bills) }, { head: 'Taxable', right: true, cell: (r) => money(r.taxable) }, { head: 'CGST', right: true, cell: (r) => money(r.cgst) }, { head: 'SGST', right: true, cell: (r) => money(r.sgst) }]} /></Panel>
      {data.returnRates.length > 0 && <Panel title="GST on returns, to take off the figures above"><Table rows={data.returnRates} id={(r) => r.gst_bp} empty="" columns={[{ head: 'Rate', cell: (r) => percent(r.gst_bp / 10_000, r.gst_bp % 100 ? 2 : 0) }, { head: 'Credit notes', right: true, cell: (r) => count(r.notes) }, { head: 'Taxable', right: true, cell: (r) => money(r.taxable) }, { head: 'CGST', right: true, cell: (r) => money(r.cgst) }, { head: 'SGST', right: true, cell: (r) => money(r.sgst) }]} /></Panel>}
      {!inShop() && <Panel title="Swiggy and Zomato sales, GST paid by them"><Table rows={data.platform} id={(r) => r.channel} empty="None in this period." columns={[{ head: 'App', cell: (r) => CHANNELS[r.channel] }, { head: 'Orders', right: true, cell: (r) => count(r.orders) }, { head: 'Sales', right: true, cell: (r) => money(r.sales) }]} /></Panel>}
      <p className="muted">Give these figures to your accountant. The app does not file GST returns.</p></>}</>;
}

function Export() {
  const [range, setRange] = useState(rangeOf('days30'));
  const { data, error } = useQuery('analysis.sales', range);
  const stock = useQuery('stock.list', {});
  const save = (name: string, text: string) => void attempt(async () => saved(await ask(window.api.saveFile(name, text))));
  const when = `${range.from} to ${range.to}`;
  return <><RangePicker value={range} onChange={setRange} />{!data ? <Loading error={error} /> : <div className="chips big">
    <Button onClick={() => save(`Sales by day ${when}`, csv(['Day', 'Bills', 'Sales without GST'], data.now.byDay.map((d) => [d.day, d.orders, d.sales / 100])))}>Sales by day</Button>
    <Button onClick={() => save(`Sales by dish ${when}`, csv([t('Dish'), 'Sold', 'Sales without GST', inShop() ? 'Cost of goods' : 'Ingredients'], data.now.byItem.map((d) => [d.name, d.qty, d.sales / 100, d.cost / 100])))}>{t('Sales by dish')}</Button>
    <Button disabled={!stock.data} onClick={() => save('Stock', csv([t('Ingredient'), 'In stock', 'Unit', 'Value'], stock.data!.map((g) => [g.name, g.stock, g.unit, g.value / 100])))}>Stock now</Button></div>}
    <p className="muted">The files open in Excel.</p></>;
}
