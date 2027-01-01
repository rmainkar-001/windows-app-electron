import { useState } from 'react';
import { type Channel, CHANNELS, count, dayLabel, METHODS, money, type PayMethod, qty, time } from '../../shared/format';
import { inShop } from '../words';
import { ask, attempt, call, toast, useManager, useQuery } from '../api';
import { Button, Check, Dialog, Field, FormDialog, Loading, Page, RangePicker, rangeOf, Table, Tag } from '../ui';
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
          { head: 'Customer', cell: (r) => r.customer_name }, { head: 'Paid by', cell: (r) => (r.status === 'void' ? <Tag tone="bad">Cancelled</Tag> : r.status === 'billed' ? <Tag tone="warn">Unpaid</Tag> : [...new Set((r.methods ?? '').split(','))].map((m) => METHODS[m as PayMethod]).join(', ')) },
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
  const [step, setStep] = useState<'pay' | 'void' | null>(null);
  const [reason, setReason] = useState('');
  const [changed, setMade] = useState<boolean | null>(null);
  const made = changed ?? o?.workflow !== 'shop'; // cooked food is lost, shop goods usually go back
  if (!o) return <Dialog title="Bill" onClose={onClose}><Loading error={error} /></Dialog>;
  if (step === 'pay') return <Pay total={o.total} onClose={() => setStep(null)} onPay={(payments) => attempt(() => call('orders.pay', { orderId: id, payments }), 'Payment saved')} />;
  if (step === 'void') {
    return (
      <FormDialog title={`Cancel bill ${o.bill_no}`} save="Cancel bill" onClose={() => setStep(null)} onSave={() => attempt(() => call('orders.void', { orderId: id, reason, foodWasMade: made }), 'Bill cancelled')}>
        <p className="wide">The number stays in your list as cancelled, as GST rules need numbers without gaps. Give back the money yourself if it was paid.</p>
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
      </div>
      <footer>{manager && o.status !== 'void' && <Button kind="danger" onClick={() => setStep('void')}>Cancel bill</Button>}<span className="grow" />
        <Button onClick={() => void attempt(() => ask(window.api.printBill(id))).then((ok) => { if (ok) toast('Sent to the printer'); })}>Print</Button>{o.status === 'billed' && <Button kind="main" onClick={() => setStep('pay')}>Take payment</Button>}</footer>
    </Dialog>
  );
}
