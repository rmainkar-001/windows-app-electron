import { useMemo, useRef, useState } from 'react';
import { type Channel, CHANNELS, isPlatform, METHODS, money, time } from '../../shared/format';
import type { ParamsOf, ResultOf } from '../../shared/types';
import { ask, attempt, call, paise, rupeeText, toast, useBusy, useManager, useQuery, useStore, useUser } from '../api';
import { PickCustomer } from './Customers';
import { Button, Check, Confirm, Dialog, Empty, Field, FormDialog, Loading, Page, Select, Tag } from '../ui';

type Order = ResultOf<'orders.get'>;
type Dish = ResultOf<'menu.list'>['items'][number];
export const Food = ({ kind }: { kind: string }) => <i className={`food ${kind}`} role="img" aria-label={kind === 'veg' ? 'Vegetarian' : kind === 'egg' ? 'Contains egg' : 'Non-vegetarian'} />;

export function Billing() {
  const [orderId, setOrderId] = useState<number | null>(null);
  return orderId === null ? <Board onOpen={setOrderId} /> : <Ticket key={orderId} orderId={orderId} onClose={() => setOrderId(null)} />;
}

function Board({ onOpen }: { onOpen: (id: number) => void }) {
  const board = useQuery('orders.board', {});
  const tables = useQuery('tables.list', {});
  const [, run] = useBusy();
  if (!board.data || !tables.data) return <Page title="Billing"><Loading error={board.error ?? tables.error} /></Page>;
  const open = (channel: Channel, tableId: number | null) => run(async () => onOpen(await call('orders.open', { channel, tableId })));
  const mine = board.data.filter((o) => o.workflow === 'restaurant');
  const byTable = new Map(mine.filter((o) => o.table_id && o.status === 'open').map((o) => [o.table_id, o]));
  const others = mine.filter((o) => !o.table_id || o.status === 'billed');
  return (
    <Page title="Billing" actions={(['takeaway', 'delivery', 'swiggy', 'zomato'] as const).map((c) => <Button key={c} onClick={() => void open(c, null)}>+ {CHANNELS[c]}</Button>)}>
      {tables.data.length > 0 && <div className="tables">{tables.data.map((t) => {
        const o = byTable.get(t.id);
        return (
          <button type="button" key={t.id} className={o ? 'busy' : ''} onClick={() => (o ? onOpen(o.id) : void open('dinein', t.id))}>
            <strong>{t.name}</strong>{o ? <><span>{money(o.total)}</span><small>since {time(o.opened_at)}{o.unsent ? `, ${o.unsent} not sent` : ''}</small></> : <span>Free</span>}
          </button>);
      })}</div>}
      <h2 className="gap">Other open orders and unpaid bills</h2>
      {others.length ? <div className="orders">{others.map((o) => (
        <button type="button" key={o.id} onClick={() => onOpen(o.id)}>
          <span><strong>{o.table_name ? `Table ${o.table_name}` : CHANNELS[o.channel]}</strong> {o.platform_ref || o.customer_name || o.bill_no || `Order ${o.id}`}</span>
          <span>{money(o.total)} {o.status === 'billed' ? <Tag tone="warn">Unpaid</Tag> : o.unsent ? <Tag>{o.unsent} not sent</Tag> : <Tag tone="good">In kitchen</Tag>}</span>
          <small>{time(o.opened_at)}, {o.items} {o.items === 1 ? 'dish' : 'dishes'}</small>
        </button>))}</div> : <Empty>None right now. Use the buttons above for takeaway, delivery, Swiggy and Zomato orders.</Empty>}
    </Page>
  );
}

