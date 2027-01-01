import { useState } from 'react';
import { CHANNELS, count, dayLabel, hourLabel, METHODS, money, percent, qty, rupees } from '../../shared/format';
import { useQuery } from '../api';
import { inShop, t } from '../words';
import { BarChart, Empty, Figure, Loading, Page, Panel, RangePicker, rangeOf, Ranking, Table, Tabs, Tag } from '../ui';

export const ANALYSIS = { sales: 'Sales and profit', forecast: 'Forecast', cost: 'Food cost', menu: 'Menu', waste: 'Wastage' };
export type AnalysisTab = keyof typeof ANALYSIS;
export function Analysis({ start }: { start?: string }) {
  const [tab, setTab] = useState<AnalysisTab>(start && Object.hasOwn(ANALYSIS, start) ? start as AnalysisTab : 'sales');
  return <Page title="Analysis" actions={<Tabs label="Show" value={tab} options={ANALYSIS} onChange={setTab} />}>{tab === 'sales' && <Sales />}{tab === 'forecast' && <Forecast />}{tab === 'cost' && <FoodCost />}{tab === 'menu' && <MenuGroups />}{tab === 'waste' && <Waste />}</Page>;
}

function Sales() {
  const [range, setRange] = useState(rangeOf('days30'));
  const { data, error } = useQuery('analysis.sales', range);
  const s = data?.now;
  const against = (now: number, before: number) => (before > 0 ? `${now >= before ? '+' : ''}${percent((now - before) / before)} on the period before` : undefined);
  return (
    <>
      <RangePicker value={range} onChange={setRange} />
      {!data || !s ? <Loading error={error} /> : <>
        <div className="figures">
          <Figure label="Sales without GST" value={rupees(s.netSales)} note={against(s.netSales, data.before.netSales)} /><Figure label="Profit" value={rupees(s.profit)} bad={s.profit < 0} note={against(s.profit, data.before.profit)} />
          <Figure label="Bills" value={count(s.orders)} note={against(s.orders, data.before.orders)} /><Figure label="Average bill" value={rupees(s.averageBill)} />
        </div>
        <Panel title="What stands out"><ul className="insights">{data.insights.map((i) => <li key={i.title} className={i.tone}><strong>{i.title}</strong><span>{i.detail}</span></li>)}</ul></Panel>
        <div className="split">
          <Panel title="Sales per day" className="two"><BarChart label="Sales per day" format={rupees} bars={s.byDay.map((d) => ({ key: d.day, label: dayLabel(d.day).replace(/^\w+, /, ''), value: d.sales, tip: `${dayLabel(d.day)}: ${rupees(d.sales)}, ${d.orders} bills` }))} /></Panel>
          <Panel title="Where the money goes"><ul className="lines">{([['Sales without GST', s.netSales], [inShop() ? 'Cost of goods' : 'Ingredients', -s.foodCost], ['Wastage', -s.waste], ['Stock count difference', -s.stockDifference], ...(inShop() ? [] : [['Swiggy and Zomato commission (estimate)', -s.commission]]), ...s.byExpense.map((e) => [e.category, -e.amount])] as [string, number][]).map(([k, v]) => <li key={k}><span>{k}</span><span>{rupees(v)}</span></li>)}<li className="strong"><span>Profit</span><span>{rupees(s.profit)}</span></li></ul><p className="muted small">Only expenses that were entered are included.</p></Panel>
          <Panel title="By hour"><BarChart label="Sales by hour" format={rupees} bars={s.byHour.map((h) => ({ key: String(h.hour), label: hourLabel(h.hour), value: h.sales, tip: `${hourLabel(h.hour)}: ${rupees(h.sales)}, ${h.orders} bills` }))} /></Panel>
          {!inShop() && <Panel title="By type of order"><Ranking rows={s.byChannel.map((x) => ({ key: x.channel, name: CHANNELS[x.channel], value: x.sales, text: rupees(x.sales), note: `${count(x.orders)} orders` }))} /></Panel>}
          <Panel title="By category"><Ranking rows={s.byCategory.map((x) => ({ key: x.name, name: x.name, value: x.sales, text: rupees(x.sales) }))} /></Panel>
          <Panel title="Money received, with GST"><Ranking rows={s.byMethod.map((x) => ({ key: x.method, name: METHODS[x.method], value: x.amount, text: rupees(x.amount) }))} /></Panel>
        </div>
      </>}
    </>
  );
}

