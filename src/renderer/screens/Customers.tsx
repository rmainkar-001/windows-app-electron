import { useState } from 'react';
import { createPortal } from 'react-dom';
import { addDays, count, dayLabel, METHODS, money, percent, rupees, time } from '../../shared/format';
import type { ParamsOf, ResultOf } from '../../shared/types';
import { ApiError, ask, attempt, call, paise, rupeeText, toast, useManager, useQuery, useStore, useUser } from '../api';
import { BarChart, Button, Check, csv, Dialog, Empty, Field, Figure, FormDialog, Loading, Page, Panel, RangePicker, rangeOf, Select, Table, Tabs, Tag } from '../ui';

type Details = ResultOf<'customers.get'>;
type Row = ResultOf<'customers.search'>['rows'][number];
type Ledger = ResultOf<'credit.ledger'>;
const today = () => rangeOf('today').from;
const owes = (n: number) => (n > 0 ? money(n) : n < 0 ? <Tag tone="good">You owe {money(-n)}</Tag> : '');
const KIND: Record<Ledger['rows'][number]['kind'], string> = { opening: 'Opening balance', debit: 'Correction, owes more', credit: 'Correction, owes less', sale: 'Bill', payment: 'Paid with the bill', cancelled: 'Bill cancelled', return: 'Goods returned', refund: 'Money given back', collection: 'Payment received', reversal: 'Receipt cancelled', payout: 'Paid out' };

