import { useEffect, useRef, useState } from 'react';
import { bigUnit, money, qty, time } from '../../shared/format';
import type { ParamsOf, ResultOf } from '../../shared/types';
import { ApiError, ask, attempt, call, number, toast, useBusy, useManager, useQuery, useStore } from '../api';
import { Button, Confirm, Empty, Field, FormDialog } from '../ui';
import { Details, Discount, Pay } from './Billing';

type Order = ResultOf<'orders.get'>;
type Ask = NonNullable<ResultOf<'shop.add'>['ask']>;

/** Made for a scanner and a keyboard: the cursor always returns to the scan box. */
export function ShopBilling() {
  const device = useStore((s) => s.device)!;
  const manager = useManager();
  const [orderId, setOrderId] = useState<number | null>(null);
  const fresh = useQuery('orders.get', orderId === null ? null : { orderId });
  const board = useQuery('orders.board', {});
  const categories = useQuery('products.categories', {});
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const find = text.replace(/^\d{1,4}\s*[*x]\s*/i, '');
  const list = useQuery('products.search', { text: find, category: find ? '' : category, inactive: false, offset: 0 });
  const [dialog, setDialog] = useState<'pay' | 'details' | 'discount' | 'discard' | { weigh: Ask } | null>(null);
  const [last, setLast] = useState<{ id: number; no: string; total: number } | null>(null);
  const [busy, run] = useBusy();
  const box = useRef<HTMLInputElement>(null);
  const current = useRef<Order | null>(null);
  if (orderId === null) current.current = null;
  else if (fresh.data) current.current = fresh.data;
  const o = current.current;
  const held = (board.data ?? []).filter((b) => b.workflow === 'shop' && b.status === 'open' && b.id !== orderId);

  // Scans can come faster than answers. They wait in line, and each one starts from the result before.
  const queue = useRef(Promise.resolve());
  const id = useRef<number | null>(null);
  id.current = orderId;
  const enqueue = (action: () => Promise<unknown>) => { queue.current = queue.current.then(async () => { await attempt(action); }); return queue.current; };
  const open = (next: number | null) => { id.current = next; setOrderId(next); setText(''); box.current?.focus(); };

  const add = async (p: Partial<ParamsOf<'shop.add'>>) => {
    const r = await call('shop.add', { orderId: id.current, code: null, itemId: null, qty: 1, weight: null, ...p });
    if (r.order) { current.current = r.order; id.current = r.order.id; setOrderId(r.order.id); }
    if (r.ask) setDialog({ weigh: r.ask });
    if (r.warning) toast(r.warning, true);
  };
  /** "3*8901…" or "3*soap" adds three. A code is tried first, then the first product found by name. */
  const enter = (typed: string) => {
    const m = /^(\d{1,4})\s*[*x]\s*(.+)$/i.exec(typed.trim());
    const n = m ? Math.max(1, Number(m[1])) : 1;
    const what = m ? m[2]! : typed.trim();
    if (!what) return;
    setText('');
    void enqueue(async () => {
      try { await add({ code: what.slice(0, 48), qty: n }); } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'NOT_FOUND' || /^\d{6,}$/.test(what)) throw e; // a number that long is a barcode
        const first = (await call('products.search', { text: what, category: '', inactive: false, offset: 0 })).rows[0];
        if (!first) throw new ApiError('NOT_FOUND', `Nothing found for "${what}".`);
        await add({ itemId: first.id, qty: n });
      }
    });
  };
  const step = (lineId: number, by: number) => enqueue(async () => {
    const l = current.current?.lines.find((x) => x.id === lineId);
    if (l) current.current = await call('orders.setLine', { orderId: id.current!, lineId, qty: Math.max(0, l.qty + by), note: l.note });
  });
  const printBill = (billId: number) => attempt(() => ask(window.api.printBill(billId)));
  const bill = (payments: ParamsOf<'orders.bill'>['payments'], terms: ParamsOf<'orders.bill'>['terms'] = null) => attempt(async () => {
    const b = await call('orders.bill', { orderId: id.current!, payments, terms });
    setLast({ id: b.id, no: b.bill_no!, total: b.total });
    open(null);
    if (device.printBill && device.receiptPrinter) void printBill(b.id);
  });
  const ready = !!o && o.lines.length > 0;
  const payCash = () => run(async () => { await queue.current; const now = current.current; if (now?.lines.length) await bill([{ method: 'cash', amount: now.total }]); });
  const payDialog = () => void queue.current.then(() => { if (current.current?.lines.length) setDialog('pay'); });

  // Keys work anywhere on this screen, and a scan always lands in the box, even after a click elsewhere.
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (document.querySelector('dialog[open]')) return;
    const act = { F2: () => box.current?.focus(), F4: () => open(null), F9: () => void payCash(), F10: payDialog }[e.key];
    if (act) { e.preventDefault(); act(); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) box.current?.focus();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);
  useEffect(() => { if (dialog === null) box.current?.focus(); }, [dialog]);

  return (
    <div className="pos shop">
      <section className="menu">
        <header><input ref={box} type="search" aria-label="Scan or find a product" placeholder="Scan a barcode, or type a name. 3*soap adds three" value={text} autoFocus maxLength={80}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter(e.currentTarget.value); } if (e.key === 'Escape') setText(''); }} /></header>
        {held.length > 0 && <div className="chips"><span>On hold:</span>{held.map((h) => <Button key={h.id} onClick={() => open(h.id)}>{h.customer_name || time(h.opened_at)}, {money(h.total)}</Button>)}</div>}
        {!find && (categories.data?.length ?? 0) > 1 && <div className="tabs wrap" role="group" aria-label="Category"><button type="button" aria-pressed={!category} onClick={() => setCategory('')}>All</button>{categories.data!.map((c) => <button type="button" key={c} aria-pressed={category === c} onClick={() => { setCategory(c); box.current?.focus(); }}>{c}</button>)}</div>}
        {list.data && (list.data.rows.length ? <div className="dishes">{list.data.rows.map((p) => (
          <button type="button" key={p.id} onClick={() => { setText(''); void enqueue(() => add({ itemId: p.id })); box.current?.focus(); }}>
            <span>{p.name}</span><span className="foot"><strong>{money(p.price)}{p.sell_by === 'weight' && ` / ${bigUnit(p.unit).label}`}</strong><small className={p.stock <= 0 ? 'error' : ''}>{qty(p.stock, p.unit)}</small></span>
          </button>))}</div> : <Empty>{find ? 'No product matches.' : 'No products yet. Add them under Products, one by one or from an Excel file.'}</Empty>)}
        {list.data && list.data.total > 60 && <p className="muted small">Showing 60 of {list.data.total}. Type a name to find the others.</p>}
      </section>

      <section className="ticket" aria-label="Bill">
        <header><div><h1>{o?.customer_name || 'New bill'}</h1><small>{o ? o.customer_phone || `${o.lines.length} ${o.lines.length === 1 ? 'line' : 'lines'}` : 'Scan the first product'}</small></div>{o && <Button onClick={() => setDialog('details')}>Customer</Button>}</header>
        <ul className="items">
          {!o && last && <li className="muted">Last bill {last.no}: <b>{money(last.total)}</b> <Button onClick={() => void printBill(last.id)}>Print</Button></li>}
          {o && [...o.lines].reverse().map((l) => (
            <li key={l.id}>
              <span className="name">{l.name}<small>{l.weight === null ? money(l.price) : `${qty(l.weight, l.unit ?? 'g')} at ${money(l.rate!)} / ${bigUnit(l.unit ?? 'g').label}`}</small></span>
              <span className="stepper"><Button aria-label={`One less ${l.name}`} onClick={() => void step(l.id, -1)}>−</Button><b>{l.qty}</b><Button aria-label={`One more ${l.name}`} onClick={() => void step(l.id, 1)}>+</Button></span>
              <span className="sum">{money(l.price * l.qty)}</span>
            </li>))}
        </ul>
        <dl className="totals">
          {o && <><dt><button type="button" className="link" disabled={!ready} onClick={() => setDialog('discount')}>Discount</button></dt><dd>{o.discount ? `-${money(o.discount)}` : money(0)}</dd>
            {o.cgst > 0 && <><dt>GST{o.taxable + o.cgst + o.sgst === o.subtotal - o.discount ? ' in the price' : ''}</dt><dd>{money(o.cgst + o.sgst)}</dd></>}{o.round_off !== 0 && <><dt>Round off</dt><dd>{money(o.round_off)}</dd></>}</>}
          <dt className="total">Total</dt><dd className="total">{money(o?.total ?? 0)}</dd>
        </dl>
        <div className="buttons">
          <Button disabled={busy || !ready} onClick={() => void payCash()}>Exact cash <kbd>F9</kbd></Button><Button kind="main" disabled={busy || !ready} onClick={payDialog}>Payment <kbd>F10</kbd></Button>
          <Button disabled={!ready} onClick={() => open(null)}>Hold <kbd>F4</kbd></Button><Button kind="quiet" disabled={!o} onClick={() => setDialog('discard')}>Cancel bill</Button>
        </div>
      </section>

      {dialog === 'pay' && o && <Pay o={o} onClose={() => setDialog(null)} onPay={bill} />}
      {dialog === 'details' && o && <Details o={o} onClose={() => setDialog(null)} />}
      {dialog === 'discount' && o && <Discount o={o} manager={manager} onClose={() => setDialog(null)} />}
      {dialog === 'discard' && o && <Confirm title="Cancel this bill?" text="Nothing is sold, and the products stay in stock." action="Cancel bill" onClose={() => setDialog(null)} onYes={() => attempt(async () => { await queue.current; await call('orders.discard', { orderId: o.id }); open(null); })} />}
      {dialog !== null && typeof dialog === 'object' && <Weigh p={dialog.weigh} onClose={() => setDialog(null)} onSave={(weight) => attempt(() => add({ itemId: dialog.weigh.id, weight }))} />}
    </div>
  );
}

function Weigh({ p, onSave, onClose }: { p: Ask; onSave: (weight: number) => Promise<boolean>; onClose: () => void }) {
  const [w, setW] = useState('');
  const u = bigUnit(p.unit);
  const grams = Math.round(number(w) * u.factor);
  return (
    <FormDialog title={p.name} save="Add" onClose={onClose} onSave={() => onSave(grams)}>
      <Field label={`Weight in ${u.label}`} inputMode="decimal" placeholder="0.750" value={w} onChange={(e) => setW(e.target.value)} required wide hint={<>{money(p.price)} per {u.label}{grams > 0 && <>. Price: <b>{money((p.price * grams) / u.factor)}</b></>}</>} />
    </FormDialog>
  );
}