const DAYS = { 7: '7 days', 14: '14 days', 30: '30 days' };
function Forecast() {
  const [days, setDays] = useState<'7' | '14' | '30'>('7');
  const { data, error } = useQuery('analysis.forecast', { days: Number(days) });
  if (!data) return <Loading error={error} />;
  if (data.historyDays < 7) return <Empty>The forecast starts after 7 full days of billing. So far there are {data.historyDays}.</Empty>;
  return (
    <>
      <Tabs label="Look ahead" value={days} options={DAYS as unknown as Record<'7' | '14' | '30', string>} onChange={setDays} />
      <div className="figures"><Figure label={`Expected sales, ${days} days`} value={rupees(data.days.reduce((s, d) => s + d.sales, 0))} note="with today, without GST" /><Figure label="Expected bills" value={count(data.days.reduce((s, d) => s + d.orders, 0))} /><Figure label="Typical error per day" value={data.error === null ? 'Not known yet' : `± ${rupees(data.error)}`} note={data.error === null ? 'needs about 3 weeks of sales' : 'measured on your own past days'} /></div>
      <Panel title="Last 21 days, and what to expect"><BarChart label="Sales, past and expected" format={rupees} bars={[...data.history.map((d) => ({ key: d.day, label: dayLabel(d.day).replace(/^\w+, /, ''), value: d.sales, tip: `${dayLabel(d.day)}: ${rupees(d.sales)}` })), ...data.days.map((d) => ({ key: `f${d.day}`, label: dayLabel(d.day).replace(/^\w+, /, ''), value: d.sales, tip: `${dayLabel(d.day)}: about ${rupees(d.sales)} expected`, soft: true }))]} /><p className="muted small">Light bars are expected. Festivals, weather and events are not known to the app, so adjust for them yourself.</p></Panel>
      <div className="split">
        <Panel title={inShop() ? 'Products likely to sell' : 'Dishes to prepare for'}><Table rows={data.items} id={(r) => r.id} columns={[{ head: 'Dish', cell: (r) => r.name }, { head: 'Today', right: true, cell: (r) => r.perDay[0] }, { head: 'Tomorrow', right: true, cell: (r) => r.perDay[1] }, { head: `${days} days`, right: true, cell: (r) => count(r.qty), sort: (r) => r.qty }]} /></Panel>
        <Panel title={inShop() ? 'Stock you will need' : 'Ingredients you will need'}><Table rows={data.ingredients} id={(r) => r.id} empty={inShop() ? 'Nothing expected yet.' : 'Add recipes to see this.'} columns={[{ head: 'Ingredient', cell: (r) => r.name }, { head: 'Need', right: true, cell: (r) => qty(r.unit === 'pcs' ? Math.ceil(r.need) : r.need, r.unit) }, { head: 'In stock', right: true, cell: (r) => qty(r.stock, r.unit) }, { head: '', cell: (r) => (r.stock < r.need ? <Tag tone="warn">Short</Tag> : '') }]} /></Panel>
      </div>
    </>
  );
}

