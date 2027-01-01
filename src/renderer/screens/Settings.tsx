import { type FormEvent, useEffect, useState } from 'react';
import { BUSINESS_TYPES, type BusinessType, type Module, MODULES } from '../../shared/business';
import { inShop, t } from '../words';
import { dayLabel, hourLabel, isoDay, time } from '../../shared/format';
import type { DeviceSettings, ResultOf, UpdateStatus } from '../../shared/types';
import { ask, attempt, call, number, refreshDevice, set, toast, useBusy, useQuery, useStore, useUser, paise } from '../api';
import { Button, Check, Field, Loading, Page, Panel, Select, Table, Tabs } from '../ui';

const ALL = { restaurant: 'Business', tables: 'Tables', pc: 'Printers', counters: 'Counter PCs', backup: 'Backup', updates: 'Updates', activity: 'Activity' };
type Tab = keyof typeof ALL;
export function Settings({ status }: { status: UpdateStatus | null }) {
  const owner = useUser().role === 'owner';
  const mode = useStore((s) => s.device!.mode);
  const keys: Tab[] = owner ? mode === 'main' ? ['restaurant', 'tables', 'pc', 'counters', 'backup', 'updates', 'activity'] : ['restaurant', 'tables', 'pc', 'updates', 'activity'] : ['pc', 'updates'];
  if (inShop()) keys.splice(0, keys.length, ...keys.filter((k) => k !== 'tables'));
  const [tab, setTab] = useState<Tab>(keys[0]!);
  return (
    <Page title="Settings" actions={<Tabs label="Show" value={tab} options={Object.fromEntries(keys.map((k) => [k, ALL[k]])) as Record<Tab, string>} onChange={setTab} />}>
      {tab === 'restaurant' && <Restaurant />}{tab === 'tables' && <Tables />}{tab === 'pc' && <Printers />}{tab === 'counters' && <Counters />}{tab === 'backup' && <Backup />}{tab === 'updates' && <Updates s={status} />}{tab === 'activity' && <Activity />}
    </Page>
  );
}

