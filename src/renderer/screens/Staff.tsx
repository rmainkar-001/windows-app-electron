import { useState } from 'react';
import { addDays, clock, count, dayLabel, money, rupees, time, toDate } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { attempt, call, paise, rupeeText, toast, useManager, useQuery, useUser } from '../api';
import { Button, Check, Field, FormDialog, Loading, Page, RangePicker, rangeOf, Select, Table, Tabs, Tag } from '../ui';

const TABS = { today: 'Attendance', shifts: 'Shifts', work: 'Hours and sales', people: 'People' };
type Tab = keyof typeof TABS;
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h! * 60 + m!; };
const toTime = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function Staff() {
  const manager = useManager();
  const [tab, setTab] = useState<Tab>('today');
  const shown = manager ? TABS : { today: TABS.today, shifts: TABS.shifts } as Record<Tab, string>;
  return (
    <Page title="Staff" actions={<Tabs label="Show" value={tab} options={shown} onChange={setTab} />}>
      {tab === 'today' && <Attendance />}{tab === 'shifts' && <Shifts />}{tab === 'work' && <Work />}{tab === 'people' && <People />}
    </Page>
  );
}

type Day = ResultOf<'attendance.day'>[number];
function Attendance() {
  const today = rangeOf('today').from;
  const [day, setDay] = useState(today);
  const { data, error } = useQuery('attendance.day', { day });
  const [pin, setPin] = useState<Day | null>(null);
  const [edit, setEdit] = useState<{ person: Day; entry: Day['times'][number] | null } | null>(null);
  const manager = useManager();
  const me = useUser();
  const clockIt = (staffId: number, code: string | null) => attempt(async () => { const r = await call('attendance.clock', { staffId, pin: code }); toast(`${r.name} clocked ${r.in ? 'in' : 'out'}`); });
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="filters"><input type="date" aria-label="Day" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />{data.filter((p) => p.open_id).length} clocked in now</div>
      <Table rows={data} id={(r) => r.id} columns={[
        { head: 'Name', cell: (r) => <><strong>{r.name}</strong><small className="block">{r.job}</small></> }, { head: 'Shift', cell: (r) => (r.start_min === null ? '' : `${clock(r.start_min)} to ${clock(r.end_min!)}`) },
        { head: 'Worked', cell: (r) => r.times.map((t) => { const text = `${time(t.in_at)} to ${t.out_at ? time(t.out_at) : 'now'}`; return manager ? <button type="button" key={t.id} className="link block" onClick={() => setEdit({ person: r, entry: t })}>{text}</button> : <span key={t.id} className="block">{text}</span>; }) },
        { head: 'Actions', cell: (r) => <span className="actions">{day === today && <Button kind={r.open_id ? 'plain' : 'main'} onClick={() => (manager || r.id === me.id ? void clockIt(r.id, null) : setPin(r))}>{r.open_id ? 'Clock out' : 'Clock in'}</Button>}{manager && <Button onClick={() => setEdit({ person: r, entry: null })}>Add time</Button>}</span> }]} />
      {pin && <PinForm person={pin} onClose={() => setPin(null)} onSave={(code) => clockIt(pin.id, code)} />}
      {edit && <TimeForm day={day} {...edit} onClose={() => setEdit(null)} />}
    </>
  );
}
function PinForm({ person, onSave, onClose }: { person: Day; onSave: (pin: string) => Promise<boolean>; onClose: () => void }) {
  const [pin, setPin] = useState('');
  return <FormDialog title={person.name} save={person.open_id ? 'Clock out' : 'Clock in'} onClose={onClose} onSave={() => onSave(pin)}><Field label="PIN" type="password" inputMode="numeric" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} hint={person.needsPin ? undefined : 'Ask a manager to clock this person in.'} wide /></FormDialog>;
}
function TimeForm({ person, entry, day, onClose }: { person: Day; entry: Day['times'][number] | null; day: string; onClose: () => void }) {
  const t = (at: number | null | undefined) => (at ? toTime(new Date(at).getHours() * 60 + new Date(at).getMinutes()) : '');
  const [a, setA] = useState(t(entry?.in_at));
  const [b, setB] = useState(t(entry?.out_at));
  const at = (x: string, after?: number) => { const d = toDate(day); d.setMinutes(toMin(x)); if (toMin(x) < 240 || (after && d.getTime() < after)) d.setDate(d.getDate() + 1); return d.getTime(); };
  const save = (remove = false) => attempt(async () => { const inAt = remove ? null : at(a); await call('attendance.edit', { id: entry?.id ?? null, staffId: person.id, day, inAt, outAt: remove || !b ? null : at(b, inAt!) }); });
  return (
    <FormDialog title={`${person.name}, ${dayLabel(day)}`} save="Save" onClose={onClose} onSave={() => save()} extra={entry && <Button kind="danger" onClick={() => void save(true).then((ok) => { if (ok) onClose(); })}>Delete</Button>}>
      <Field label="From" type="time" value={a} onChange={(e) => setA(e.target.value)} required /><Field label="To" type="time" value={b} onChange={(e) => setB(e.target.value)} hint="Empty means still working" />
    </FormDialog>
  );
}