function Ticket({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const { data: o, error } = useQuery('orders.get', { orderId });
  const menu = useQuery('menu.list', {});
  const device = useStore((s) => s.device)!;
  const manager = useManager();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'pay' | 'details' | 'discount' | 'discard' | { note: Order['lines'][number] } | null>(null);
  const [busy, run] = useBusy();
  const box = useRef<HTMLInputElement>(null);
  // Fast taps are queued, and each one starts from the result of the one before.
  const queue = useRef(Promise.resolve());
  const latest = useRef<Order | null>(null);
  latest.current = o && (!latest.current || latest.current.id !== o.id) ? o : latest.current ?? o ?? null;
  const enqueue = (action: () => Promise<Order>) => { queue.current = queue.current.then(async () => { await attempt(async () => { latest.current = await action(); }); }); };
  const dishes = useMemo(() => {
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return (menu.data?.items ?? []).filter((i) => i.active && (words.length ? words.every((w) => i.name.toLowerCase().includes(w)) : category === null || i.category_id === category));
  }, [menu.data, search, category]);
  if (!o || !menu.data) return <Page title="Order" actions={<Button onClick={onClose}>Back</Button>}><Loading error={error ?? menu.error} /></Page>;

  const platform = isPlatform(o.channel);
  const isOpen = o.status === 'open';
  const add = (d: Dish) => { enqueue(() => call('orders.addItem', { orderId, itemId: d.id, qty: 1 })); if (search) { setSearch(''); box.current?.focus(); } };
  const step = (lineId: number, by: number) => enqueue(async () => {
    const l = (latest.current ?? o).lines.find((x) => x.id === lineId);
    return l ? call('orders.setLine', { orderId, lineId, qty: Math.max(0, l.qty + by), note: l.note }) : call('orders.get', { orderId });
  });
  const settled = <T,>(action: () => Promise<T>) => run(async () => { await queue.current; await action(); });
  const printBill = (id: number) => attempt(() => ask(window.api.printBill(id)));
  const finish = (after: Order) => { if (device.printBill && device.receiptPrinter) void printBill(after.id); toast(`Bill ${after.bill_no} saved: ${money(after.total)}`); };
  const kitchen = () => settled(async () => {
    const t = await call('orders.sendToKitchen', { orderId });
    if (device.printKitchen && (device.kitchenPrinter || device.receiptPrinter)) void attempt(() => ask(window.api.printKitchen(t)));
    toast('Sent to the kitchen');
    onClose();
  });
  const unsent = o.lines.some((l) => l.qty > l.sent_qty);
  const title = o.table_name ? `Table ${o.table_name}` : CHANNELS[o.channel];
  const who = [o.platform_ref && `ID ${o.platform_ref}`, o.customer_name, o.customer_phone].filter(Boolean).join(', ');

  return (
    <div className="pos">
      <section className="menu">
        <header>
          <Button onClick={onClose}>← Tables</Button>
          <input ref={box} type="search" aria-label="Find a dish" placeholder="Find a dish, Enter adds the first" value={search} autoFocus disabled={!isOpen} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && search.trim() && dishes[0]) add(dishes[0]); if (e.key === 'Escape') setSearch(''); }} />
        </header>
        <div className="tabs wrap" role="group" aria-label="Category">
          <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)}>All</button>
          {menu.data.categories.map((c) => <button type="button" key={c.id} aria-pressed={category === c.id} onClick={() => { setCategory(c.id); setSearch(''); }}>{c.name}</button>)}
        </div>
        {dishes.length ? <div className="dishes">{dishes.map((d) => (
          <button type="button" key={d.id} disabled={!isOpen} onClick={() => add(d)}><span><Food kind={d.food} /> {d.name}</span><strong>{money(platform ? d.online_price ?? d.price : d.price)}</strong></button>))}</div>
          : <Empty>{menu.data.items.length ? 'No dish matches.' : 'Your menu is empty. Add dishes under Menu.'}</Empty>}
      </section>

      <section className="ticket" aria-label="Order">
        <header>
          <div><h1>{title}</h1><small>{who || (o.bill_no ?? `Order ${o.id}`)}</small></div>
          {isOpen && <Button onClick={() => setDialog('details')}>{platform ? 'Order ID' : 'Customer'}</Button>}
        </header>
        <ul className="items">
          {!o.lines.length && <li className="muted">Tap a dish to add it.</li>}
          {o.lines.map((l) => (
            <li key={l.id}>
              <button type="button" className="name" disabled={!isOpen} onClick={() => setDialog({ note: l })}><Food kind={l.food} /> {l.name}<small>{l.note || money(l.price)}{l.sent_qty > 0 && isOpen ? `, ${l.sent_qty === l.qty ? 'in kitchen' : `${l.sent_qty} in kitchen`}` : ''}</small></button>
              <span className="stepper">{isOpen && <Button aria-label={`One less ${l.name}`} onClick={() => step(l.id, -1)}>−</Button>}<b>{l.qty}</b>{isOpen && <Button aria-label={`One more ${l.name}`} onClick={() => step(l.id, 1)}>+</Button>}</span>
              <span className="sum">{money(l.price * l.qty)}</span>
            </li>))}
        </ul>
        <dl className="totals">
          <dt>Subtotal</dt><dd>{money(o.subtotal)}</dd>
          {(isOpen || o.discount > 0) && <><dt>{isOpen ? <button type="button" className="link" onClick={() => setDialog('discount')}>Discount</button> : 'Discount'}</dt><dd>{o.discount ? `-${money(o.discount)}` : money(0)}</dd></>}
          {o.cgst > 0 && <><dt>CGST + SGST</dt><dd>{money(o.cgst + o.sgst)}</dd></>}
          {o.round_off !== 0 && <><dt>Round off</dt><dd>{money(o.round_off)}</dd></>}
          <dt className="total">Total</dt><dd className="total">{money(o.total)}</dd>
        </dl>
        {platform && <p className="muted small">{CHANNELS[o.channel]} collects and pays the GST on this order.</p>}
        <div className="buttons">
          {isOpen && <>
            <Button disabled={busy || !unsent} onClick={() => void kitchen()}>Send to kitchen</Button>
            {platform ? <Button kind="main" disabled={busy || !o.lines.length} onClick={() => void settled(async () => { finish(await call('orders.bill', { orderId, payments: null, terms: null })); onClose(); })}>Complete order</Button> : <>
              <Button disabled={busy || !o.lines.length} onClick={() => void settled(async () => { const b = await call('orders.bill', { orderId, payments: null, terms: null }); finish(b); if (!device.receiptPrinter) await printBill(b.id); })}>Print bill, pay later</Button>
              <Button kind="main" disabled={busy || !o.lines.length} onClick={() => void settled(async () => { setDialog('pay'); })}>Take payment</Button></>}
            <Button kind="quiet" onClick={() => setDialog('discard')}>Cancel order</Button>
          </>}
          {o.status === 'billed' && <><Button onClick={() => void printBill(o.id)}>Print again</Button><Button kind="main" onClick={() => setDialog('pay')}>Take payment</Button></>}
        </div>
      </section>

      {dialog === 'pay' && <Pay o={o} onClose={() => setDialog(null)} onPay={async (payments, terms) => attempt(async () => {
        if (isOpen) finish(await call('orders.bill', { orderId, payments, terms })); else { await call('orders.pay', { orderId, payments, terms }); toast('Payment saved'); }
        onClose();
      })} />}
      {dialog === 'details' && <Details o={o} onClose={() => setDialog(null)} />}
      {dialog === 'discount' && <Discount o={o} manager={manager} onClose={() => setDialog(null)} />}
      {dialog === 'discard' && <Confirm title="Cancel this order?" text="Nothing is billed, and the order disappears from the list." action="Cancel order" onClose={() => setDialog(null)} onYes={() => attempt(async () => { await queue.current; await call('orders.discard', { orderId }); onClose(); })} />}
      {dialog !== null && typeof dialog === 'object' && <Note line={dialog.note} onClose={() => setDialog(null)} onSave={(note) => attempt(async () => { latest.current = await call('orders.setLine', { orderId, lineId: dialog.note.id, qty: dialog.note.qty, note }); })} />}
    </div>
  );
}

