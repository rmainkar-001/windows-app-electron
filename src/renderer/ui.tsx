import { type ButtonHTMLAttributes, Component, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useEffect, useId, useRef, useState } from 'react';
import { addDays, count, dayLabel, isoDay } from '../shared/format';
import { t } from './words';

const say = (x: ReactNode): ReactNode => (typeof x === 'string' ? t(x) : x);

type Kind = 'main' | 'plain' | 'danger' | 'quiet';
export const Button = ({ kind = 'plain', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind }) =>
  <button type="button" className={`btn ${kind} ${className}`} {...p} />;

export function Field({ label, hint, wide, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <div className={`field${wide ? ' wide' : ''}`}>
      <label htmlFor={id}>{t(label)}</label>
      <input id={id} aria-describedby={hint ? `${id}h` : undefined} {...p} />
      {hint && <small id={`${id}h`}>{say(hint)}</small>}
    </div>
  );
}
export function Select({ label, hint, wide, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <div className={`field${wide ? ' wide' : ''}`}>
      <label htmlFor={id}>{t(label)}</label>
      <select id={id} {...p}>{children}</select>
      {hint && <small>{say(hint)}</small>}
    </div>
  );
}
export const Check = ({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string }) =>
  <label className="check"><input type="checkbox" {...p} /> <span>{label}</span></label>;

/** Native dialog: Escape closes it, and focus stays inside. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) { d.showModal(); d.querySelector<HTMLElement>('form input:not([type=checkbox]), form select, .form input')?.focus(); } return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} className={wide ? 'wide' : ''} onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); onClose(); }}>
      <header><h2 id={id}>{title}</h2><Button kind="quiet" onClick={onClose} aria-label="Close">✕</Button></header>
      {children}
    </dialog>
  );
}
/** A form in a dialog. `onSave` returns true when it worked, and the dialog then closes. */
export function FormDialog({ title, save, onSave, onClose, children, wide, extra }: {
  title: string; save: string; onSave: () => Promise<boolean>; onClose: () => void; children: ReactNode; wide?: boolean; extra?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} wide={wide}>
      <form onSubmit={(e) => { e.preventDefault(); if (busy) return; setBusy(true); void onSave().then((ok) => { setBusy(false); if (ok) onClose(); }); }}>
        <div className="form">{children}</div>
        <footer>{extra}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="main" type="submit" disabled={busy}>{save}</Button></footer>
      </form>
    </Dialog>
  );
}
export function Confirm({ title, text, action, onYes, onClose }: { title: string; text: string; action: string; onYes: () => Promise<boolean>; onClose: () => void }) {
  return <FormDialog title={title} save={action} onSave={onYes} onClose={onClose}><p className="wide">{t(text)}</p></FormDialog>;
}

export const Page = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) =>
  <div className="page"><header className="page-head"><h1>{t(title)}</h1><div className="actions">{actions}</div></header>{children}</div>;
export const Panel = ({ title, actions, children, className = '' }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`panel ${className}`}>{(title || actions) && <header><h2>{title}</h2><div className="actions">{actions}</div></header>}{children}</section>
);
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="empty"><p>{say(children)}</p>{action}</div>;
export const Loading = ({ error }: { error: string | null }) => <div className="empty"><p role={error ? 'alert' : 'status'}>{error ?? 'Loading…'}</p></div>;
export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: Record<T, string>; onChange: (v: T) => void; label: string }) {
  return <div className="tabs" role="group" aria-label={label}>{(Object.keys(options) as T[]).map((k) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{t(options[k])}</button>)}</div>;
}

export interface Column<T> { head: string; cell: (row: T) => ReactNode; right?: boolean; sort?: (row: T) => number | string }
export function Table<T>({ rows, columns, id, onRow, empty = 'Nothing here yet.' }: { rows: T[]; columns: Column<T>[]; id: (row: T) => string | number; onRow?: (row: T) => void; empty?: ReactNode }) {
  const [order, setOrder] = useState<{ i: number; up: boolean } | null>(null);
  const [all, setAll] = useState(false); // drawing thousands of rows would make the screen slow
  if (!rows.length) return <Empty>{empty}</Empty>;
  const by = order && columns[order.i]!.sort;
  const sorted = by ? [...rows].sort((a, b) => { const x = by(a); const y = by(b); return (x < y ? -1 : x > y ? 1 : 0) * (order.up ? 1 : -1); }) : rows;
  return (
    <><div className="scroll"><table className="data">
      <thead><tr>{columns.map((c, i) => (
        <th key={c.head || i} className={c.right ? 'right' : ''} aria-sort={order?.i === i ? (order.up ? 'ascending' : 'descending') : undefined}>
          {c.sort ? <button type="button" onClick={() => setOrder({ i, up: order?.i === i ? !order.up : !c.right })}>{t(c.head)}{order?.i === i ? (order.up ? ' ↑' : ' ↓') : ''}</button> : t(c.head)}
        </th>))}</tr></thead>
      <tbody>{(all ? sorted : sorted.slice(0, 300)).map((r) => (
        <tr key={id(r)} className={onRow ? 'click' : ''} onClick={onRow ? (e) => { if (!(e.target as HTMLElement).closest('button,input,select,a')) onRow(r); } : undefined}>
          {columns.map((c, i) => <td key={c.head || i} className={c.right ? 'right' : ''}>{onRow && i === 0 ? <button type="button" className="row-link" onClick={() => onRow(r)}>{c.cell(r)}</button> : c.cell(r)}</td>)}
        </tr>))}</tbody>
    </table></div>{!all && sorted.length > 300 && <div className="pager"><span>300 of {count(sorted.length)}</span><Button onClick={() => setAll(true)}>Show all</Button></div>}</>
  );
}
export const Figure = ({ label, value, note, bad }: { label: string; value: string; note?: ReactNode; bad?: boolean }) =>
  <div className={`figure${bad ? ' bad' : ''}`}><span>{t(label)}</span><strong>{value}</strong>{note && <small>{say(note)}</small>}</div>;
