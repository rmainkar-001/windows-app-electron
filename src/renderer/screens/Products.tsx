import { useRef, useState } from 'react';
import { bigUnit, count, money, percent, qty } from '../../shared/format';
import type { ParamsOf, ResultOf } from '../../shared/types';
import { ApiError, ask, attempt, call, number, paise, rupeeText, toast, useBusy, useQuery } from '../api';
import { Button, Check, csv, Field, FormDialog, Loading, Page, readCsv, Select, Table, Tag } from '../ui';

type Input = ParamsOf<'products.save'>;
const HEAD = ['Name', 'Category', 'Price', 'MRP', 'GST %', 'HSN', 'Barcode', 'SKU', 'Brand', 'Unit', 'Stock now', 'Purchase price', 'Warn below'];
const UNITS = { pcs: 'pcs', kg: 'g', l: 'ml' } as const;

export function Products() {
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [inactive, setInactive] = useState(false);
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState<number | 'new' | null>(null);
  const [busy, run] = useBusy();
  const file = useRef<HTMLInputElement>(null);
  const categories = useQuery('products.categories', {});
  const { data, error } = useQuery('products.search', { text, category, inactive, offset });
  const load = (f: File) => run(async () => { const r = await call('products.import', { rows: readProducts(await f.text()) }); toast(`${count(r.added)} products added, ${count(r.updated)} updated`); });
  const template = () => run(async () => { await ask(window.api.saveFile('Product list', csv(HEAD, [['Bath Soap 100 g', 'Personal care', 38, 40, 5, '3401', '', 'P001', '', 'pcs', 24, 32, 10], ['Sugar (loose)', 'Grains', 46, '', 5, '1701', '', 'P002', '', 'kg', 50, 42, 10]]))); });
  return (
    <Page title="Products" actions={<><Button disabled={busy} onClick={() => void template()}>Save example file</Button><Button disabled={busy} onClick={() => file.current?.click()}>Import from Excel file</Button>
      <input ref={file} type="file" accept=".csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} /><Button kind="main" onClick={() => setEdit('new')}>Add product</Button></>}>
      <div className="filters"><input type="search" aria-label="Search products" placeholder="Name, brand, SKU or barcode" value={text} maxLength={80} autoFocus onChange={(e) => { setText(e.target.value); setOffset(0); }} />
        <select aria-label="Category" value={category} onChange={(e) => { setCategory(e.target.value); setOffset(0); }}><option value="">All categories</option>{categories.data?.map((c) => <option key={c}>{c}</option>)}</select>
        <Check label="Also show products off sale" checked={inactive} onChange={(e) => { setInactive(e.target.checked); setOffset(0); }} /></div>
      {!data ? <Loading error={error} /> : <>
        <Table rows={data.rows} id={(r) => r.id} onRow={(r) => setEdit(r.id)} empty={text || category ? 'No product matches.' : 'No products yet. Add one, or save the example file, fill it in with Excel, keep it as CSV, and import it.'} columns={[
          { head: 'Product', cell: (r) => <>{r.name}{!r.active && <> <Tag>Off sale</Tag></>}<small className="block">{[r.brand, r.sku, r.barcode].filter(Boolean).join(', ')}</small></> }, { head: 'Category', cell: (r) => r.category },
          { head: 'Price', right: true, cell: (r) => `${money(r.price)}${r.sell_by === 'weight' ? ` / ${bigUnit(r.unit).label}` : ''}` }, { head: 'MRP', right: true, cell: (r) => (r.mrp === null ? '' : money(r.mrp)) }, { head: 'GST', right: true, cell: (r) => percent(r.gst_bp / 10_000, r.gst_bp % 100 ? 2 : 0) },
          { head: 'In stock', right: true, cell: (r) => <>{qty(r.stock, r.unit)} {r.stock <= 0 ? <Tag tone="bad">{r.stock < 0 ? 'Count it' : 'Finished'}</Tag> : r.stock < r.min_stock && <Tag tone="warn">Low</Tag>}</> }]} />
        {data.total > 60 && <div className="pager"><Button disabled={!offset} onClick={() => setOffset(offset - 60)}>Back</Button><span>{count(offset + 1)} to {count(Math.min(offset + 60, data.total))} of {count(data.total)}</span><Button disabled={offset + 60 >= data.total} onClick={() => setOffset(offset + 60)}>Next</Button></div>}</>}
      {edit !== null && <ProductForm id={edit === 'new' ? null : edit} categories={categories.data ?? []} onClose={() => setEdit(null)} />}
    </Page>
  );
}

function readProducts(text: string): Omit<Input, 'id'>[] {
  return readCsv(text).map((r, i) => {
    const wrong = (why: string) => new ApiError('INPUT', `Row ${i + 2}: ${why} Nothing was imported.`);
    const cell = (k: number) => r[k] ?? '';
    const unit = UNITS[(cell(9).toLowerCase() || 'pcs') as 'kg'];
    if (!unit) throw wrong('the unit must be pcs, kg or l.');
    if (/^\d(\.\d+)?E\+\d+$/i.test(cell(6))) throw wrong('Excel has shortened the barcode. Set that column to the format Number with 0 decimals, enter the barcodes again and save.');
    const big = bigUnit(unit).factor;
    const x = { price: paise(cell(2)), mrp: cell(3) ? paise(cell(3)) : null, gstBp: Math.round(number(cell(4).replace('%', '')) * 100), openingQty: number(cell(10)) * big, unitCost: paise(cell(11)) / big, minStock: number(cell(12)) * big };
    if (!cell(0) || !cell(1) || !cell(2)) throw wrong('name, category and price are needed.');
    if (Object.values(x).some((v) => Number.isNaN(v))) throw wrong('one of the numbers is not a number.');
    return { ...x, name: cell(0), category: cell(1), hsn: cell(5), barcodes: cell(6).split(/[;\s]+/).filter(Boolean), sku: cell(7), brand: cell(8), unit, shelfDays: null, active: true };
  });
}

function ProductForm({ id, categories, onClose }: { id: number | null; categories: string[]; onClose: () => void }) {
  const old = useQuery('products.get', id === null ? null : { id });
  return id !== null && !old.data ? null : <Fields p={old.data ?? null} categories={categories} onClose={onClose} />;
}
function Fields({ p, categories, onClose }: { p: ResultOf<'products.get'> | null; categories: string[]; onClose: () => void }) {
  const u0 = bigUnit(p?.unit ?? 'pcs');
  const [f, setF] = useState({
    name: p?.name ?? '', category: p?.category ?? '', price: rupeeText(p?.price), mrp: rupeeText(p?.mrp), gst: String((p?.gst_bp ?? 500) / 100), hsn: p?.hsn ?? '', sku: p?.sku ?? '', brand: p?.brand ?? '',
    barcodes: p?.barcodes.join('\n') ?? '', unit: p?.unit ?? 'pcs' as Input['unit'], min: p ? String(p.min_stock / u0.factor) : '', shelf: p?.shelf_days ? String(p.shelf_days) : '', stock: '', cost: '', active: p ? p.active === 1 : true,
  });
  const on = (k: Exclude<keyof typeof f, 'active' | 'unit'>) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const u = bigUnit(f.unit);
  const weight = f.unit !== 'pcs';
  return (
    <FormDialog title={p?.name ?? 'Add product'} save="Save" wide onClose={onClose} onSave={() => attempt(() => call('products.save', {
      id: p?.id ?? null, name: f.name, category: f.category, price: paise(f.price), mrp: f.mrp.trim() ? paise(f.mrp) : null, gstBp: Math.round(number(f.gst) * 100), hsn: f.hsn, sku: f.sku, brand: f.brand, unit: f.unit,
      barcodes: f.barcodes.split(/\s+/).filter(Boolean), minStock: number(f.min) * u.factor, shelfDays: f.shelf ? number(f.shelf) : null, active: f.active, openingQty: number(f.stock) * u.factor, unitCost: paise(f.cost) / u.factor,
    }), 'Product saved')}>
      <Field label="Name" {...on('name')} required maxLength={80} />
      <Field label="Category" {...on('category')} required list="categories" maxLength={40} /><datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      {/* A scanner ends with Enter. Here that must start a new line, not save the form. */}
      <div className="field wide"><label htmlFor="codes">Barcodes</label><textarea id="codes" rows={2} placeholder="Click here and scan. One per line" {...on('barcodes')} /></div>
      <Select label="Sold by" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as 'pcs' })}><option value="pcs">Piece or pack</option><option value="g">Weight (kg)</option><option value="ml">Volume (litre)</option></Select>
      <Field label={`Selling price in ₹${weight ? ` per ${u.label}` : ''}`} inputMode="decimal" {...on('price')} required />
      <Field label="MRP in ₹" inputMode="decimal" {...on('mrp')} hint="Printed on the pack, with GST" /><Field label="GST %" inputMode="decimal" {...on('gst')} required />
      <Field label="HSN code" inputMode="numeric" maxLength={8} {...on('hsn')} /><Field label="SKU, your own code" {...on('sku')} /><Field label="Brand" {...on('brand')} />
      <Field label={`Warn when below (${u.label})`} inputMode="decimal" {...on('min')} /><Field label="Keeps for (days)" inputMode="numeric" {...on('shelf')} hint="Used to warn about wastage" />
      {p ? <p className="muted">In stock: {qty(p.stock, p.unit)}, bought at {money(p.avg_cost * u0.factor)} per {u0.label} on average. Change stock under Stock or Purchases.</p>
        : <><Field label={`In stock now (${u.label})`} inputMode="decimal" {...on('stock')} /><Field label={`Purchase price in ₹ per ${u.label}`} inputMode="decimal" {...on('cost')} hint="Without GST if you claim it back. Needed for profit" /></>}
      <Check label="On sale" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
    </FormDialog>
  );
}