const fields = (o: Order) => ({ orderId: o.id, customerName: o.customer_name, customerPhone: o.customer_phone, customerAddress: o.customer_address, customerGstin: o.customer_gstin, platformRef: o.platform_ref, discountType: o.discount_type, discountValue: o.discount_value, tableId: o.table_id });

export function Details({ o, onClose }: { o: Order; onClose: () => void }) {
  const [f, setF] = useState(fields(o));
  const tables = useQuery('tables.list', {});
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const platform = isPlatform(o.channel);
  return (
    <FormDialog title={platform ? `${CHANNELS[o.channel]} order` : 'Customer'} save="Save" onClose={onClose} onSave={() => attempt(() => call('orders.update', f))}>
      {platform && <Field label="Order ID from the app" value={f.platformRef} onChange={on('platformRef')} autoFocus wide />}
      {!platform && (o.customer_id === null ? <PickCustomer orderId={o.id} onDone={onClose} /> : <p className="wide">Saved customer: <b>{o.customer_name}</b> <Button onClick={() => void attempt(() => call('orders.setCustomer', { orderId: o.id, customerId: null })).then((ok) => { if (ok) onClose(); })}>Remove from this bill</Button></p>)}
      {o.customer_id === null && <><Field label={platform ? 'Name' : 'Or only a name'} value={f.customerName} onChange={on('customerName')} /><Field label="Phone" value={f.customerPhone} onChange={on('customerPhone')} inputMode="tel" /></>}
      {o.channel !== 'dinein' && <Field label="Address" value={f.customerAddress} onChange={on('customerAddress')} wide />}
      {!platform && <Field label="Customer GSTIN" value={f.customerGstin} onChange={on('customerGstin')} maxLength={15} hint="Only for a business customer" />}
      {o.channel === 'dinein' && <Select label="Table" value={f.tableId ?? ''} onChange={(e) => setF({ ...f, tableId: Number(e.target.value) })}>{tables.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}
    </FormDialog>
  );
}
export function Discount({ o, manager, onClose }: { o: Order; manager: boolean; onClose: () => void }) {
  const [type, setType] = useState(o.discount_type);
  const [value, setValue] = useState(o.discount_value ? rupeeText(o.discount_value) : '');
  return (
    <FormDialog title="Discount" save="Apply" onClose={onClose} onSave={() => attempt(() => call('orders.update', { ...fields(o), discountType: type, discountValue: paise(value) }))}>
      <Select label="Type" value={type} onChange={(e) => setType(e.target.value as 'amount')}><option value="amount">Rupees</option><option value="percent">Percent</option></Select>
      <Field label={type === 'amount' ? 'Amount in ₹' : 'Percent'} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} autoFocus hint={manager ? undefined : 'A manager can give larger discounts.'} />
    </FormDialog>
  );
}
function Note({ line, onSave, onClose }: { line: Order['lines'][number]; onSave: (note: string) => Promise<boolean>; onClose: () => void }) {
  const [note, setNote] = useState(line.note);
  return <FormDialog title={line.name} save="Save" onClose={onClose} onSave={() => onSave(note)}><Field label="Note for the kitchen" placeholder="Less spicy, no onion" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} autoFocus wide /></FormDialog>;
}