export function Customers({ start }: { start?: string }) {
  const manager = useManager();
  const [tab, setTab] = useState<'list' | 'udhaar' | 'received'>(manager && start === 'udhaar' ? 'udhaar' : 'list');
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Page title="Customers" actions={manager && <Tabs label="Show" value={tab} options={{ list: 'All customers', udhaar: 'Udhaar', received: 'Payments received' }} onChange={setTab} />}>
      {tab === 'list' && <List onOpen={setOpen} />}{tab === 'udhaar' && <Udhaar onOpen={setOpen} />}{tab === 'received' && <Received />}
      {open !== null && <Customer id={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function List({ onOpen }: { onOpen: (id: number) => void }) {
  const manager = useManager();
  const [text, setText] = useState('');
  const [owing, setOwing] = useState(false);
  const [inactive, setInactive] = useState(false);
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState<Row | null>(null);
  const { data, error } = useQuery('customers.search', { text, inactive, owing, offset });
  return <>
    <div className="filters"><input type="search" aria-label="Search customers" placeholder="Name, phone, group or GSTIN" value={text} maxLength={80} autoFocus onChange={(e) => { setText(e.target.value); setOffset(0); }} />
      <Check label="Only with udhaar" checked={owing} onChange={(e) => { setOwing(e.target.checked); setOffset(0); }} />{manager && <Check label="Also show hidden" checked={inactive} onChange={(e) => { setInactive(e.target.checked); setOffset(0); }} />}<span className="grow" /><Button kind="main" onClick={() => setEdit(true)}>Add customer</Button></div>
    {!data ? <Loading error={error} /> : <>
      <Table rows={data.rows} id={(r) => r.id} onRow={manager ? (r) => onOpen(r.id) : undefined} empty={text || owing ? 'No customer matches.' : 'No customers yet. You only need them for udhaar, special prices and business bills.'} columns={[
        { head: 'Customer', cell: (r) => <>{r.name}{!r.active && <> <Tag>Hidden</Tag></>}<small className="block">{[r.phone, r.grp].filter(Boolean).join(', ')}</small></> }, { head: 'Owes', right: true, cell: (r) => owes(r.balance) }, { head: 'Limit', right: true, cell: (r) => money(r.credit_limit) },
        { head: 'Still possible', right: true, cell: (r) => money(Math.max(r.credit_limit - r.balance, 0)) }, { head: 'Actions', cell: (r) => r.balance > 0 && <Button onClick={(e) => { e.stopPropagation(); setPay(r); }}>Take payment</Button> }]} />
      {data.total > 50 && <div className="pager"><Button disabled={!offset} onClick={() => setOffset(offset - 50)}>Back</Button><span>{count(offset + 1)} to {count(Math.min(offset + 50, data.total))} of {count(data.total)}</span><Button disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>Next</Button></div>}</>}
    {edit && <CustomerForm x={null} onClose={() => setEdit(false)} />}
    {pay && <Collect id={pay.id} onClose={() => setPay(null)} />}
  </>;
}

/** Also opened from a bill, with the name or phone that was typed there. */
export function CustomerForm({ x, typed = '', onClose, onSaved }: { x: Details | null; typed?: string; onClose: () => void; onSaved?: (id: number) => Promise<unknown> }) {
  const owner = useUser().role === 'owner';
  const manager = useManager();
  const groups = useQuery('customers.groups', {});
  const settings = useQuery('settings.get', {});
  const digits = /^[\d\s+-]{5,}$/.test(typed);
  const [f, setF] = useState({ name: x?.name ?? (digits ? '' : typed), phone: x?.phone ?? (digits ? typed : ''), email: x?.email ?? '', address: x?.address ?? '', gstin: x?.gstin ?? '', kind: x?.kind ?? 'person', grp: x?.grp ?? '', note: x?.note ?? '', active: x ? x.active === 1 : true, limit: x ? rupeeText(x.credit_limit) : '', opening: '' });
  const on = (k: Exclude<keyof typeof f, 'active' | 'kind'>) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const save = () => attempt(async () => {
    const id = await call('customers.save', { id: x?.id ?? null, name: f.name, phone: f.phone, email: f.email, address: f.address, gstin: f.gstin, kind: f.kind, grp: f.grp, note: f.note, active: f.active, creditLimit: owner && f.limit.trim() ? paise(f.limit) : null, opening: !x && f.opening.trim() ? paise(f.opening) : null });
    await onSaved?.(id);
  }, 'Customer saved');
  return (
    <FormDialog title={x ? x.name : 'Add customer'} save="Save" wide onClose={onClose} onSave={save}>
      <Field label="Name" {...on('name')} required maxLength={80} /><Field label="Phone" inputMode="tel" {...on('phone')} maxLength={20} />
      {owner ? <Field label="Udhaar limit in ₹" inputMode="decimal" {...on('limit')} placeholder={settings.data ? rupeeText(settings.data.creditLimit) || '0' : ''} hint="0 means no udhaar" /> : <p className="muted">Only the owner sets the udhaar limit.</p>}
      {!x && manager ? <Field label="Old balance in ₹" inputMode="decimal" {...on('opening')} hint="What this customer owes you already, from your notebook" /> : <span />}
      <Select label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'person' })}><option value="person">Person</option><option value="business">Business</option></Select>
      <Field label="Group" {...on('grp')} list="groups" maxLength={40} placeholder="Wholesale, regular" /><datalist id="groups">{groups.data?.map((g) => <option key={g} value={g} />)}</datalist>
      <Field label="GSTIN" {...on('gstin')} maxLength={15} hint="Only for a business" /><Field label="Email" type="email" {...on('email')} maxLength={120} />
      <Field label="Address" {...on('address')} maxLength={200} wide /><Field label="Note" {...on('note')} maxLength={200} wide />
      {x && manager && <Check label="Show this customer in lists" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
    </FormDialog>
  );
}

export function Collect({ id, onClose }: { id: number; onClose: () => void }) {
  const manager = useManager();
  const device = useStore((s) => s.device)!;
  const { data: x } = useQuery('credit.info', { customerId: id });
  const [f, setF] = useState({ amount: '', method: 'cash', reference: '', note: '', day: today(), again: false });
  const [twice, setTwice] = useState(false);
  const [done, setDone] = useState<ResultOf<'credit.collect'> | null>(null);
  const on = (k: 'amount' | 'reference' | 'note' | 'day') => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const print = (receiptId: number) => attempt(() => ask(window.api.printReceipt(receiptId)));
  if (!x) return null;
  if (done) return (
    <Dialog title="Payment saved" onClose={onClose}><div className="body"><ul className="lines"><li><span>{done.customer}, {done.no}</span><span>{money(done.amount)}</span></li><li className="strong"><span>{done.balance >= 0 ? 'Still owes' : 'You owe'}</span><span>{money(Math.abs(done.balance))}</span></li></ul></div>
      <footer><span className="grow" /><Button onClick={() => void print(done.id)}>Print receipt</Button><Button kind="main" onClick={onClose}>Done</Button></footer></Dialog>);
  const save = async () => {
    await attempt(async () => {
      try {
        const r = await call('credit.collect', { customerId: id, amount: paise(f.amount), method: f.method as 'cash', reference: f.reference, note: f.note, day: f.day === today() ? null : f.day, again: f.again });
        setDone(r);
        if (device.printBill && device.receiptPrinter) void print(r.id);
      } catch (e) { if (e instanceof ApiError && /another payment/.test(e.message)) setTwice(true); throw e; }
    });
    return false; // the dialog stays, to show the receipt
  };
  return (
    <FormDialog title={`Payment from ${x.name}`} save="Save payment" onClose={onClose} onSave={save}>
      <p className="wide">Owes <b>{money(x.balance)}</b>{x.overdue > 0 && <>, <span className="error">{money(x.overdue)} is overdue</span></>}. <Button onClick={() => setF({ ...f, amount: rupeeText(x.balance) })}>All of it</Button></p>
      <Field label="Amount in ₹" inputMode="decimal" {...on('amount')} required autoFocus />
      <Select label="Paid by" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{(['cash', 'upi', 'card', 'bank'] as const).map((m) => <option key={m} value={m}>{METHODS[m]}</option>)}</Select>
      {f.method !== 'cash' && <Field label="Reference number" {...on('reference')} maxLength={60} hint="From the bank or UPI app. Check that the money arrived." />}
      {manager && <Field label="Date" type="date" max={today()} {...on('day')} required />}<Field label="Note" {...on('note')} maxLength={120} />
      {twice && <Check label="This is another payment" checked={f.again} onChange={(e) => setF({ ...f, again: e.target.checked })} />}
    </FormDialog>
  );
}

const TABS = { account: 'Account', bills: 'Bills', prices: 'Special prices', reminders: 'Reminders' };
function Customer({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: fresh, error } = useQuery('customers.get', { customerId: id });
  const [kept, setKept] = useState<Details | null>(null);
  if (fresh && fresh !== kept) setKept(fresh);
  const x = fresh ?? kept;
  const [tab, setTab] = useState<keyof typeof TABS>('account');
  const [step, setStep] = useState<'edit' | 'pay' | 'adjust' | 'payout' | null>(null);
  if (!x) return <Dialog title="Customer" onClose={onClose}><Loading error={error} /></Dialog>;
  if (step === 'edit') return <CustomerForm x={x} onClose={() => setStep(null)} />;
  if (step === 'pay') return <Collect id={id} onClose={() => setStep(null)} />;
  if (step === 'adjust') return <Adjust x={x} onClose={() => setStep(null)} />;
  if (step === 'payout') return <PayOut x={x} onClose={() => setStep(null)} />;
  const remove = () => attempt(async () => { const r = await call('customers.remove', { customerId: id }); toast(r.deleted ? 'Customer deleted' : 'Customer hidden. The bills are kept.'); onClose(); });
  return (
    <Dialog title={x.name} wide onClose={onClose}>
      <div className="body customer">
        <p className="muted">{[x.phone, x.email, x.address, x.gstin && `GSTIN ${x.gstin}`, x.grp].filter(Boolean).join(', ') || 'No contact details yet.'}{x.note && <span className="block">{x.note}</span>}</p>
        <div className="figures"><Figure label={x.balance < 0 ? 'You owe' : 'Owes now'} value={money(Math.abs(x.balance))} bad={x.balance > x.credit_limit} note={x.balance > x.credit_limit ? 'above the limit' : undefined} /><Figure label="Udhaar limit" value={money(x.credit_limit)} note={`${money(Math.max(x.credit_limit - x.balance, 0))} still possible`} /><Figure label="Bought" value={money(x.bought)} note={x.returned ? `${money(x.returned)} returned` : undefined} /><Figure label="Paid" value={money(x.paid)} /></div>
        <Tabs label="Show" value={tab} options={TABS} onChange={setTab} />
        {tab === 'account' && <Account id={id} name={x.name} />}{tab === 'bills' && <BillList x={x} />}{tab === 'prices' && <Prices x={x} />}{tab === 'reminders' && <Reminders x={x} />}
      </div>
      <footer><Button onClick={() => setStep('edit')}>Change details</Button><Button onClick={() => setStep('adjust')}>Correct balance</Button>{x.balance === 0 && x.active === 1 && <Button kind="danger" onClick={() => void remove()}>Remove</Button>}<span className="grow" />{x.balance < 0 && <Button kind="main" onClick={() => setStep('payout')}>Give money back</Button>}{x.balance > 0 && <Button kind="main" onClick={() => setStep('pay')}>Take payment</Button>}</footer>
    </Dialog>
  );
}

function Account({ id, name }: { id: number; name: string }) {
  const [range, setRange] = useState({ from: addDays(today(), -90), to: today() });
  const { data: l, error } = useQuery('credit.ledger', { customerId: id, ...range });
  const saved = (p: string | null) => { if (p) toast('Saved'); };
  const excel = () => attempt(async () => saved(await ask(window.api.saveFile(`Statement ${name} ${range.from} to ${range.to}`, csv(['Date', 'Number', 'Type', 'Description', 'Debit', 'Credit', 'Balance'], [
    [range.from, '', 'Balance before', '', '', '', l!.opening / 100], ...l!.rows.map((r) => [r.day, r.no, KIND[r.kind], [r.text, r.method && METHODS[r.method]].filter(Boolean).join(', '), r.debit / 100 || '', r.credit / 100 || '', r.balance / 100]), [range.to, '', 'Balance at the end', '', '', '', l!.closing / 100]])))));
  return <>
    <div className="filters"><Field label="From" type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /><Field label="To" type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /><span className="grow" />
      <Button disabled={!l} onClick={() => void attempt(async () => saved(await ask(window.api.saveStatement({ customerId: id, ...range }))))}>Save as PDF</Button><Button disabled={!l} onClick={() => void attempt(() => ask(window.api.printStatement({ customerId: id, ...range })))}>Print</Button><Button disabled={!l} onClick={() => void excel()}>Save for Excel</Button></div>
    {!l ? <Loading error={error} /> : <>
      <div className="scroll"><table className="data ledger"><thead><tr><th>Date</th><th>Number</th><th>What</th><th className="right">Debit</th><th className="right">Credit</th><th className="right">Balance</th></tr></thead><tbody>
        <tr><td>{dayLabel(range.from)}</td><td /><td>Balance before</td><td /><td /><td className="right">{money(l.opening)}</td></tr>
        {l.rows.map((r, i) => <tr key={i}><td>{dayLabel(r.day)}</td><td>{r.no}</td><td>{KIND[r.kind]}{r.method && `, ${METHODS[r.method]}`}{r.text && r.kind !== 'opening' && <small className="block">{r.text}</small>}</td><td className="right">{r.debit ? money(r.debit) : ''}</td><td className="right">{r.credit ? money(r.credit) : ''}</td><td className="right">{money(r.balance)}</td></tr>)}
        <tr className="strong"><td>{dayLabel(range.to)}</td><td /><td>Balance at the end</td><td /><td /><td className="right">{money(l.closing)}</td></tr></tbody></table></div>
      {l.dues.length > 0 && <><h3>Still to be paid</h3><ul className="lines">{l.dues.map((d, i) => <li key={i}><span>{d.no}, due {dayLabel(d.due)} {d.due < today() && <Tag tone="bad">Overdue</Tag>}</span><span>{money(d.left)}</span></li>)}</ul></>}</>}
  </>;
}
const BillList = ({ x }: { x: Details }) => <Table rows={x.bills} id={(b) => b.id} empty="No bills yet." columns={[{ head: 'Bill', cell: (b) => b.bill_no }, { head: 'Date', cell: (b) => dayLabel(b.day) }, { head: 'Total', right: true, cell: (b) => money(b.total) }, { head: 'Udhaar', right: true, cell: (b) => (b.credit ? money(b.credit) : '') }, { head: 'Returned', right: true, cell: (b) => (b.returned ? money(b.returned) : '') },
  { head: 'Still open', right: true, cell: (b) => (b.status === 'void' ? <Tag tone="bad">Cancelled</Tag> : b.left ? money(b.left) : '') }, { head: 'Due', cell: (b) => (b.left && b.due_day ? <>{dayLabel(b.due_day)} {b.due_day < today() && <Tag tone="bad">Overdue</Tag>}</> : '') }]} />;

function Prices({ x }: { x: Details }) {
  const [text, setText] = useState('');
  const [pick, setPick] = useState<{ id: number; name: string; price: number } | null>(null);
  const [price, setPrice] = useState('');
  const found = useQuery('customers.items', text.trim() ? { text: text.trim() } : null);
  const save = (itemId: number, value: number | null) => attempt(() => call('customers.setPrice', { customerId: x.id, itemId, price: value }), value === null ? 'Normal price again' : 'Price saved');
  return <>
    <p className="muted">These prices are used when this customer is chosen on a bill. Loose goods: price per kg or litre.</p>
    {pick ? <form className="filters" onSubmit={(e) => { e.preventDefault(); void save(pick.id, paise(price)).then((ok) => { if (ok) { setPick(null); setPrice(''); setText(''); } }); }}><b>{pick.name}</b><span className="muted">normally {money(pick.price)}</span><input aria-label="Special price in ₹" inputMode="decimal" placeholder="Special price in ₹" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus required /><Button kind="main" type="submit">Save price</Button><Button onClick={() => setPick(null)}>Back</Button></form>
      : <div className="filters"><input type="search" aria-label="Find a product for a special price" placeholder="Find a product" value={text} onChange={(e) => setText(e.target.value)} />{text && found.data?.slice(0, 6).map((i) => <Button key={i.id} onClick={() => setPick(i)}>{i.name}, {money(i.price)}</Button>)}</div>}
    <Table rows={x.prices} id={(p) => p.item_id} empty="No special prices." columns={[{ head: 'Product', cell: (p) => p.name }, { head: 'Normal price', right: true, cell: (p) => money(p.list) }, { head: 'Price for this customer', right: true, cell: (p) => <>{money(p.price)} <small>{percent(p.price / Math.max(p.list, 1) - 1)}</small></> }, { head: 'Actions', cell: (p) => <Button kind="quiet" onClick={() => void save(p.item_id, null)}>Remove</Button> }]} /></>;
}

function Reminders({ x }: { x: Details }) {
  const [note, setNote] = useState('');
  const [next, setNext] = useState('');
  return <>
    <form className="form" onSubmit={(e) => { e.preventDefault(); void attempt(() => call('customers.followUp', { customerId: x.id, note, nextDay: next || null }), 'Saved').then((ok) => { if (ok) { setNote(''); setNext(''); } }); }}>
      <Field label="What was said" value={note} onChange={(e) => setNote(e.target.value)} required minLength={2} maxLength={200} placeholder="Called. Will pay on Monday" /><Field label="Remind me again on" type="date" min={today()} value={next} onChange={(e) => setNext(e.target.value)} hint="Shows on the Today screen. Empty: no reminder" /><div><Button kind="main" type="submit">Save</Button></div></form>
    {x.next_follow_up && <p>Next reminder: <b>{dayLabel(x.next_follow_up)}</b></p>}
    {x.followUps.length ? <ul className="lines">{x.followUps.map((r) => <li key={r.id}><span>{r.note}<small className="block">{dayLabel(r.day)}, {time(r.at)}, {r.staff}</small></span><span>{r.next_day && `again ${dayLabel(r.next_day)}`}</span></li>)}</ul> : <Empty>No notes yet.</Empty>}</>;
}

function Adjust({ x, onClose }: { x: Details; onClose: () => void }) {
  const [f, setF] = useState({ kind: 'credit' as ParamsOf<'credit.adjust'>['kind'], amount: '', note: '' });
  return <FormDialog title={`Correct the balance of ${x.name}`} save="Save correction" onClose={onClose} onSave={() => attempt(() => call('credit.adjust', { customerId: x.id, kind: f.kind, amount: paise(f.amount), note: f.note }), 'Saved')}>
    <p className="wide muted">Only for mistakes and waived amounts. For money you received, use Take payment. This changes no sales figures.</p>
    <Select label="Change" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'credit' })}><option value="credit">Owes less</option><option value="debit">Owes more</option></Select><Field label="Amount in ₹" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /><Field label="Reason" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} required minLength={3} maxLength={120} wide /></FormDialog>;
}
function PayOut({ x, onClose }: { x: Details; onClose: () => void }) {
  const [f, setF] = useState({ amount: rupeeText(-x.balance), method: 'cash', note: '' });
  return <FormDialog title={`Give money to ${x.name}`} save="Save" onClose={onClose} onSave={() => attempt(() => call('credit.payOut', { customerId: x.id, amount: paise(f.amount), method: f.method as 'cash', note: f.note }), 'Saved')}>
    <Field label="Amount in ₹" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /><Select label="Paid by" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{(['cash', 'upi', 'card', 'bank'] as const).map((m) => <option key={m} value={m}>{METHODS[m]}</option>)}</Select><Field label="Reason" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} required minLength={3} maxLength={120} wide /></FormDialog>;
}