function Shifts() {
  const [from, setFrom] = useState(() => { const t = rangeOf('today').from; return addDays(t, -((toDate(t).getDay() + 6) % 7)); });
  const { data, error } = useQuery('shifts.week', { from });
  const [edit, setEdit] = useState<{ id: number; name: string; day: string; start: string; end: string } | null>(null);
  const manager = useManager();
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return (
    <>
      <div className="filters"><Button onClick={() => setFrom(addDays(from, -7))}>← Week before</Button><strong>{dayLabel(from)} to {dayLabel(days[6]!)}</strong><Button onClick={() => setFrom(addDays(from, 7))}>Week after →</Button><span className="grow" />{manager && <Button onClick={() => void attempt(() => call('shifts.copyWeek', { from }), 'Copied. Shifts already set were kept.')}>Copy from the week before</Button>}</div>
      {!data ? <Loading error={error} /> : <div className="scroll"><table className="data week"><thead><tr><th>Name</th>{days.map((d) => <th key={d}>{dayLabel(d)}</th>)}</tr></thead>
        <tbody>{data.people.map((p) => <tr key={p.id}><td><strong>{p.name}</strong><small className="block">{p.job}</small></td>{days.map((d) => {
          const s = data.shifts.find((x) => x.staff_id === p.id && x.day === d);
          const text = s ? <>{clock(s.start_min)}<br />{clock(s.end_min)}</> : manager ? '+' : '';
          return <td key={d}>{manager ? <button type="button" className={s ? 'shift' : 'shift none'} aria-label={`${p.name}, ${dayLabel(d)}, ${s ? `${clock(s.start_min)} to ${clock(s.end_min)}` : 'no shift'}`} onClick={() => setEdit({ id: p.id, name: p.name, day: d, start: s ? toTime(s.start_min) : '10:00', end: s ? toTime(s.end_min) : '18:00' })}>{text}</button> : text}</td>;
        })}</tr>)}</tbody></table></div>}
      {edit && <FormDialog title={`${edit.name}, ${dayLabel(edit.day)}`} save="Save" onClose={() => setEdit(null)} onSave={() => attempt(() => call('shifts.set', { staffId: edit.id, day: edit.day, start: toMin(edit.start), end: toMin(edit.end) }))}
        extra={<Button kind="danger" onClick={() => void attempt(() => call('shifts.set', { staffId: edit.id, day: edit.day, start: null, end: null })).then((ok) => { if (ok) setEdit(null); })}>No shift</Button>}>
        <Field label="From" type="time" value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} required /><Field label="To" type="time" value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} required /></FormDialog>}
    </>
  );
}