type Method = 'cash' | 'upi' | 'card';
type Payments = NonNullable<ParamsOf<'orders.bill'>['payments']>;
type Terms = ParamsOf<'orders.bill'>['terms'];
export function Pay({ o, onPay, onClose }: { o: Order; onPay: (p: Payments, terms: Terms) => Promise<boolean>; onClose: () => void }) {
  const total = o.total;
  const [mode, setMode] = useState<'one' | 'split' | 'udhaar'>('one');
  const [given, setGiven] = useState('');
  const [parts, setParts] = useState<Record<Method, string>>({ cash: '', upi: '', card: '' });
  const [busy, run] = useBusy();
  const pay = (p: Payments, terms: Terms = null) => run(async () => { if (await onPay(p, terms)) onClose(); });
  const list = (Object.keys(parts) as Method[]).map((method) => ({ method, amount: paise(parts[method]) })).filter((p) => p.amount > 0);
  const left = total - list.reduce((s, p) => s + p.amount, 0);
  const change = paise(given) - total;
  return (
    <Dialog title={`Payment: ${money(total)}`} onClose={onClose}>
      {mode === 'udhaar' ? <Udhaar o={o} busy={busy} onPay={pay} onBack={() => setMode('one')} /> : mode === 'split' ? <>
        <div className="form">{(Object.keys(parts) as Method[]).map((m) => <Field key={m} label={`${METHODS[m]} in ₹`} inputMode="decimal" value={parts[m]} onChange={(e) => setParts({ ...parts, [m]: e.target.value })} />)}
          <p className="wide" role="status">{left === 0 ? 'The amounts match.' : left > 0 ? `${money(left)} still to pay` : Number.isNaN(left) ? 'Enter numbers only.' : `${money(-left)} too much`}</p></div>
        <footer><Button onClick={() => setMode('one')}>One payment</Button><span className="grow" /><Button kind="main" disabled={busy || left !== 0} onClick={() => void pay(list)}>Save payment</Button></footer>
      </> : <>
        <div className="methods">{(['cash', 'upi', 'card'] as const).map((m) => <Button key={m} kind="main" disabled={busy} onClick={() => void pay([{ method: m, amount: total }])}>{METHODS[m]}</Button>)}</div>
        <div className="form"><Field label="Cash received in ₹" inputMode="decimal" value={given} onChange={(e) => setGiven(e.target.value)} hint={given && change >= 0 ? <b>Give back {money(change)}</b> : 'Optional, works out the change'} wide /></div>
        <footer><Button onClick={() => setMode('split')}>Split payment</Button>{!isPlatform(o.channel) && <Button onClick={() => setMode('udhaar')}>Udhaar</Button>}<span className="grow" /><Button onClick={onClose}>Back</Button></footer>
      </>}
    </Dialog>
  );
}

