import { useRef, useState } from 'react';
import { money, percent } from '../../shared/format';
import type { ResultOf } from '../../shared/types';
import { ask, attempt, call, number, paise, rupeeText, toast, useQuery } from '../api';
import { Button, Check, csv, Empty, Field, FormDialog, Loading, Page, Panel, Select, Table, Tag } from '../ui';
import { Food } from './Billing';

type Dish = ResultOf<'menu.list'>['items'][number];
type Category = ResultOf<'menu.list'>['categories'][number];

export function Menu() {
  const { data, error } = useQuery('menu.list', {});
  const [edit, setEdit] = useState<Dish | 'new' | null>(null);
  const [category, setCategory] = useState<Category | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const file = useRef<HTMLInputElement>(null);
  if (!data) return <Page title="Menu and recipes"><Loading error={error} /></Page>;
  const rows = data.items.filter((i) => `${i.name} ${i.category}`.toLowerCase().includes(search.toLowerCase().trim()));
  const load = (f: File) => attempt(async () => {
    const r = await call('menu.import', { rows: readMenu(await f.text()) });
    toast(`${r.added} dishes added, ${r.updated} updated`);
  });
  const template = () => attempt(() => ask(window.api.saveFile('Menu template', csv(['Category', 'Dish', 'Price', 'GST %', 'Type'], data.items.length ? data.items.map((i) => [i.category, i.name, i.price / 100, i.gst_bp / 100, i.food]) : [['Main course', 'Dal Tadka', 160, 5, 'veg'], ['Starters', 'Chicken Tikka', 290, 5, 'nonveg']]))));
  return (
    <Page title="Menu and recipes" actions={<>
      <Button onClick={() => void template()}>Save as Excel file</Button><Button onClick={() => file.current?.click()}>Import from Excel file</Button>
      <input ref={file} type="file" accept=".csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
      <Button kind="main" disabled={!data.categories.length} onClick={() => setEdit('new')}>Add dish</Button></>}>
      <Panel title="Categories" actions={<Button onClick={() => setCategory('new')}>Add category</Button>}>
        {data.categories.length ? <div className="chips">{data.categories.map((c) => <Button key={c.id} onClick={() => setCategory(c)}>{c.name}</Button>)}</div> : <Empty>Start with a category, such as Starters. Or save the Excel file, fill it in, and import it (keep it as CSV).</Empty>}
      </Panel>
      <div className="filters"><input type="search" aria-label="Search dishes" placeholder="Search dishes" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <Table rows={rows} id={(r) => r.id} onRow={setEdit} empty={data.items.length ? 'No dish matches.' : 'No dishes yet.'} columns={[
        { head: 'Dish', cell: (r) => <><Food kind={r.food} /> {r.name}</>, sort: (r) => r.name }, { head: 'Category', cell: (r) => r.category, sort: (r) => r.category },
        { head: 'Price', right: true, cell: (r) => money(r.price), sort: (r) => r.price }, { head: 'Online', right: true, cell: (r) => (r.online_price === null ? 'Same' : money(r.online_price)) }, { head: 'GST', right: true, cell: (r) => percent(r.gst_bp / 10_000, r.gst_bp % 100 ? 2 : 0) },
        { head: 'Ingredients cost', right: true, cell: (r) => (r.cost === null ? <Tag tone="warn">No recipe</Tag> : money(r.cost)), sort: (r) => r.cost ?? -1 }, { head: '', cell: (r) => (r.active ? '' : <Tag>Not on sale</Tag>) }]} />
      {edit && <DishForm dish={edit === 'new' ? null : edit} categories={data.categories} onClose={() => setEdit(null)} />}
      {category && <CategoryForm category={category === 'new' ? null : category} onClose={() => setCategory(null)} />}
    </Page>
  );
}

/** Reads the simple table that "Save as Excel file" makes. */
function readMenu(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = `${text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')}\n`;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\n') { row.push(cell.trim()); cell = ''; if (ch === '\n') { rows.push(row); row = []; } } else cell += ch;
  }
  const foods = { veg: 'veg', egg: 'egg', nonveg: 'nonveg' } as const;
  return rows.slice(1).filter((r) => r.some(Boolean)).map((r, i) => {
    const food = foods[(r[4] ?? 'veg').toLowerCase().replace(/[^a-z]/g, '').replace('vegetarian', 'veg') as 'veg'];
    const price = paise(r[2] ?? '');
    const gst = Math.round(number((r[3] ?? '5').replace('%', '') || '5') * 100);
    if (!r[0] || !r[1] || !r[2] || Number.isNaN(price) || Number.isNaN(gst) || !food) throw new ImportError(i + 2);
    return { category: r[0], name: r[1], price, gstBp: gst, food };
  });
}
class ImportError extends Error { constructor(row: number) { super(); toast(`Row ${row} is not complete. It needs category, dish, price, GST % and type (veg, egg or nonveg). Nothing was imported.`, true); } }