function FoodCost() {
  const { data, error } = useQuery('analysis.foodCost', {});
  const settings = useQuery('settings.get', {});
  if (!data || !settings.data) return <Loading error={error ?? settings.error} />;
  const target = settings.data.foodCostTarget / 100;
  return <><p className="muted">{inShop() ? 'At average purchase prices.' : "At today's average ingredient prices."} Your target is {settings.data.foodCostTarget}% (change it in Settings).</p>
    <Table rows={data} id={(r) => r.id} empty="Add dishes first." columns={[{ head: 'Dish', cell: (r) => r.name, sort: (r) => r.name }, { head: 'Category', cell: (r) => r.category, sort: (r) => r.category }, { head: 'Price without GST', right: true, cell: (r) => money(r.net), sort: (r) => r.net }, { head: inShop() ? 'Cost' : 'Ingredients', right: true, cell: (r) => (r.cost === null ? <Tag tone="warn">{t('No recipe')}</Tag> : money(r.cost)), sort: (r) => r.cost ?? -1 }, { head: 'Left per portion', right: true, cell: (r) => (r.margin === null ? '' : money(r.margin)), sort: (r) => r.margin ?? -1 }, { head: 'Food cost', right: true, cell: (r) => (r.share === null ? '' : <Tag tone={r.share > target ? 'bad' : 'good'}>{percent(r.share)}</Tag>), sort: (r) => r.share ?? -1 }]} /></>;
}

const GROUPS = { star: ['Stars', 'good'], popular: ['Popular, earns little', 'warn'], hidden: ['Earns well, sells little', 'plain'], weak: ['Weak', 'bad'], unknown: ['No recipe', 'warn'] } as const;
function MenuGroups() {
  const [days, setDays] = useState(30);
  const { data, error } = useQuery('analysis.menu', { days });
  if (!data) return <Loading error={error} />;
  return <><Tabs label="Period" value={String(days)} options={{ 30: '30 days', 90: '90 days', 180: '180 days' } as Record<string, string>} onChange={(v) => setDays(Number(v))} />
    <div className="figures">{(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => <Figure key={g} label={GROUPS[g][0]} value={count(data.rows.filter((r) => r.group === g).length)} />)}</div>
    <Table rows={data.rows} id={(r) => r.id} empty="Add dishes first." columns={[{ head: 'Dish', cell: (r) => <><strong>{r.name}</strong><small className="block">{r.advice}</small></>, sort: (r) => r.name }, { head: 'Group', cell: (r) => <Tag tone={GROUPS[r.group][1]}>{t(GROUPS[r.group][0])}</Tag>, sort: (r) => r.group }, { head: 'Sold', right: true, cell: (r) => count(r.qty), sort: (r) => r.qty }, { head: 'Left per portion', right: true, cell: (r) => (r.margin === null ? '' : money(r.margin)), sort: (r) => r.margin ?? -1 }, { head: 'Earned', right: true, cell: (r) => (r.profit === null ? '' : rupees(r.profit)), sort: (r) => r.profit ?? -1 }]} />
    <p className="muted small">{t('Each dish is compared with others in its category.')}</p></>;
}

function Waste() {
  const { data, error } = useQuery('analysis.waste', {});
  if (!data) return <Loading error={error} />;
  return <>
    <div className="figures"><Figure label="At risk or too much" value={rupees(data.risks.reduce((s, r) => s + r.value, 0))} /><Figure label="Wasted in 30 days" value={rupees(data.recorded.reduce((s, r) => s + r.value, 0))} /></div>
    <Panel title="Act on these"><Table rows={data.risks} id={(r) => `${r.ingredientId}-${r.expiry}-${r.kind}`} empty="No ingredient looks likely to go to waste." columns={[{ head: 'Ingredient', cell: (r) => <><strong>{r.name}</strong><small className="block">{r.advice}</small></> }, { head: 'Why', cell: (r) => <Tag tone={r.kind === 'expired' ? 'bad' : r.kind === 'expiring' ? 'warn' : 'plain'}>{r.kind === 'expired' ? 'Past its date' : r.kind === 'expiring' ? (r.daysLeft ? `${r.daysLeft} days left` : 'Last day') : 'Too much stock'}</Tag> }, { head: 'Amount', right: true, cell: (r) => qty(r.qty, r.unit) }, { head: 'Value', right: true, cell: (r) => rupees(r.value), sort: (r) => r.value }]} /></Panel>
    <Panel title="Most wasted in 30 days"><Ranking rows={data.byIngredient.map((r) => ({ key: r.name, name: r.name, value: r.value, text: rupees(r.value) }))} empty="No wastage recorded." /></Panel></>;
}
