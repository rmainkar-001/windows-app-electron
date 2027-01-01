import { useState } from 'react';
import { addDays, bigUnit, count, dayLabel, isoDay, money, qty, rupees } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { attempt, call, number, paise, rupeeText, toast, useBusy, useQuery } from '../api';
import { t } from '../words';
import { Button, Check, Confirm, Dialog, Empty, Field, FormDialog, Loading, Page, Panel, Select, Table, Tabs, Tag } from '../ui';

const TABS = { buy: 'What to buy', orders: 'Purchase orders', suppliers: 'Suppliers', prices: 'Compare prices' };
type Tab = keyof typeof TABS;
type PO = ResultOf<'purchases.get'>;
const STATUS = { draft: ['Draft', 'warn'], ordered: ['Ordered', 'plain'], received: ['Received', 'good'], cancelled: ['Cancelled', 'bad'] } as const;

export function Purchases() {
  const [tab, setTab] = useState<Tab>('buy');
  const [open, setOpen] = useState<number | 'new' | null>(null);
  return (
    <Page title="Purchases and suppliers" actions={<Tabs label="Show" value={tab} options={TABS} onChange={setTab} />}>
      {tab === 'buy' && <Suggestions onCreated={() => setTab('orders')} />}
      {tab === 'orders' && <Orders onOpen={setOpen} />}
      {tab === 'suppliers' && <Suppliers />}
      {tab === 'prices' && <Prices />}
      {open === 'new' ? <NewOrder onClose={() => setOpen(null)} /> : open !== null && <Order id={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function Suggestions({ onCreated }: { onCreated: () => void }) {
  const { data, error } = useQuery('purchases.suggest', {});
  const [off, setOff] = useState<Set<number>>(new Set());
  const [change, setChange] = useState<Record<number, { supplierId?: number; packs?: string }>>({});
  const [busy, run] = useBusy();
  if (!data) return <Loading error={error} />;
  if (!data.length) return <Empty>Nothing to buy right now. Suggestions come from your stock and recent sales.</Empty>;
  const rows = data.map((s) => {
    const c = change[s.ingredientId] ?? {};
    const offer = s.alternatives.find((a) => a.supplierId === (c.supplierId ?? s.supplierId));
    const base = offer && s.packQty && offer.packQty !== s.packQty ? Math.ceil((s.packs * s.packQty) / offer.packQty) : s.packs;
    const packs = c.packs === undefined ? base : number(c.packs);
    return { s, offer, packs, text: c.packs ?? String(base), on: !!offer && packs > 0 && !off.has(s.ingredientId), cost: offer ? offer.price * packs : 0 };
  });
  const chosen = rows.filter((r) => r.on);
  const set = (id: number, c: { supplierId?: number; packs?: string }) => setChange({ ...change, [id]: { ...change[id], ...c } });
  return (
    <>
      <p className="muted">{t('Based on expected sales, delivery time and how long each ingredient keeps.')}</p>
      <Table rows={rows} id={(r) => r.s.ingredientId} columns={[
        { head: 'Buy', cell: (r) => <input type="checkbox" aria-label={`Buy ${r.s.name}`} disabled={!r.offer} checked={r.on} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(r.s.ingredientId); else n.add(r.s.ingredientId); setOff(n); }} /> },
        { head: 'Ingredient', cell: (r) => <><strong>{r.s.name}</strong> {r.s.urgent && <Tag tone="bad">Today</Tag>}<small className="block">{r.s.reason}{r.s.onOrder > 0 && ` Already ordered: ${qty(r.s.onOrder, r.s.unit)}.`}</small></> },
        { head: 'Supplier', cell: (r) => (r.offer ? <select aria-label={`Supplier for ${r.s.name}`} value={r.offer.supplierId} onChange={(e) => set(r.s.ingredientId, { supplierId: Number(e.target.value), packs: undefined })}>{r.s.alternatives.map((a) => <option key={a.supplierId} value={a.supplierId}>{a.supplier}, {money(a.price)} for {qty(a.packQty, r.s.unit)}</option>)}</select> : <span className="muted">Add a price under Compare prices</span>) },
        { head: 'Packs', right: true, cell: (r) => r.offer && <input className="short" inputMode="decimal" aria-label={`Packs of ${r.s.name}`} value={r.text} onChange={(e) => set(r.s.ingredientId, { packs: e.target.value })} /> },
        { head: 'Cost', right: true, cell: (r) => (r.offer ? money(r.cost) : '') }]} />
      <div className="bar-foot"><strong>{count(chosen.length)} {t('ingredients')}, {rupees(chosen.reduce((s, r) => s + r.cost, 0))}</strong>
        <Button kind="main" disabled={busy || !chosen.length} onClick={() => void run(async () => { const ids = await call('purchases.fromSuggestions', { lines: chosen.map((r) => ({ supplierId: r.offer!.supplierId, ingredientId: r.s.ingredientId, packs: r.packs })) }); toast(`${ids.length} ${ids.length === 1 ? 'order' : 'orders'} created`); onCreated(); })}>Create purchase orders</Button></div>
    </>
  );
}

function Orders({ onOpen }: { onOpen: (id: number | 'new') => void }) {
  const { data, error } = useQuery('purchases.list', {});
  if (!data) return <Loading error={error} />;
  return <><div className="actions"><Button kind="main" onClick={() => onOpen('new')}>New purchase order</Button></div>
    <Table rows={data} id={(r) => r.id} onRow={(r) => onOpen(r.id)} empty="No purchase orders yet." columns={[
      { head: 'No.', cell: (r) => r.id }, { head: 'Supplier', cell: (r) => r.supplier, sort: (r) => r.supplier }, { head: 'Created', cell: (r) => dayLabel(isoDay(new Date(r.created_at))) }, { head: 'Ingredients', right: true, cell: (r) => r.items },
      { head: 'Status', cell: (r) => <Tag tone={STATUS[r.status][1]}>{STATUS[r.status][0]}{r.received_day ? ` ${dayLabel(r.received_day)}` : ''}</Tag> }, { head: 'Total', right: true, cell: (r) => money(r.total), sort: (r) => r.total }]} /></>;
}

interface Line { ingredientId: number; packQty: number; packs: string; price: string }
function NewOrder({ old, onClose }: { old?: PO; onClose: () => void }) {
  const suppliers = useQuery('suppliers.list', {});
  const stock = useQuery('stock.list', {});
  const rates = useQuery('rates.list', {});
  const [supplierId, setSupplier] = useState(old?.supplier_id ?? 0);
  const [lines, setLines] = useState<Line[]>(old?.lines.map((l) => ({ ingredientId: l.ingredient_id, packQty: l.pack_qty, packs: String(l.packs), price: rupeeText(l.price) })) ?? []);
  const edit = (i: number, c: Partial<Line>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...c } : l)));
  const add = (ingredientId: number) => {
    const g = stock.data!.find((x) => x.id === ingredientId)!;
    const r = rates.data?.find((x) => x.ingredient_id === ingredientId && x.supplier_id === supplierId);
    setLines([...lines, { ingredientId, packQty: r?.pack_qty ?? bigUnit(g.unit).factor, packs: '1', price: rupeeText(r?.price) }]);
  };
  return (
    <FormDialog title={old ? `Purchase order ${old.id}` : 'New purchase order'} save="Save draft" wide onClose={onClose} onSave={() => attempt(() => call('purchases.save', { purchaseId: old?.id ?? null, supplierId, lines: lines.map((l) => ({ ingredientId: l.ingredientId, packQty: l.packQty, packs: number(l.packs), price: paise(l.price) })) }))}>
      <Select label="Supplier" value={supplierId || ''} onChange={(e) => setSupplier(Number(e.target.value))} required wide><option value="" disabled>Choose…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      {lines.map((l, i) => { const g = stock.data?.find((x) => x.id === l.ingredientId); const u = bigUnit(g?.unit ?? 'g'); return (
        <div className="po wide" key={l.ingredientId}><strong>{g?.name}</strong>
          <label>Pack size ({u.label})<input inputMode="decimal" defaultValue={l.packQty / u.factor} onChange={(e) => edit(i, { packQty: number(e.target.value) * u.factor })} /></label>
          <label>Packs<input inputMode="decimal" value={l.packs} onChange={(e) => edit(i, { packs: e.target.value })} /></label>
          <label>₹ per pack<input inputMode="decimal" value={l.price} onChange={(e) => edit(i, { price: e.target.value })} /></label>
          <Button kind="quiet" aria-label={`Remove ${g?.name}`} onClick={() => setLines(lines.filter((_, k) => k !== i))}>✕</Button></div>); })}
      <select className="wide" aria-label="Add ingredient" value="" disabled={!supplierId} onChange={(e) => add(Number(e.target.value))}><option value="" disabled>{supplierId ? t('Add an ingredient…') : 'Choose the supplier first'}</option>{stock.data?.filter((g) => !lines.some((l) => l.ingredientId === g.id)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
    </FormDialog>
  );
}

/** Works without clipboard permission, which the app does not grant. */
function copy(text: string): boolean {
  const t = document.createElement('textarea');
  t.value = text;
  (document.querySelector('dialog[open]') ?? document.body).append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
function Order({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: p, error } = useQuery('purchases.get', { purchaseId: id });
  const settings = useQuery('settings.get', {});
  const [step, setStep] = useState<'receive' | 'edit' | 'cancel' | null>(null);
  if (!p) return <Dialog title="Purchase order" onClose={onClose}><Loading error={error} /></Dialog>;
  if (step === 'receive') return <Receive p={p} onClose={() => setStep(null)} />;
  if (step === 'edit') return <NewOrder old={p} onClose={() => setStep(null)} />;
  if (step === 'cancel') return <Confirm title="Cancel this purchase order?" text="Tell the supplier too if you already sent it." action="Cancel order" onClose={() => setStep(null)} onYes={() => attempt(() => call('purchases.setStatus', { purchaseId: id, status: 'cancelled' }))} />;
  const message = `Order for ${settings.data?.restaurantName ?? 'our restaurant'}\n${p.lines.map((l) => `- ${l.name}: ${l.packs} x ${qty(l.pack_qty, l.unit)}`).join('\n')}\nPlease confirm the delivery time. Thank you.`;
  const done = p.status === 'received';
  return (
    <Dialog title={`Purchase order ${p.id}, ${p.supplier}`} onClose={onClose} wide>
      <div className="body"><p><Tag tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Tag> {p.phone && `Phone ${p.phone}`} {p.invoice_no && `Invoice ${p.invoice_no}`}</p>
        <Table rows={p.lines} id={(l) => l.id} columns={[{ head: 'Ingredient', cell: (l) => l.name }, { head: 'Pack', right: true, cell: (l) => qty(l.pack_qty, l.unit) }, { head: 'Packs', right: true, cell: (l) => (done && l.received_packs !== l.packs ? `${l.received_packs} of ${l.packs}` : l.packs) }, { head: 'Price', right: true, cell: (l) => money(done ? l.received_price ?? l.price : l.price) }, { head: 'Cost', right: true, cell: (l) => money((done ? l.received_packs ?? 0 : l.packs) * (done ? l.received_price ?? 0 : l.price)) }]} />
        <p className="right"><strong>Total {money(p.total)}</strong></p></div>
      <footer>{(p.status === 'draft' || p.status === 'ordered') && <Button kind="danger" onClick={() => setStep('cancel')}>Cancel order</Button>}<span className="grow" />
        <Button onClick={() => toast(copy(message) ? 'Copied. Paste it into WhatsApp or SMS.' : 'Copying did not work.')}>Copy message</Button>
        {p.status === 'draft' && <><Button onClick={() => setStep('edit')}>Edit</Button><Button onClick={() => void attempt(() => call('purchases.setStatus', { purchaseId: id, status: 'ordered' }), 'Marked as ordered')}>Mark as ordered</Button></>}
        {(p.status === 'draft' || p.status === 'ordered') && <Button kind="main" onClick={() => setStep('receive')}>Goods arrived</Button>}</footer>
    </Dialog>
  );
}
function Receive({ p, onClose }: { p: PO; onClose: () => void }) {
  const [invoice, setInvoice] = useState('');
  const [lines, setLines] = useState(p.lines.map((l) => ({ lineId: l.id, packs: String(l.packs), price: rupeeText(l.price), expiry: l.shelf_days ? addDays(isoDay(new Date()), l.shelf_days) : '' })));
  const edit = (i: number, c: object) => setLines(lines.map((l, k) => (k === i ? { ...l, ...c } : l)));
  const total = lines.reduce((s, l) => s + number(l.packs) * paise(l.price), 0);
  return (
    <FormDialog title={`Goods from ${p.supplier}`} save="Add to stock" wide onClose={onClose} onSave={() => attempt(() => call('purchases.receive', { purchaseId: p.id, invoiceNo: invoice, lines: lines.map((l) => ({ lineId: l.lineId, packs: number(l.packs), price: paise(l.price), expiry: l.expiry || null })) }), 'Added to stock')}>
      <p className="wide muted">Change what is different from the order. Enter 0 packs for anything that did not come.</p>
      {p.lines.map((l, i) => <div className="po wide" key={l.id}><strong>{l.name}<small className="block">packs of {qty(l.pack_qty, l.unit)}</small></strong>
        <label>Packs<input inputMode="decimal" value={lines[i]!.packs} onChange={(e) => edit(i, { packs: e.target.value })} /></label><label>₹ per pack<input inputMode="decimal" value={lines[i]!.price} onChange={(e) => edit(i, { price: e.target.value })} /></label><label>Use by<input type="date" value={lines[i]!.expiry} onChange={(e) => edit(i, { expiry: e.target.value })} /></label></div>)}
      <Field label="Supplier's invoice number" value={invoice} onChange={(e) => setInvoice(e.target.value)} /><p><strong>Total {money(total)}</strong></p>
    </FormDialog>
  );
}

type Supplier = ResultOf<'suppliers.list'>[number];
function Suppliers() {
  const { data, error } = useQuery('suppliers.list', {});
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  if (!data) return <Loading error={error} />;
  return <><div className="actions"><Button kind="main" onClick={() => setEdit('new')}>Add supplier</Button></div>
    <Table rows={data} id={(r) => r.id} onRow={setEdit} empty="No suppliers yet." columns={[{ head: 'Supplier', cell: (r) => r.name, sort: (r) => r.name }, { head: 'Phone', cell: (r) => r.phone }, { head: 'Delivers in', right: true, cell: (r) => `${r.lead_days} ${r.lead_days === 1 ? 'day' : 'days'}`, sort: (r) => r.lead_days }, { head: 'Last delivery', cell: (r) => (r.last_day ? dayLabel(r.last_day) : '') }, { head: 'Bought in total', right: true, cell: (r) => rupees(r.spent), sort: (r) => r.spent }]} />
    {edit && <SupplierForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}</>;
}
function SupplierForm({ s, onClose }: { s: Supplier | null; onClose: () => void }) {
  const [f, setF] = useState({ name: s?.name ?? '', phone: s?.phone ?? '', gstin: s?.gstin ?? '', address: s?.address ?? '', lead: String(s?.lead_days ?? 1), active: true });
  const on = (k: 'name' | 'phone' | 'gstin' | 'address' | 'lead') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <FormDialog title={s?.name ?? 'Add supplier'} save="Save" onClose={onClose} onSave={() => attempt(() => call('suppliers.save', { id: s?.id ?? null, name: f.name, phone: f.phone, gstin: f.gstin, address: f.address, leadDays: number(f.lead), active: f.active }))}>
      <Field label="Name" value={f.name} onChange={on('name')} required autoFocus /><Field label="Phone" inputMode="tel" value={f.phone} onChange={on('phone')} /><Field label="Days until delivery" inputMode="numeric" value={f.lead} onChange={on('lead')} hint="0 for the same day" /><Field label="GSTIN" value={f.gstin} maxLength={15} onChange={on('gstin')} /><Field label="Address" value={f.address} onChange={on('address')} wide />
      {s && <Check label="In use" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
    </FormDialog>
  );
}

function Prices() {
  const { data, error } = useQuery('rates.list', {});
  const [edit, setEdit] = useState<{ supplierId: number; ingredientId: number; packQty: number; price: number } | 'new' | null>(null);
  if (!data) return <Loading error={error} />;
  const groups = [...Map.groupBy(data, (r) => r.ingredient_id).values()];
  return <><div className="actions"><Button kind="main" onClick={() => setEdit('new')}>Add a price</Button></div>
    {groups.length ? <div className="cards">{groups.map((g) => {
      const u = bigUnit(g[0]!.unit);
      const per = (r: (typeof g)[number]) => (r.price / r.pack_qty) * u.factor;
      const best = per(g[0]!);
      return <Panel key={g[0]!.ingredient_id} title={g[0]!.ingredient}><ul className="lines">{g.map((r, i) => <li key={r.supplier_id}><button type="button" className="link" onClick={() => setEdit({ supplierId: r.supplier_id, ingredientId: r.ingredient_id, packQty: r.pack_qty, price: r.price })}>{r.supplier}</button><span>{money(per(r))} / {u.label} {i === 0 ? g.length > 1 && <Tag tone="good">Cheapest</Tag> : <small>+{Math.round((per(r) / best - 1) * 100)}%</small>}</span></li>)}</ul></Panel>;
    })}</div> : <Empty>Add the price each supplier asks. The app then finds the cheapest and suggests orders.</Empty>}
    {edit && <PriceForm old={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}</>;
}
function PriceForm({ old, onClose }: { old: { supplierId: number; ingredientId: number; packQty: number; price: number } | null; onClose: () => void }) {
  const suppliers = useQuery('suppliers.list', {});
  const stock = useQuery('stock.list', {});
  const [f, setF] = useState({ supplierId: old?.supplierId ?? 0, ingredientId: old?.ingredientId ?? 0, pack: '', price: rupeeText(old?.price) });
  const g = stock.data?.find((x) => x.id === f.ingredientId);
  const u = bigUnit(g?.unit ?? 'g');
  const pack = f.pack || (old ? String(old.packQty / u.factor) : '');
  return (
    <FormDialog title={old ? 'Supplier price' : 'Add a price'} save="Save" onClose={onClose} onSave={() => attempt(() => call('rates.save', { supplierId: f.supplierId, ingredientId: f.ingredientId, packQty: number(pack) * u.factor, price: paise(f.price) }))}
      extra={old && <Button kind="danger" onClick={() => void attempt(() => call('rates.delete', { supplierId: old.supplierId, ingredientId: old.ingredientId })).then((ok) => { if (ok) onClose(); })}>Delete</Button>}>
      <Select label="Supplier" value={f.supplierId || ''} disabled={!!old} required onChange={(e) => setF({ ...f, supplierId: Number(e.target.value) })}><option value="" disabled>Choose…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      <Select label="Ingredient" value={f.ingredientId || ''} disabled={!!old} required onChange={(e) => setF({ ...f, ingredientId: Number(e.target.value) })}><option value="" disabled>Choose…</option>{stock.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      <Field label={`Pack size (${u.label})`} inputMode="decimal" value={pack} onChange={(e) => setF({ ...f, pack: e.target.value })} required /><Field label="Price per pack in ₹" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} required />
    </FormDialog>
  );
}