function Udhaar({ onOpen }: { onOpen: (id: number) => void }) {
  const { data: r, error } = useQuery('credit.report', {});
  const [pay, setPay] = useState<number | null>(null);
  if (!r) return <Loading error={error} />;
  const excel = () => attempt(async () => { if (await ask(window.api.saveFile(`Udhaar ${today()}`, csv(['Customer', 'Phone', 'Owes', 'Overdue', 'Days late', 'Limit'], r.rows.map((x) => [x.name, x.phone, x.balance / 100, x.overdue / 100, x.days, x.credit_limit / 100]))))) toast('Saved'); });
  return <>
    <div className="figures"><Figure label="Customers owe you" value={money(r.outstanding)} note={`${count(r.rows.length)} ${r.rows.length === 1 ? 'customer' : 'customers'}`} /><Figure label="Overdue" value={money(r.overdue)} bad={r.overdue > 0} /><Figure label="Near or above the limit" value={count(r.rows.filter((x) => x.near).length)} />{r.weOwe > 0 && <Figure label="You owe customers" value={money(r.weOwe)} />}</div>
    {r.followUps.length > 0 && <Panel title="Ask these customers today"><ul className="todo">{r.followUps.map((x) => <li key={x.id}><button type="button" onClick={() => onOpen(x.id)}>{x.name}{x.phone && `, ${x.phone}`}: {money(x.balance)}</button></li>)}</ul></Panel>}
    {r.outstanding > 0 && <Panel title="How late it is"><ul className="lines"><li><span>Not due yet</span><span>{money(r.age.notDue)}</span></li><li><span>1 to 30 days late</span><span>{money(r.age.to30)}</span></li><li><span>31 to 60 days late</span><span>{money(r.age.to60)}</span></li><li><span>More than 60 days late</span><span>{money(r.age.older)}</span></li></ul></Panel>}
    <div className="filters"><h2>Who owes</h2><span className="grow" /><Button disabled={!r.rows.length} onClick={() => void excel()}>Save for Excel</Button></div>
    <Table rows={r.rows} id={(x) => x.id} onRow={(x) => onOpen(x.id)} empty="Nobody owes you money." columns={[{ head: 'Customer', cell: (x) => <>{x.name}<small className="block">{x.phone}</small></>, sort: (x) => x.name }, { head: 'Owes', right: true, cell: (x) => money(x.balance), sort: (x) => x.balance }, { head: 'Overdue', right: true, cell: (x) => x.overdue > 0 && <>{money(x.overdue)}<small className="block">{x.days} days</small></>, sort: (x) => x.overdue },
      { head: 'Limit', right: true, cell: (x) => <>{money(x.credit_limit)} {x.over ? <Tag tone="bad">Above</Tag> : x.near && <Tag tone="warn">Near</Tag>}</> }, { head: 'Actions', cell: (x) => <Button onClick={(e) => { e.stopPropagation(); setPay(x.id); }}>Take payment</Button> }]} />
    {pay !== null && <Collect id={pay} onClose={() => setPay(null)} />}
  </>;
}