function CategoryForm({ category, onClose }: { category: Category | null; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? '');
  return (
    <FormDialog title={category ? 'Category' : 'Add category'} save="Save" onClose={onClose} onSave={() => attempt(() => call('menu.saveCategory', { id: category?.id ?? null, name }))}
      extra={category && <Button kind="danger" onClick={() => void attempt(() => call('menu.deleteCategory', { id: category.id })).then((ok) => { if (ok) onClose(); })}>Delete</Button>}>
      <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus wide />
    </FormDialog>
  );
}

function DishForm({ dish, categories, onClose }: { dish: Dish | null; categories: Category[]; onClose: () => void }) {
  const recipe = useQuery('menu.recipe', dish ? { itemId: dish.id } : null);
  if (dish && !recipe.data) return null;
  return <DishFields dish={dish} start={recipe.data ?? []} categories={categories} onClose={onClose} />;
}
function DishFields({ dish, start, categories, onClose }: { dish: Dish | null; start: ResultOf<'menu.recipe'>; categories: Category[]; onClose: () => void }) {
  const stock = useQuery('stock.list', {});
  const [f, setF] = useState({ name: dish?.name ?? '', categoryId: dish?.category_id ?? categories[0]!.id, price: rupeeText(dish?.price), online: rupeeText(dish?.online_price), gst: String((dish?.gst_bp ?? 500) / 100), food: dish?.food ?? 'veg', active: dish ? dish.active === 1 : true });
  const [lines, setLines] = useState(start.map((r) => ({ id: r.ingredient_id, qty: String(r.qty) })));
  const on = (k: 'name' | 'price' | 'online' | 'gst') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const all = stock.data ?? [];
  const cost = lines.reduce((s, l) => s + (all.find((g) => g.id === l.id)?.avg_cost ?? 0) * (number(l.qty) || 0), 0);
  const left = all.filter((g) => !lines.some((l) => l.id === g.id));
  return (
    <FormDialog title={dish?.name ?? 'Add dish'} save="Save" wide onClose={onClose} onSave={() => attempt(() => call('menu.saveItem', {
      id: dish?.id ?? null, categoryId: f.categoryId, name: f.name, price: paise(f.price), onlinePrice: f.online.trim() ? paise(f.online) : null, gstBp: Math.round(number(f.gst) * 100), food: f.food, active: f.active, recipe: lines.map((l) => ({ ingredientId: l.id, qty: number(l.qty) })),
    }))}>
      <Field label="Name" value={f.name} onChange={on('name')} required autoFocus />
      <Select label="Category" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: Number(e.target.value) })}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      <Field label="Price in ₹" inputMode="decimal" value={f.price} onChange={on('price')} required />
      <Field label="Price on Swiggy and Zomato in ₹" inputMode="decimal" value={f.online} onChange={on('online')} hint="Leave empty if it is the same" />
      <Select label="Type" value={f.food} onChange={(e) => setF({ ...f, food: e.target.value as 'veg' })}><option value="veg">Vegetarian</option><option value="egg">Contains egg</option><option value="nonveg">Non-vegetarian</option></Select>
      <Field label="GST %" inputMode="decimal" value={f.gst} onChange={on('gst')} hint="Most restaurants charge 5%. Ask your accountant." />
      <fieldset className="wide"><legend>Recipe for one portion</legend>
        {lines.map((l, i) => { const g = all.find((x) => x.id === l.id); return (
          <div className="recipe" key={l.id}><span>{g?.name ?? start.find((s) => s.ingredient_id === l.id)?.name}</span><input inputMode="decimal" aria-label={`Amount of ${g?.name}`} value={l.qty} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /><span>{g?.unit}</span><span className="sum">{money((g?.avg_cost ?? 0) * (number(l.qty) || 0))}</span><Button kind="quiet" aria-label={`Remove ${g?.name}`} onClick={() => setLines(lines.filter((_, k) => k !== i))}>✕</Button></div>); })}
        {left.length ? <select aria-label="Add ingredient" value="" onChange={(e) => setLines([...lines, { id: Number(e.target.value), qty: '' }])}><option value="" disabled>Add an ingredient…</option>{left.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.unit})</option>)}</select> : !all.length && <p className="muted">Add ingredients under Stock first.</p>}
        {lines.length > 0 && <p>Ingredients cost <b>{money(cost)}</b>{paise(f.price) > 0 && `, ${percent(cost / paise(f.price))} of the price`}</p>}
      </fieldset>
      <Check label="On sale" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
    </FormDialog>
  );
}
