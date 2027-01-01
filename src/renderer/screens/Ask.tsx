import { type FormEvent, useEffect, useRef, useState } from 'react';
import { EXAMPLES } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { call, useBusy } from '../api';
import { inShop, t } from '../words';
import { Button, Page } from '../ui';

let history: { q: string; a: ResultOf<'chat.ask'> }[] = []; // kept while the app is open
export const clearChat = () => { history = []; };
export function Ask() {
  const [list, setList] = useState(history);
  const [text, setText] = useState('');
  const [busy, run] = useBusy();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { void end.current?.scrollIntoView({ block: 'end' }); }, [list]);
  const send = (q: string) => { if (q.trim()) void run(async () => { const a = await call('chat.ask', { text: q }); history = [...history, { q, a }].slice(-50); setList(history); setText(''); }); };
  const suggestions = <div className="chips">{EXAMPLES.filter((e) => !inShop() || !/Swiggy/.test(e)).map((e) => <Button key={e} disabled={busy} onClick={() => send(e)}>{t(e)}</Button>)}</div>;
  return (
    <Page title="Ask about your business">
      <div className="chat">
        <p className="muted">Answers come from your own data on this PC. Nothing is sent to the internet. It knows common questions in English, and some Hindi and Marathi words.</p>
        {!list.length && suggestions}
        <div role="log" aria-live="polite">{list.map((m, i) => <div key={i}><p className="q">{m.q}</p><div className="a"><p>{m.a.text}</p>
          {m.a.table && <div className="scroll"><table className="data"><thead><tr>{m.a.table.head.map((h, k) => <th key={k} className={k ? 'right' : ''}>{h}</th>)}</tr></thead><tbody>{m.a.table.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className={j ? 'right' : ''}>{c}</td>)}</tr>)}</tbody></table></div>}
          {!m.a.understood && suggestions}</div></div>)}<div ref={end} /></div>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }}><input aria-label="Your question" placeholder="What was our profit last month?" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} autoFocus /><Button kind="main" type="submit" disabled={busy || !text.trim()}>Ask</Button></form>
      </div>
    </Page>
  );
}