type S = ResultOf<'settings.get'>;
function Restaurant() {
  const { data, error } = useQuery('settings.get', {});
  return data ? <RestaurantForm start={data} /> : <Loading error={error} />;
}
function RestaurantForm({ start }: { start: S }) {
  const [f, setF] = useState(start);
  const [pct, setPct] = useState({ swiggyCommission: String(start.swiggyCommission / 100), zomatoCommission: String(start.zomatoCommission / 100), cashierMaxDiscount: String(start.cashierMaxDiscount / 100), foodCostTarget: String(start.foodCostTarget), purchaseDays: String(start.purchaseDays), creditLimit: String(start.creditLimit / 100), creditDays: String(start.creditDays), creditWarnAt: String(start.creditWarnAt) });
  const [busy, run] = useBusy();
  const on = (k: 'restaurantName' | 'branchName' | 'address' | 'phone' | 'gstin' | 'fssai' | 'billPrefix' | 'receiptFooter') => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const p = (k: keyof typeof pct) => ({ value: pct[k], inputMode: 'decimal' as const, onChange: (e: { target: { value: string } }) => setPct({ ...pct, [k]: e.target.value }) });
  const save = (e: FormEvent) => { e.preventDefault(); void run(() => call('settings.save', { ...f, swiggyCommission: Math.round(number(pct.swiggyCommission) * 100), zomatoCommission: Math.round(number(pct.zomatoCommission) * 100), cashierMaxDiscount: Math.round(number(pct.cashierMaxDiscount) * 100), foodCostTarget: number(pct.foodCostTarget), purchaseDays: number(pct.purchaseDays), creditLimit: paise(pct.creditLimit), creditDays: number(pct.creditDays), creditWarnAt: number(pct.creditWarnAt) }), 'Settings saved'); };
  return (
    <form onSubmit={save} className="settings">
      <Panel title="Type of business"><div className="form"><Select label="Type" value={f.businessType} onChange={(e) => { const k = e.target.value as BusinessType; setF({ ...f, businessType: k, modules: [...BUSINESS_TYPES[k].modules] }); }} hint={BUSINESS_TYPES[f.businessType].later && `Not in the app yet: ${BUSINESS_TYPES[f.businessType].later}.`}>{Object.entries(BUSINESS_TYPES).map(([k, b]) => <option key={k} value={k}>{b.name}</option>)}</Select>
        <fieldset className="wide"><legend>Parts of the app you use</legend>{(Object.keys(MODULES) as Module[]).map((m) => <Check key={m} label={MODULES[m]} checked={f.modules.includes(m)} onChange={(e) => setF({ ...f, modules: e.target.checked ? [...f.modules, m] : f.modules.filter((x) => x !== m) })} />)}<small>Switching a part off hides it. Its data is kept.</small></fieldset></div></Panel>
      <Panel title="On the bill"><div className="form"><Field label="Business name" required {...on('restaurantName')} /><Field label="Branch name" {...on('branchName')} hint="Shown when comparing branches" /><Field label="Phone" {...on('phone')} /><Field label="FSSAI licence number" {...on('fssai')} /><Field label="Address" wide {...on('address')} /><Field label="Message at the end" wide {...on('receiptFooter')} /></div></Panel>
      <Panel title="GST"><div className="form">
        <Select label="Registration" value={f.gstScheme} onChange={(e) => setF({ ...f, gstScheme: e.target.value as S['gstScheme'] })}><option value="unregistered">Not registered for GST</option><option value="regular">Registered, charges GST</option><option value="composition">Composition scheme</option></Select>
        <Field label="GSTIN" maxLength={15} disabled={f.gstScheme === 'unregistered'} {...on('gstin')} /><Field label="Bill number prefix" maxLength={3} {...on('billPrefix')} hint="Up to 3 letters. Use a different one per branch with the same GSTIN." /><span />
        <Check label="Prices already include GST" checked={f.pricesIncludeTax} onChange={(e) => setF({ ...f, pricesIncludeTax: e.target.checked })} /><Check label="Round the total to a whole rupee" checked={f.roundToRupee} onChange={(e) => setF({ ...f, roundToRupee: e.target.checked })} /></div></Panel>
      <Panel title={f.modules.includes('restaurant') ? 'Online orders and limits' : 'Limits'}><div className="form">{f.modules.includes('restaurant') && <><Field label="Swiggy commission %" {...p('swiggyCommission')} hint="With GST on the commission. See your contract." /><Field label="Zomato commission %" {...p('zomatoCommission')} /></>}<Field label="Largest discount by a cashier %" {...p('cashierMaxDiscount')} /><Field label="Food cost target %" {...p('foodCostTarget')} /><Field label="Buy enough for (days)" {...p('purchaseDays')} hint="After the delivery arrives" /></div></Panel>
      <Panel title="Udhaar"><div className="form">
        <Select label="When a bill goes above the limit" value={f.creditMode} onChange={(e) => setF({ ...f, creditMode: e.target.value as 'block' })} hint="Every time is written in the activity list"><option value="block">Stop. Only the owner can allow it</option><option value="warn">Warn, and ask to confirm</option><option value="allow">Warn only</option></Select>
        <Field label="Limit for new customers in ₹" {...p('creditLimit')} hint="0: no udhaar until you set a limit for the customer" /><Field label="Days to pay" {...p('creditDays')} /><Field label="Warn from % of the limit" {...p('creditWarnAt')} />
        <Check label="Cashiers can give udhaar" checked={f.cashierCredit} onChange={(e) => setF({ ...f, cashierCredit: e.target.checked })} /></div></Panel>
      <Panel title="Day"><div className="form"><Select label="A new day starts at" value={f.dayStartHour} onChange={(e) => setF({ ...f, dayStartHour: Number(e.target.value) })} hint="Bills before this time count for the evening before">{Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select><Select label="Make the daily report at" value={f.reportHour} onChange={(e) => setF({ ...f, reportHour: Number(e.target.value) })} hint="After closing">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select></div></Panel>
      <div className="bar-foot"><span /><Button kind="main" type="submit" disabled={busy}>Save settings</Button></div>
    </form>
  );
}

function Tables() {
  const { data, error } = useQuery('tables.list', {});
  return data ? <TablesForm key={JSON.stringify(data)} start={data} /> : <Loading error={error} />;
}
function TablesForm({ start }: { start: { id: number; name: string }[] }) {
  const [list, setList] = useState<{ id: number | null; name: string }[]>(start);
  const [busy, run] = useBusy();
  return <Panel title="Tables" actions={<Button onClick={() => setList([...list, { id: null, name: String(list.length + 1) }])}>Add table</Button>}>
    <div className="table-names">{list.map((t, i) => <span key={i}><input aria-label={`Table ${i + 1}`} value={t.name} maxLength={20} onChange={(e) => setList(list.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} /><Button kind="quiet" aria-label={`Remove table ${t.name}`} onClick={() => setList(list.filter((_, k) => k !== i))}>✕</Button></span>)}</div>
    <div className="bar-foot"><span /><Button kind="main" disabled={busy} onClick={() => void run(() => call('tables.save', { tables: list }), 'Tables saved')}>Save tables</Button></div></Panel>;
}

function Printers() {
  const d = useStore((s) => s.device)!;
  useEffect(() => { void refreshDevice(); }, []);
  const save = (c: Partial<DeviceSettings>) => attempt(async () => { await ask(window.api.saveDevice({ receiptPrinter: d.receiptPrinter, kitchenPrinter: d.kitchenPrinter, paper: d.paper, printBill: d.printBill, printKitchen: d.printKitchen, backupFolder: d.backupFolder, ...c })); await refreshDevice(); });
  const list = d.printers.map((p) => <option key={p.name} value={p.name}>{p.label}</option>);
  return <Panel title="Printers on this PC"><div className="form">
    <Select label="Bill printer" value={d.receiptPrinter} onChange={(e) => void save({ receiptPrinter: e.target.value })} hint={d.receiptPrinter ? undefined : 'Without a choice, bills are not printed by themselves, and Windows asks each time.'}><option value="">Ask each time</option>{list}</Select>
    {!inShop() && <Select label="Kitchen printer" value={d.kitchenPrinter} onChange={(e) => void save({ kitchenPrinter: e.target.value })}><option value="">Same as the bill printer</option>{list}</Select>}
    <Select label="Paper width" value={d.paper} onChange={(e) => void save({ paper: Number(e.target.value) as 80 | 58 })}><option value={80}>80 mm</option><option value={58}>58 mm</option></Select><span />
    <Check label="Print every bill by itself" checked={d.printBill} onChange={(e) => void save({ printBill: e.target.checked })} />{!inShop() && <Check label="Print kitchen orders" checked={d.printKitchen} onChange={(e) => void save({ printKitchen: e.target.checked })} />}</div></Panel>;
}

function Counters() {
  const d = useStore((s) => s.device)!;
  const [info, setInfo] = useState<{ addresses: string[]; code: string } | null>(null);
  const [busy, run] = useBusy();
  useEffect(() => { if (d.share) void ask(window.api.sharingDetails()).then(setInfo, () => setInfo(null)); else setInfo(null); }, [d.share]);
  const change = (on: boolean) => run(async () => { await ask(window.api.setSharing(on)); await refreshDevice(); if (on) setInfo(await ask(window.api.sharingDetails())); });
  return <Panel title={t('More billing counters in this restaurant')}><p>Other PCs on the same network can bill on the data of this PC. This PC must stay on. The connection is encrypted and works only with the code.</p>
    {d.shareProblem && <p className="error" role="alert">{d.shareProblem}</p>}
    {d.share && info && <dl className="totals"><dt>Address</dt><dd><b>{info.addresses.join(' or ') || 'No network found'}</b></dd><dt>Code</dt><dd><b className="code">{info.code}</b></dd></dl>}
    {d.share && <p className="muted small">On the other PC, install this app and choose "Use as a second billing counter". If Windows asks about the firewall here, allow private networks only.</p>}
    <div className="actions">{d.share ? <><Button disabled={busy} onClick={() => void change(true)}>New code</Button><Button kind="danger" disabled={busy} onClick={() => void change(false)}>Turn off</Button></> : <Button kind="main" disabled={busy} onClick={() => void change(true)}>Turn on</Button>}</div></Panel>;
}

function Backup() {
  const d = useStore((s) => s.device)!;
  const [busy, run] = useBusy();
  return <><Panel title="Backup"><p>{d.lastBackup ? `Last backup: ${dayLabel(d.lastBackup)}.` : 'No backup yet. The first one is made by itself.'} A copy is made every day, and the last 30 are kept.</p>
    {d.backupProblem && <p className="error" role="alert">{d.backupProblem}</p>}
    <p>{d.backupFolder ? <>Second copy in <b>{d.backupFolder}</b>.</> : <b>Choose a second place, such as a USB drive or a Google Drive folder. If this PC breaks, copies on it are lost too.</b>}</p>
    <p className="muted small">Backups contain all your data, with customer phone numbers. Keep them private.</p>
    <div className="actions"><Button kind={d.backupFolder ? 'plain' : 'main'} disabled={busy} onClick={() => void run(async () => { if (await ask(window.api.chooseBackupFolder())) toast('Folder chosen, and a copy was saved there'); await refreshDevice(); })}>Choose second folder</Button><Button disabled={busy} onClick={() => void run(async () => { await ask(window.api.backUpNow()); await refreshDevice(); }, 'Backup made')}>Back up now</Button></div></Panel>
    <Panel title="Restore"><p>Replaces all data with a backup. Everyone has to sign in again.</p><Button kind="danger" disabled={busy} onClick={() => void run(async () => { if (await ask(window.api.restoreBackup())) { toast('Backup restored'); set({ user: null }); await refreshDevice(); } })}>Restore a backup</Button></Panel></>;
}

function Updates({ s }: { s: UpdateStatus | null }) {
  if (!s) return <Loading error={null} />;
  const text = { disabled: s.message ?? 'Updates are off.', idle: 'The app looks for updates by itself.', checking: 'Looking for updates…', 'up-to-date': 'You have the latest version.', offline: 'No internet. The app tries again later.', downloading: `Downloading version ${s.latestVersion}, ${Math.round((s.progress ?? 0) * 100)}%`, ready: `Version ${s.latestVersion} is ready. It installs when you close the app.`, installing: 'Preparing the update. The app will restart.', error: 'The update did not work. Your version still works.' }[s.state];
  return <Panel title={`Version ${s.currentVersion}`}><p role="status">{text}</p>{s.message && s.state !== 'disabled' && <p className="muted">{s.message}</p>}{s.rolledBackFrom && <p className="error">Version {s.rolledBackFrom} did not work here, so {s.currentVersion} was put back.</p>}{s.releaseNotes && <p className="notes">{s.releaseNotes}</p>}
    <div className="actions">{s.state === 'ready' && <Button kind="main" onClick={() => void window.api.installUpdate()}>Restart and update</Button>}<Button disabled={['checking', 'downloading', 'installing', 'disabled'].includes(s.state)} onClick={() => void window.api.checkForUpdates()}>Check for updates</Button><Button kind="quiet" onClick={() => void window.api.openLogs()}>Open log folder</Button></div></Panel>;
}

function Activity() {
  const { data, error } = useQuery('audit.list', {});
  return data ? <Table rows={data} id={(r) => r.id} empty="Cancelled bills, stock counts and changes to settings or staff appear here." columns={[{ head: 'When', cell: (r) => `${dayLabel(isoDay(new Date(r.at)))}, ${time(r.at)}` }, { head: 'Who', cell: (r) => r.name }, { head: 'What', cell: (r) => r.action }, { head: 'Detail', cell: (r) => r.detail }]} /> : <Loading error={error} />;
}
