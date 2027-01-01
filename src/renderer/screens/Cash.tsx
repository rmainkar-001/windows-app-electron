import { useState } from 'react';
import { dayLabel, EXPENSE_CATEGORIES, money, time } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { attempt, call, paise, useManager, useQuery } from '../api';
import { Button, Dialog, Field, Figure, FormDialog, Loading, Page, Panel, RangePicker, rangeOf, Select, Table, Tag } from '../ui';

type Closed = ResultOf<'cash.close'>;
type Drawer = ResultOf<'cash.list'>['drawers'][number];
const off = (n: number) => (n === 0 ? <Tag tone="good">Exact</Tag> : <Tag tone="bad">{n < 0 ? `${money(-n)} missing` : `${money(n)} too much`}</Tag>);

export function Cash() {
  const manager = useManager();
  const { data: mine, error } = useQuery('cash.mine', {});
  const [opening, setOpening] = useState('');
  const [step, setStep] = useState<'in' | 'out' | 'close' | null>(null);
  const [done, setDone] = useState<Closed | null>(null);
  if (mine === undefined) return <Page title="Cash"><Loading error={error} /></Page>;
  return (
    <Page title="Cash">
      <Panel title="My cash drawer">
        {!mine ? <form className="form" onSubmit={(e) => { e.preventDefault(); void attempt(() => call('cash.open', { opening: paise(opening) }), 'Drawer opened').then((ok) => { if (ok) setOpening(''); }); }}>
          <p className="wide muted">Count the cash before you start. At the end of your shift, count again and the app shows the difference.</p>
          <Field label="Cash in the drawer now, in ₹" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} required /><div className="end"><Button kind="main" type="submit">Open drawer</Button></div>
        </form> : <>
          <div className="figures"><Figure label="Opened" value={time(mine.opened_at)} note={dayLabel(mine.day)} /><Figure label="Cash at the start" value={money(mine.opening)} />{mine.expected !== null && <Figure label="Should be there now" value={money(mine.expected)} />}</div>
          {mine.moves.length > 0 && <ul className="lines">{mine.moves.map((m, i) => <li key={i}><span>{time(m.at)}, {m.reason}</span><span>{m.kind === 'out' ? '-' : ''}{money(m.amount)}</span></li>)}</ul>}
          <div className="actions"><Button onClick={() => setStep('in')}>Put cash in</Button><Button onClick={() => setStep('out')}>Take cash out</Button><Button kind="main" onClick={() => setStep('close')}>Count and close</Button></div></>}
      </Panel>
      {manager && <History />}
      {(step === 'in' || step === 'out') && <Move kind={step} manager={manager} onClose={() => setStep(null)} />}
      {step === 'close' && <Close drawer={null} onDone={setDone} onClose={() => setStep(null)} />}
      {done && <Dialog title="Drawer closed" onClose={() => setDone(null)}><div className="body"><ul className="lines"><li><span>Should be there</span><span>{money(done.expected)}</span></li><li><span>You counted</span><span>{money(done.counted)}</span></li><li className="strong"><span>Difference</span><span>{off(done.difference)}</span></li></ul></div></Dialog>}
    </Page>
  );
}

function Move({ kind, manager, onClose }: { kind: 'in' | 'out'; manager: boolean; onClose: () => void }) {
  const [f, setF] = useState({ amount: '', reason: '', category: '' });
  return (
    <FormDialog title={kind === 'in' ? 'Put cash in' : 'Take cash out'} save="Save" onClose={onClose} onSave={() => attempt(() => call('cash.move', { kind, amount: paise(f.amount), reason: f.reason, category: (f.category || null) as null }))}>
      <Field label="Amount in ₹" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required autoFocus />
      <Field label="What for" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required minLength={2} maxLength={120} placeholder={kind === 'in' ? 'Change from the bank' : 'Taken to the bank'} />
      {kind === 'out' && <Select label="Is it a business expense?" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} hint={manager ? 'Then it also shows under Reports > Expenses' : undefined}><option value="">No, only moved</option>{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</Select>}
    </FormDialog>
  );
}

function Close({ drawer, onDone, onClose }: { drawer: Drawer | null; onDone?: (r: Closed) => void; onClose: () => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  return (
    <FormDialog title={drawer ? `Close the drawer of ${drawer.name}` : 'Count and close'} save="Close drawer" onClose={onClose} onSave={() => attempt(async () => { const r = await call('cash.close', { drawerId: drawer?.id ?? null, counted: paise(counted), note }); onDone?.(r); })}>
      <Field label="Cash you counted, in ₹" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} required autoFocus /><Field label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
    </FormDialog>
  );
}

function History() {
  const [range, setRange] = useState(rangeOf('today'));
  const { data, error } = useQuery('cash.list', range);
  const [open, setOpen] = useState<Drawer | null>(null);
  const [close, setClose] = useState<Drawer | null>(null);
  return <>
    <div className="filters"><h2>All drawers</h2><span className="grow" /><RangePicker value={range} onChange={setRange} /></div>
    {!data ? <Loading error={error} /> : <>
      <Table rows={data.drawers} id={(r) => r.id} onRow={setOpen} empty="No cash drawer was opened in this period." columns={[{ head: 'Who', cell: (r) => r.name }, { head: 'Opened', cell: (r) => `${dayLabel(r.day)}, ${time(r.opened_at)}` }, { head: 'Closed', cell: (r) => (r.closed_at ? time(r.closed_at) : <Tag tone="warn">Open now</Tag>) },
        { head: 'Should be there', right: true, cell: (r) => money(r.expected) }, { head: 'Counted', right: true, cell: (r) => (r.counted === null ? '' : money(r.counted)) }, { head: 'Difference', right: true, cell: (r) => (r.counted === null ? '' : off(r.counted - r.expected)) }]} />
      {data.outside !== 0 && <p className="muted">Cash without an open drawer in this period: <b>{money(data.outside)}</b>. Nobody has counted this money in the app.</p>}</>}
    {open && <Dialog title={`Cash drawer of ${open.name}`} onClose={() => setOpen(null)}><div className="body"><ul className="lines"><li><span>Cash at the start</span><span>{money(open.opening)}</span></li><li><span>Cash from {open.bills} bills</span><span>{money(open.received)}</span></li>{open.collected > 0 && <li><span>Udhaar received</span><span>{money(open.collected)}</span></li>}<li><span>Put in</span><span>{money(open.put_in)}</span></li><li><span>Given back to customers</span><span>-{money(open.refunded)}</span></li><li><span>Taken out</span><span>-{money(open.taken_out)}</span></li><li className="strong"><span>Should be there</span><span>{money(open.expected)}</span></li>{open.counted !== null && <li><span>Counted by {open.closed_by}</span><span>{money(open.counted)}</span></li>}</ul>
      {open.moves.map((m, i) => <p key={i} className="muted">{time(m.at)}, {m.kind === 'in' ? 'in' : 'out'} {money(m.amount)}: {m.reason}</p>)}{open.note && <p>Note: {open.note}</p>}</div>
      {!open.closed_at && <footer><span className="grow" /><Button onClick={() => { setClose(open); setOpen(null); }}>Count and close</Button></footer>}</Dialog>}
    {close && <Close drawer={close} onClose={() => setClose(null)} />}
  </>;
}