function Received() {
  const [range, setRange] = useState(rangeOf('days30'));
  const { data: r, error } = useQuery('credit.collections', range);
  const [cancel, setCancel] = useState<ResultOf<'credit.collections'>['rows'][number] | null>(null);
  const [reason, setReason] = useState('');
  return <>
    <RangePicker value={range} onChange={setRange} />
    {!r ? <Loading error={error} /> : <>
      <div className="figures"><Figure label="Received for udhaar" value={money(r.total)} />{r.byMethod.map((m) => <Figure key={m.method} label={METHODS[m.method]} value={money(m.amount)} />)}</div>
      {r.byDay.length > 1 && <Panel title={r.byMonth.length > 2 ? 'By month' : 'By day'}><BarChart label="Received" format={rupees} bars={(r.byMonth.length > 2 ? r.byMonth.map((m) => ({ key: m.month, label: m.month, value: m.amount, tip: `${m.month}: ${rupees(m.amount)}` })) : r.byDay.map((d) => ({ key: d.day, label: dayLabel(d.day).replace(/^\w+, /, ''), value: d.amount, tip: `${dayLabel(d.day)}: ${rupees(d.amount)}` }))).reverse()} /></Panel>}
      <Table rows={r.rows} id={(x) => x.id} empty="No payments for udhaar in this period." columns={[{ head: 'Receipt', cell: (x) => x.no }, { head: 'When', cell: (x) => dayLabel(x.day) }, { head: 'Customer', cell: (x) => x.customer }, { head: 'Paid by', cell: (x) => <>{METHODS[x.method]}<small className="block">{[x.reference, x.note].filter(Boolean).join(', ')}</small></> }, { head: 'Amount', right: true, cell: (x) => money(x.amount) },
        { head: 'Actions', cell: (x) => (x.amount < 0 ? <Tag>{x.reverses ? 'Cancellation' : 'Paid out'}</Tag> : x.reversed ? <Tag tone="bad">Cancelled</Tag> : <><Button onClick={() => void attempt(() => ask(window.api.printReceipt(x.id)))}>Print</Button> <Button kind="quiet" onClick={() => { setReason(''); setCancel(x); }}>Cancel</Button></>) }]} /></>}
    {cancel && <FormDialog title={`Cancel receipt ${cancel.no}`} save="Cancel receipt" onClose={() => setCancel(null)} onSave={() => attempt(() => call('credit.reverse', { receiptId: cancel.id, reason }), 'Receipt cancelled')}><p className="wide">{cancel.customer} will owe {money(cancel.amount)} more. The receipt stays in the list.</p><Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={120} wide autoFocus /></FormDialog>}
  </>;
}