/** All or a part of the bill is paid later. */
function Udhaar({ o, busy, onPay, onBack }: { o: Order; busy: boolean; onPay: (p: Payments, terms: Terms) => unknown; onBack: () => void }) {
  const owner = useUser().role === 'owner';
  const info = useQuery('credit.info', o.customer_id === null ? null : { customerId: o.customer_id });
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [due, setDue] = useState('');
  const [override, setOverride] = useState(false);
  if (o.customer_id === null) return <><div className="form"><p className="wide">Who will pay later? Udhaar needs a saved customer.</p><PickCustomer orderId={o.id} /></div><footer><Button onClick={onBack}>Back</Button><span className="grow" /></footer></>;
  const x = info.data;
  if (!x) return <><Loading error={info.error} /><footer><Button onClick={onBack}>Back</Button></footer></>;
  const now = paid.trim() ? paise(paid) : 0;
  const later = o.total - now;
  const over = x.balance + later > x.limit;
  const free = x.mode === 'allow' || (x.mode === 'warn' || owner) && override;
  return <>
    <div className="form">
      <p className="wide"><b>{x.name}</b> owes {money(Math.max(x.balance, 0))} now. Limit {money(x.limit)}, {money(x.available)} still possible.{x.overdue > 0 && <span className="error block">{money(x.overdue)} is already overdue.</span>}</p>
      <Field label="Paid now in ₹" inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0" autoFocus /><Select label="Paid by" value={method} disabled={!now} onChange={(e) => setMethod(e.target.value as Method)}>{(['cash', 'upi', 'card'] as const).map((m) => <option key={m} value={m}>{METHODS[m]}</option>)}</Select>
      <Field label="To be paid by" type="date" value={due || x.dueDay} onChange={(e) => setDue(e.target.value)} /><p role="status">{Number.isNaN(later) ? 'Enter numbers only.' : later < 0 ? `${money(-later)} too much` : <>Goes on udhaar: <b>{money(later)}</b></>}</p>
      {over && later > 0 && <div className="wide"><p className="error">{x.name} would owe {money(x.balance + later)}. That is above the limit of {money(x.limit)}.</p>{x.mode !== 'allow' && (x.mode === 'warn' || owner) ? <Check label="Allow more than the limit" checked={override} onChange={(e) => setOverride(e.target.checked)} /> : x.mode === 'block' && <p>Only the owner can allow this. Hold the bill, or take more money now.</p>}</div>}
      {!over && later > 0 && x.balance + later >= (x.limit * x.warnAt) / 100 && <p className="wide muted">This comes close to the limit.</p>}
    </div>
    <footer><Button onClick={onBack}>Back</Button><span className="grow" /><Button kind="main" disabled={busy || !(later > 0) || (over && !free)} onClick={() => onPay([...(now > 0 ? [{ method, amount: now }] : []), { method: 'account' as const, amount: later }], { due: due || x.dueDay, override })}>Save with udhaar</Button></footer>
  </>;
}
