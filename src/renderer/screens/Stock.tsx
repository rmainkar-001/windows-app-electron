import { useState } from 'react';
import { bigUnit, dayLabel, money, qty, rupees, time, WASTE_REASONS } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { attempt, call, number, paise, useManager, useQuery } from '../api';
import { inShop, t } from '../words';
import { Button, Check, Dialog, Field, Figure, FormDialog, Loading, Page, Select, Table, Tag } from '../ui';

type Row = ResultOf<'stock.list'>[number];
const KINDS = { opening: 'First stock', purchase: 'Bought', sale: 'Sold', return: 'Bill cancelled', waste: 'Wastage', count: 'Stock count' };

export function Stock() {
  const { data, error } = useQuery('stock.list', {});
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [counting, setCounting] = useState<Row | null>(null);
  const [waste, setWaste] = useState(false);
  const [history, setHistory] = useState<Row | 'all' | null>(null);
  const [low, setLow] = useState(false);
  const [search, setSearch] = useState('');
  if (!data) return <Page title="Stock"><Loading error={error} /></Page>;
  const rows = data.filter((r) => (!low || r.state !== 'ok') && r.name.toLowerCase().includes(search.toLowerCase().trim()));
  return (
    <Page title="Stock" actions={<><Button onClick={() => setHistory('all')}>History</Button><Button onClick={() => setWaste(true)} disabled={!data.length}>Record wastage</Button>{!inShop() && <Button kind="main" onClick={() => setEdit('new')}>Add ingredient</Button>}</>}>
      <div className="figures"><Figure label="Stock value" value={rupees(data.reduce((s, r) => s + r.value, 0))} /><Figure label="Low or finished" value={String(data.filter((r) => r.state !== 'ok').length)} bad={data.some((r) => r.state === 'out')} /><Figure label="Ingredients" value={String(data.length)} /></div>
      <div className="filters"><input type="search" aria-label={t('Search ingredients')} placeholder={t('Search ingredients')} value={search} onChange={(e) => setSearch(e.target.value)} /><Check label="Only low or finished" checked={low} onChange={(e) => setLow(e.target.checked)} /></div>
      {data.some((r) => r.stock < 0) && <p className="muted">Below zero means more was sold than was entered as bought. Count those, or record the missing purchase.</p>}
      <Table rows={rows} id={(r) => r.id} onRow={setEdit} empty={data.length ? 'Nothing matches.' : inShop() ? 'Add products under Products. Stock goes down with every bill.' : 'Add ingredients here. Link them to dishes under Menu, and stock goes down with every bill.'} columns={[
        { head: 'Ingredient', cell: (r) => r.name, sort: (r) => r.name },
        { head: 'In stock', right: true, cell: (r) => qty(r.stock, r.unit), sort: (r) => r.stock },
        { head: '', cell: (r) => (r.state === 'ok' ? '' : <Tag tone={r.state === 'out' ? 'bad' : 'warn'}>{r.stock < 0 ? 'Count it' : r.state === 'out' ? 'Finished' : 'Low'}</Tag>) },
        { head: 'Lasts about', right: true, cell: (r) => (r.lasts === null ? '' : `${r.lasts} days`), sort: (r) => r.lasts ?? 999 },
        { head: 'Average price', right: true, cell: (r) => `${money(r.avg_cost * bigUnit(r.unit).factor)} / ${bigUnit(r.unit).label}` },
        { head: 'Value', right: true, cell: (r) => rupees(r.value), sort: (r) => r.value },
        { head: 'Actions', cell: (r) => <span className="actions"><Button onClick={() => setCounting(r)}>Count</Button><Button onClick={() => setHistory(r)}>History</Button></span> }]} />
      {edit && <IngredientForm row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {counting && <CountForm row={counting} onClose={() => setCounting(null)} />}
      {waste && <WasteForm onClose={() => setWaste(false)} />}
      {history && <History row={history === 'all' ? null : history} onClose={() => setHistory(null)} />}
    </Page>
  );
}

function IngredientForm({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const u0 = row ? bigUnit(row.unit).factor : 1000;
  const [f, setF] = useState({ name: row?.name ?? '', unit: row?.unit ?? 'g', min: row ? String(row.min_stock / u0) : '', shelf: row?.shelf_days ? String(row.shelf_days) : '', stock: '', price: '', active: true });
  const on = (k: 'name' | 'min' | 'shelf' | 'stock' | 'price') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const u = bigUnit(f.unit);
  return (
    <FormDialog title={row?.name ?? t('Add ingredient')} save="Save" onClose={onClose} onSave={() => attempt(() => call('stock.save', {
      id: row?.id ?? null, name: f.name, unit: f.unit, minStock: number(f.min) * u.factor, shelfDays: f.shelf ? number(f.shelf) : null, active: f.active, openingQty: number(f.stock) * u.factor, unitCost: paise(f.price) / u.factor,
    }))}>
      <Field label="Name" value={f.name} onChange={on('name')} required autoFocus />
      <Select label="Measured in" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as 'g' })}><option value="g">Weight (kg, g)</option><option value="ml">Liquid (l, ml)</option><option value="pcs">Pieces</option></Select>
      <Field label={`Warn when below (${u.label})`} inputMode="decimal" value={f.min} onChange={on('min')} />
      <Field label="Keeps for (days)" inputMode="numeric" value={f.shelf} onChange={on('shelf')} hint="Used to warn about wastage" />
      {row ? <Check label="In use" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> : <>
        <Field label={`In stock now (${u.label})`} inputMode="decimal" value={f.stock} onChange={on('stock')} />
        <Field label={`Price per ${u.label} in ₹`} inputMode="decimal" value={f.price} onChange={on('price')} /></>}
    </FormDialog>
  );
}
function CountForm({ row, onClose }: { row: Row; onClose: () => void }) {
  const u = bigUnit(row.unit);
  const [n, setN] = useState('');
  const diff = n.trim() === '' ? 0 : number(n) * u.factor - row.stock;
  return (
    <FormDialog title={`Count ${row.name}`} save="Save count" onClose={onClose} onSave={() => attempt(() => call('stock.count', { ingredientId: row.id, counted: n.trim() === '' ? NaN : number(n) * u.factor }), 'Stock corrected')}>
      <Field label={`Counted (${u.label})`} inputMode="decimal" value={n} onChange={(e) => setN(e.target.value)} required autoFocus wide hint={`The app expects ${qty(row.stock, row.unit)}.${diff ? ` Difference: ${qty(diff, row.unit)}, ${money(diff * row.avg_cost)}.` : ''}`} />
    </FormDialog>
  );
}
export function WasteForm({ onClose }: { onClose: () => void }) {
  const ingredients = useQuery('stock.simple', {});
  const menu = useQuery('menu.list', {});
  const manager = useManager();
  const [what, setWhat] = useState('');
  const [n, setN] = useState('');
  const [reason, setReason] = useState<(typeof WASTE_REASONS)[number]>('Spoiled');
  const [kind, id] = [what[0], Number(what.slice(1))];
  const g = kind === 'g' ? ingredients.data?.find((x) => x.id === id) : undefined;
  const u = g ? bigUnit(g.unit) : { label: 'portions', factor: 1 };
  return (
    <FormDialog title="Record wastage" save="Save" onClose={onClose} onSave={() => attempt(() => call('stock.waste', { ingredientId: g ? id : null, itemId: g ? null : id, qty: number(n) * u.factor, reason }), 'Wastage saved')}>
      <Select label="What was wasted" value={what} onChange={(e) => setWhat(e.target.value)} required wide><option value="" disabled>Choose…</option>
        <optgroup label={t('Ingredients')}>{ingredients.data?.map((x) => <option key={x.id} value={`g${x.id}`}>{x.name}</option>)}</optgroup>
        {!inShop() && <optgroup label="Dishes">{menu.data?.items.filter((i) => i.active && (i.cost !== null || !manager)).map((x) => <option key={x.id} value={`d${x.id}`}>{x.name}</option>)}</optgroup>}</Select>
      <Field label={`How much (${u.label})`} inputMode="decimal" value={n} onChange={(e) => setN(e.target.value)} required />
      <Select label="Why" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>{WASTE_REASONS.map((r) => <option key={r} value={r}>{t(r)}</option>)}</Select>
    </FormDialog>
  );
}
function History({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const [kind, setKind] = useState<'' | 'waste' | 'purchase' | 'count'>('');
  const { data, error } = useQuery('stock.history', { ingredientId: row?.id ?? null, kind: kind || null, from: null, to: null });
  return (
    <Dialog title={row ? `History of ${row.name}` : 'Stock history'} onClose={onClose} wide>
      <div className="body"><select aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value as 'waste')}><option value="">All changes</option><option value="purchase">Bought</option><option value="waste">Wastage</option><option value="count">Stock counts</option></select>
        {!data ? <Loading error={error} /> : <Table rows={data} id={(r) => r.id} columns={[{ head: 'When', cell: (r) => `${dayLabel(r.day)}, ${time(r.at)}` }, { head: 'Ingredient', cell: (r) => r.ingredient }, { head: 'What', cell: (r) => `${KINDS[r.kind]}${r.bill_no ? ` ${r.bill_no}` : r.reason && r.kind !== 'count' ? `: ${r.reason}` : ''}` }, { head: 'Amount', right: true, cell: (r) => `${r.qty > 0 ? '+' : ''}${qty(r.qty, r.unit)}` }, { head: 'Value', right: true, cell: (r) => money(r.value) }, { head: 'By', cell: (r) => r.staff }]} />}</div>
    </Dialog>
  );
}