export const Tag = ({ tone = 'plain', children }: { tone?: 'plain' | 'good' | 'warn' | 'bad'; children: ReactNode }) => <span className={`tag ${tone}`}>{children}</span>;

export interface Bar { key: string; label: string; value: number; tip: string; soft?: boolean }
/** One series of bars from zero. Hover or focus shows the exact figure. */
export function BarChart({ bars, format, label }: { bars: Bar[]; format: (v: number) => string; label: string }) {
  const [at, setAt] = useState<number | null>(null);
  const top = niceTop(Math.max(...bars.map((b) => b.value), 0));
  const every = Math.ceil(bars.length / 12);
  return (
    <figure className="chart" aria-label={label}>
      <div className="axis" aria-hidden="true">{[1, 0.5, 0].map((f) => <span key={f} style={{ bottom: `${f * 100}%` }}>{format(top * f)}</span>)}</div>
      <div className="plot" onMouseLeave={() => setAt(null)}>
        {[1, 0.5, 0].map((f) => <i key={f} className="grid" style={{ bottom: `${f * 100}%` }} />)}
        {bars.map((b, i) => (
          <button type="button" key={b.key} className="col" aria-label={b.tip} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
            <span className={`bar${b.soft ? ' soft' : ''}${at === i ? ' on' : ''}`} style={{ height: `${(Math.max(b.value, 0) / top) * 100}%` }} />
          </button>))}
        {at !== null && bars[at] && <output style={{ left: `${((at + 0.5) / bars.length) * 100}%` }} className={at > bars.length * 0.75 ? 'left' : at < bars.length * 0.25 ? 'right' : ''}>{bars[at].tip}</output>}
      </div>
      <div className="names" aria-hidden="true">{bars.map((b, i) => <span key={b.key}>{i % every === 0 ? b.label : ''}</span>)}</div>
    </figure>
  );
}
function niceTop(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((x) => x >= v)!;
}
/** Names, bars and figures in rows. The figures are written out, so it is also the table. */
export function Ranking({ rows, empty = 'Nothing to show.' }: { rows: { key: string | number; name: string; value: number; text: string; note?: string }[]; empty?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  if (!rows.length) return <Empty>{empty}</Empty>;
  return <ul className="ranking">{rows.map((r) => <li key={r.key}><span className="name">{r.name}</span><span className="value">{r.text}{r.note && <small> {r.note}</small>}</span><i style={{ width: `${(Math.max(r.value, 0) / max) * 100}%` }} /></li>)}</ul>;
}

export interface Range { from: string; to: string }
export function rangeOf(name: 'today' | 'yesterday' | 'week' | 'month' | 'last' | 'days30'): Range {
  const today = isoDay(new Date(Date.now() - 4 * 3_600_000));
  const month = `${today.slice(0, 7)}-01`;
  switch (name) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week': return { from: addDays(today, -6), to: today };
    case 'month': return { from: month, to: today };
    case 'last': { const end = addDays(month, -1); return { from: `${end.slice(0, 7)}-01`, to: end }; }
    default: return { from: addDays(today, -29), to: today };
  }
}
export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const presets = { today: 'Today', yesterday: 'Yesterday', week: '7 days', days30: '30 days', month: 'This month', last: 'Last month' } as const;
  const same = (k: keyof typeof presets) => { const r = rangeOf(String(k) as 'today'); return r.from === value.from && r.to === value.to; };
  return (
    <div className="range">
      <Tabs label="Period" value={(Object.keys(presets) as (keyof typeof presets)[]).find(same)?.toString() ?? ''} options={presets as unknown as Record<string, string>} onChange={(k) => onChange(rangeOf(k as 'today'))} />
      <input type="date" aria-label="From" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to: e.target.value > value.to ? e.target.value : value.to })} />
      <span>to</span>
      <input type="date" aria-label="To" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ from: e.target.value < value.from ? e.target.value : value.from, to: e.target.value })} />
    </div>
  );
}
export const rangeName = (r: Range) => (r.from === r.to ? dayLabel(r.from) : `${dayLabel(r.from)} to ${dayLabel(r.to)}`);

/** Text for Excel. A leading = + - @ is made harmless, because Excel would run it as a formula. */
export function csv(head: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Reads a CSV file as rows of cells. The first row is the heading and is left out. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = `${text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')}\n`;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\n') { row.push(cell.trim()); cell = ''; if (ch === '\n') { rows.push(row); row = []; } } else cell += ch;
  }
  return rows.slice(1).filter((r) => r.some(Boolean));
}

/** A fault in one screen must not take the others, above all billing, with it. */
export class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div className="empty" role="alert"><h1>This screen has a problem</h1><p>Your data is safe. Use the menu to go on working, or open the screen again.</p><Button onClick={() => this.setState({ failed: false })}>Try again</Button></div>
      : this.props.children;
  }
}
