import { useState } from 'react';
import type { ResultOf } from '../../shared/types';
import { type Channel, CHANNELS, count, dayLabel, METHODS, money, type PayMethod, qty, time } from '../../shared/format';
import { inShop } from '../words';
import { ApiError, ask, attempt, call, toast, useManager, useQuery, useStore } from '../api';
import { Button, Check, Dialog, Field, FormDialog, Loading, Page, RangePicker, rangeOf, Select, Table, Tag } from '../ui';
import { Pay } from './Billing';

export function Bills() {
  const [range, setRange] = useState(rangeOf('today'));
  const [channel, setChannel] = useState<Channel | ''>('');
  const [status, setStatus] = useState<'' | 'billed' | 'paid' | 'void'>('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const { data, error } = useQuery('orders.list', { ...range, channel: channel || null, status: status || null, search, offset });
  const first = <T,>(f: (v: T) => void) => (v: T) => { f(v); setOffset(0); };
  return (
    <Page title={inShop() ? 'Bills' : 'Bills and online orders'} actions={<RangePicker value={range} onChange={first(setRange)} />}>
      <div className="filters">
        <input type="search" aria-label="Search bills" placeholder="Bill number, name, phone or order ID" value={search} onChange={(e) => first(setSearch)(e.target.value)} />
        {!inShop() && <select aria-label="Type" value={channel} onChange={(e) => first(setChannel)(e.target.value as Channel | '')}><option value="">All types</option>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        <select aria-label="Status" value={status} onChange={(e) => first(setStatus)(e.target.value as 'paid' | '')}><option value="">Any status</option><option value="paid">Paid</option><option value="billed">Unpaid</option><option value="void">Cancelled</option></select>
      </div>
      {!data ? <Loading error={error} /> : <>
        <Table rows={data.rows} id={(r) => r.id} onRow={(r) => setOpen(r.id)} empty="No bills match." columns={[
          { head: 'Bill', cell: (r) => r.bill_no }, { head: 'When', cell: (r) => `${dayLabel(r.day)}, ${time(r.billed_at)}` }, { head: 'Type', cell: (r) => (r.workflow === 'shop' ? 'Counter sale' : r.table_name ? `Table ${r.table_name}` : CHANNELS[r.channel]) },
          { head: 'Customer', cell: (r) => r.customer_name }, { head: 'Paid by', cell: (r) => (r.status === 'void' ? <Tag tone="bad">Cancelled</Tag> : r.status === 'billed' ? <Tag tone="warn">Unpaid</Tag> : <>{[...new Set((r.methods ?? '').split(',').filter(Boolean))].map((m): string => METHODS[m as PayMethod]).concat(r.credit ? ['Udhaar'] : []).join(', ')}{r.returned > 0 && <> <Tag tone="warn">{r.returned >= r.total ? 'All returned' : 'Part returned'}</Tag></>}</>) },
          { head: 'Total', right: true, cell: (r) => money(r.total) }]} />
        {data.total > 100 && <div className="pager"><Button disabled={!offset} onClick={() => setOffset(offset - 100)}>Newer</Button><span>{count(offset + 1)} to {count(Math.min(offset + 100, data.total))} of {count(data.total)}</span><Button disabled={offset + 100 >= data.total} onClick={() => setOffset(offset + 100)}>Older</Button></div>}
      </>}
      {open !== null && <Bill id={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function Bill({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: o, error } = useQuery('orders.get', { orderId: id });
  const manager = useManager();
  const [step, setStep] = useState<'pay' | 'void' | 'return' | null>(null);
  const [reason, setReason] = useState('');
  const [changed, setMade] = useState<boolean | null>(null);
  const made = changed ?? o?.workflow !== 'shop'; // cooked food is lost, shop goods usually go back
  if (!o) return <Dialog title="Bill" onClose={onClose}><Loading error={error} /></Dialog>;
  if (step === 'pay') return <Pay o={o} onClose={() => setStep(null)} onPay={(payments, terms) => attempt(() => call('orders.pay', { orderId: id, payments, terms }), 'Payment saved')} />;
  if (step === 'return') return <ReturnForm o={o} onClose={() => setStep(null)} />;
  if (step === 'void') {
    return (
      <FormDialog title={`Cancel bill ${o.bill_no}`} save="Cancel bill" onClose={() => setStep(null)} onSave={() => attempt(() => call('orders.void', { orderId: id, reason, foodWasMade: made }), 'Bill cancelled')}>
        <p className="wide">The number stays in your list as cancelled, as GST rules need numbers without gaps. If it was paid, give the money back in the same way. The app records it, but sends no money.</p>
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} autoFocus wide />
        <Check label={o.workflow === 'shop' ? 'The goods cannot be sold again (counts as wastage)' : 'The food was already made (counts as wastage)'} checked={made} onChange={(e) => setMade(e.target.checked)} />
      </FormDialog>
    );
  }
  return (
    <Dialog title={`${o.bill_no}, ${o.workflow === 'shop' ? 'counter sale' : o.table_name ? `table ${o.table_name}` : CHANNELS[o.channel]}`} onClose={onClose}>
      <div className="body">
        {o.status === 'void' && <p className="error">Cancelled: {o.void_reason}</p>}
        <p className="muted">{dayLabel(o.day!)}, {time(o.billed_at!)}{o.staff ? `, by ${o.staff}` : ''}{[o.platform_ref && `ID ${o.platform_ref}`, o.customer_name, o.customer_phone].filter(Boolean).map((x) => `, ${x}`).join('')}</p>
        <ul className="lines">{o.lines.map((l) => <li key={l.id}><span>{l.qty} × {l.name}{l.weight !== null && `, ${qty(l.weight, l.unit ?? 'g')}`}</span><span>{money(l.price * l.qty)}</span></li>)}</ul>
        <dl className="totals">{o.discount > 0 && <><dt>Discount</dt><dd>-{money(o.discount)}</dd></>}{o.cgst > 0 && <><dt>CGST + SGST</dt><dd>{money(o.cgst + o.sgst)}</dd></>}{o.round_off !== 0 && <><dt>Round off</dt><dd>{money(o.round_off)}</dd></>}<dt className="total">Total</dt><dd className="total">{money(o.total)}</dd></dl>
        {o.payments.map((p, i) => <p key={i} className="muted">{METHODS[p.method]}: {money(p.amount)}</p>)}
        {o.credit > 0 && <p>On udhaar: {money(o.credit)}, to be paid by {dayLabel(o.due_day!)}. {o.status === 'paid' && (o.due > 0 ? <b>Still open: {money(o.due)}</b> : <Tag tone="good">Paid</Tag>)}</p>}
        {o.returns.map((r) => <p key={r.id}>Returned {dayLabel(r.day)}, {r.no}: {money(r.total)} <small>{r.reason}</small> <Button onClick={() => void attempt(() => ask(window.api.printReturn(r.id)))}>Print</Button></p>)}
        {o.status === 'void' && o.refunds.map((p, i) => <p key={i} className="muted">Given back, {METHODS[p.method]}: {money(p.amount)}</p>)}
      </div>
      <footer>{manager && o.status === 'paid' && o.tax_mode !== 'platform' && o.lines.some((l) => l.qty > l.returned) && <Button onClick={() => setStep('return')}>Return items</Button>}{manager && o.status !== 'void' && !o.returns.length && <Button kind="danger" onClick={() => setStep('void')}>Cancel bill</Button>}<span className="grow" />
        <Button onClick={() => void attempt(() => ask(window.api.printBill(id))).then((ok) => { if (ok) toast('Sent to the printer'); })}>Print</Button>{o.status === 'billed' && <Button kind="main" onClick={() => setStep('pay')}>Take payment</Button>}</footer>
    </Dialog>
  );
}

function ReturnForm({ o, onClose }: { o: ResultOf<'orders.get'>; onClose: () => void }) {
  const [picked, setPicked] = useState<Record<number, { qty: number; damaged: boolean }>>({});
  const [reason, setReason] = useState('');
  const first = o.payments.find((p) => p.method !== 'platform')?.method ?? 'cash';
  const [method, setMethod] = useState(first as 'cash' | 'upi' | 'card' | 'account');
  const [drawer, setDrawer] = useState('');
  const drawers = useQuery('cash.drawers', {});
  const device = useStore((s) => s.device)!;
  const lines = Object.entries(picked).filter(([, v]) => v.qty > 0).map(([k, v]) => ({ lineId: Number(k), ...v }));
  const preview = useQuery('returns.preview', lines.length ? { orderId: o.id, lines } : null);
  const set = (id: number, change: Partial<{ qty: number; damaged: boolean }>) => setPicked((p) => ({ ...p, [id]: { ...(p[id] ?? { qty: 0, damaged: false }), ...change } }));
  const save = () => attempt(async () => {
    if (!lines.length) throw new ApiError('INPUT', 'Choose what came back.');
    const r = await call('returns.save', { orderId: o.id, lines, reason, method, drawerId: method === 'cash' ? Number(drawer) || drawers.data?.[0]?.id || null : null });
    toast(r.refunds.map((x) => (x.method === 'account' ? `${money(x.amount)} taken off the account` : `Give back ${money(x.amount)} by ${METHODS[x.method]}`)).join('. '));
    if (device.printBill && device.receiptPrinter) void attempt(() => ask(window.api.printReturn(r.id)));
  });
  return (
    <FormDialog title={`Return, bill ${o.bill_no}`} save={!lines.length || !preview.data ? 'Give back' : method === 'account' || preview.data.account === preview.data.total ? `Take ${money(preview.data.total)} off the account` : `Give back ${money(preview.data.total - preview.data.account)}`} wide onClose={onClose} onSave={save}>
      <ul className="items wide returns">{o.lines.filter((l) => l.qty > l.returned).map((l) => { const v = picked[l.id] ?? { qty: 0, damaged: false }; const left = l.qty - l.returned; return (
        <li key={l.id}><span className="name">{l.name}<small>{l.weight !== null && `${qty(l.weight, l.unit ?? 'g')}, `}{left} can come back</small></span>
          <span className="stepper"><Button aria-label={`One less ${l.name}`} disabled={!v.qty} onClick={() => set(l.id, { qty: v.qty - 1 })}>−</Button><b>{v.qty}</b><Button aria-label={`One more ${l.name}`} disabled={v.qty >= left} onClick={() => set(l.id, { qty: v.qty + 1 })}>+</Button></span>
          {l.unit !== null && v.qty > 0 ? <Check label="Damaged" checked={v.damaged} onChange={(e) => set(l.id, { damaged: e.target.checked })} /> : <span />}</li>); })}</ul>
      <p className="wide muted">Good items go back to stock. Damaged items count as wastage. For an exchange, finish this return first, then make a new bill.</p>
      <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={120} wide />
      {!!preview.data?.account && <p className="wide">This bill is not fully paid. {money(preview.data.account)} is taken off what {o.customer_name} owes{preview.data.total > preview.data.account ? `, and ${money(preview.data.total - preview.data.account)} is given back` : ', and no money is given back'}.</p>}
      {!(preview.data && preview.data.account === preview.data.total) && <>
      <Select label="Give the money back by" value={method} onChange={(e) => setMethod(e.target.value as 'cash')}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>{o.customer_id !== null && <option value="account">Keep on the customer account</option>}</Select>
      {method === 'account' ? <span /> : method === 'cash' ? !!drawers.data?.length && <Select label="From the cash drawer of" value={drawer || String(drawers.data[0]!.id)} onChange={(e) => setDrawer(e.target.value)}>{drawers.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select> : <p className="muted">Send the money yourself. The app only writes it down.</p>}
      </>}
    </FormDialog>
  );
}