function Work() {
  const [range, setRange] = useState(rangeOf('days30'));
  const { data, error } = useQuery('staff.performance', range);
  return <><RangePicker value={range} onChange={setRange} />{!data ? <Loading error={error} /> : <Table rows={data} id={(r) => r.id} columns={[{ head: 'Name', cell: (r) => <><strong>{r.name}</strong><small className="block">{r.job}</small></>, sort: (r) => r.name }, { head: 'Days', right: true, cell: (r) => r.days, sort: (r) => r.days }, { head: 'Hours', right: true, cell: (r) => r.hours, sort: (r) => r.hours }, { head: 'Late', right: true, cell: (r) => (r.late ? <Tag tone="warn">{r.late}</Tag> : 0), sort: (r) => r.late }, { head: 'Bills made', right: true, cell: (r) => count(r.orders), sort: (r) => r.orders }, { head: 'Sales billed', right: true, cell: (r) => rupees(r.sales), sort: (r) => r.sales }, { head: 'Sales per hour', right: true, cell: (r) => (r.salesPerHour === null ? '' : rupees(r.salesPerHour)), sort: (r) => r.salesPerHour ?? 0 }]} />}
    <p className="muted">Late means more than 10 minutes after the shift began. Sales count for the person who made the bill, so kitchen staff show none.</p></>;
}

type Person = ResultOf<'staff.list'>[number];
const ROLES = { owner: 'Owner, sees everything', manager: 'Manager, no settings or pay', cashier: 'Cashier, billing only', staff: 'No sign-in, attendance only' };
function People() {
  const { data, error } = useQuery('staff.list', {});
  const [edit, setEdit] = useState<Person | 'new' | null>(null);
  const owner = useUser().role === 'owner';
  if (!data) return <Loading error={error} />;
  return <>{owner && <div className="actions"><Button kind="main" onClick={() => setEdit('new')}>Add person</Button></div>}
    <Table rows={data} id={(r) => r.id} onRow={owner ? setEdit : undefined} columns={[{ head: 'Name', cell: (r) => r.name, sort: (r) => r.name }, { head: 'Job', cell: (r) => r.job }, { head: 'Phone', cell: (r) => r.phone }, { head: 'Access', cell: (r) => ROLES[r.role] }, ...(owner ? [{ head: 'Monthly pay', right: true, cell: (r: Person) => (r.monthly_pay ? money(r.monthly_pay) : '') }] : [])]} />
    {edit && <PersonForm p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}</>;
}
function PersonForm({ p, onClose }: { p: Person | null; onClose: () => void }) {
  const [f, setF] = useState({ name: p?.name ?? '', job: p?.job ?? '', phone: p?.phone ?? '', role: p?.role ?? 'staff', pay: p?.monthly_pay ? rupeeText(p.monthly_pay) : '', pin: '', active: true });
  const on = (k: 'name' | 'job' | 'phone' | 'pay' | 'pin') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <FormDialog title={p?.name ?? 'Add person'} save="Save" onClose={onClose} onSave={() => attempt(() => call('staff.save', { id: p?.id ?? null, name: f.name, job: f.job, phone: f.phone, role: f.role, monthlyPay: paise(f.pay), active: f.active, pin: f.pin || null }))}>
      <Field label="Name" value={f.name} onChange={on('name')} required autoFocus /><Field label="Job" placeholder="Chef, waiter…" value={f.job} onChange={on('job')} /><Field label="Phone" inputMode="tel" value={f.phone} onChange={on('phone')} /><Field label="Monthly pay in ₹" inputMode="decimal" value={f.pay} onChange={on('pay')} hint="Only the owner sees this" />
      <Select label="Access" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as 'staff' })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Field label={p?.hasPin ? 'New PIN' : 'PIN'} type="password" inputMode="numeric" pattern="\d{4,8}" title="4 to 8 numbers" value={f.pin} onChange={on('pin')} hint={p?.hasPin ? 'Leave empty to keep the old one' : '4 to 8 numbers, for clocking in and signing in'} />
      {p && <Check label="Works here" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
    </FormDialog>
  );
}