/** Finds and links a saved customer on a bill, or adds a new one. */
export function PickCustomer({ orderId, onDone }: { orderId: number; onDone?: () => void }) {
  const [text, setText] = useState('');
  const [add, setAdd] = useState(false);
  const found = useQuery('customers.search', text.trim() ? { text, inactive: false, owing: false, offset: 0 } : null);
  const link = (customerId: number) => attempt(() => call('orders.setCustomer', { orderId, customerId })).then((ok) => { if (ok) onDone?.(); });
  return <div className="wide pick">
    <input type="search" aria-label="Find a saved customer" placeholder="Find a saved customer by name or phone" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const r = found.data?.rows; if (r?.length === 1) void link(r[0]!.id); } }} />
    {text.trim() && found.data && <ul>{found.data.rows.slice(0, 6).map((r) => <li key={r.id}><button type="button" onClick={() => void link(r.id)}><span>{r.name}<small>{r.phone}</small></span><span>{r.balance > 0 && `owes ${money(r.balance)}`}</span></button></li>)}<li><button type="button" onClick={() => setAdd(true)}><span>Add "{text.trim()}" as a new customer</span></button></li></ul>}
    {/* The bill dialog can be a form itself. Saving the customer must not submit that one too. */}
    {add && <div onSubmit={(e) => e.stopPropagation()}>{createPortal(<CustomerForm x={null} typed={text.trim()} onClose={() => setAdd(false)} onSaved={async (id) => { await call('orders.setCustomer', { orderId, customerId: id }); onDone?.(); }} />, document.body)}</div>}
  </div>;
}
