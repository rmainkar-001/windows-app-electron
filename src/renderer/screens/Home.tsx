import { count, dayLabel, longDay, money, qty, rupees } from '../../shared/format';
import { useManager, useQuery, useUser } from '../api';
import { BarChart, Button, Empty, Figure, Loading, Page, Panel, Ranking, Tag } from '../ui';
import { inShop, t } from '../words';
import type { Go } from '../main';

export function Home({ go }: { go: Go }) {
  const { data: d, error } = useQuery('home.get', {});
  const user = useUser();
  const manager = useManager();
  if (!d) return <Page title="Today"><Loading error={error} /></Page>;
  const todo = [
    manager && !d.setup.dishes && { text: inShop() ? 'Add your products and prices' : 'Add your dishes and prices', to: inShop() ? 'products' as const : 'menu' as const },
    manager && !inShop() && d.setup.dishes > 0 && !d.setup.ingredients && { text: 'Add your ingredients, so stock and food cost can be tracked', to: 'stock' as const },
    manager && !inShop() && d.setup.ingredients > 0 && d.setup.recipes < d.setup.dishes && { text: `Add recipes: ${d.setup.dishes - d.setup.recipes} of ${d.setup.dishes} dishes have none, so profit is incomplete`, to: 'menu' as const },
    d.unpaid.count > 0 && { text: `${d.unpaid.count} unpaid today, ${money(d.unpaid.total)}`, to: 'bills' as const },
    !!d.udhaar?.followUps && { text: `Ask ${d.udhaar.followUps} ${d.udhaar.followUps === 1 ? 'customer' : 'customers'} for udhaar today`, to: 'customers' as const, tab: 'udhaar' },
    !!d.udhaar?.overdue && { text: `${money(d.udhaar.overdue)} udhaar is overdue, from ${d.udhaar.late} ${d.udhaar.late === 1 ? 'customer' : 'customers'}`, to: 'customers' as const, tab: 'udhaar' },
    d.purchasesToSend > 0 && { text: `${d.purchasesToSend} purchase ${d.purchasesToSend === 1 ? 'order is' : 'orders are'} ready to send`, to: 'purchases' as const },
    d.waste.count > 0 && { text: `${d.waste.count} ${t('ingredients')} may go to waste, worth ${rupees(d.waste.value)}`, to: 'analysis' as const, tab: 'waste' },
  ].filter((x) => !!x);
  const usual = d.sales !== null && d.usualByNow ? (d.sales - d.usualByNow) / d.usualByNow : null;
  return (
    <Page title={longDay(d.day)} actions={<Button kind="main" onClick={() => go(inShop() ? 'shop' : 'billing')}>{inShop() ? 'New bill' : 'New order'}</Button>}>
      <div className="figures">
        {d.sales !== null && <Figure label="Sales today, without GST" value={rupees(d.sales)} note={usual === null ? undefined : `${Math.abs(Math.round(usual * 100))}% ${usual >= 0 ? 'above' : 'below'} usual at this time`} />}
        <Figure label="Bills" value={count(d.orders)} note={`${d.openOrders} open now`} />
        {d.averageBill !== null && <Figure label="Average bill" value={rupees(d.averageBill)} />}
        {d.profitBeforeExpenses !== null && <Figure label="Left after ingredients" value={rupees(d.profitBeforeExpenses)} note="before rent, pay and other expenses" bad={d.profitBeforeExpenses < 0} />}
        {d.expectedToday !== null && <Figure label="Expected today" value={rupees(d.expectedToday)} note={`Tomorrow about ${rupees(d.expectedTomorrow ?? 0)}`} />}
        {!!d.udhaar?.outstanding && <Figure label="Customers owe you" value={rupees(d.udhaar.outstanding)} note={d.udhaar.over ? `${d.udhaar.over} above the limit` : undefined} />}
        <Figure label="Clocked in" value={count(d.working)} />
      </div>
      {todo.length > 0 && <Panel title="Needs attention"><ul className="todo">{todo.map((x) => <li key={x.text}><button type="button" onClick={() => go(x.to, 'tab' in x ? x.tab : undefined)}>{x.text}</button></li>)}</ul></Panel>}
      <div className="split">
        {manager && <Panel title="Sales in the last 14 days" className="two">
          {d.week.some((x) => x.sales) ? <BarChart label="Sales per day" format={rupees} bars={d.week.map((x) => ({ key: x.day, label: dayLabel(x.day).split(',')[0]!, value: x.sales, tip: `${dayLabel(x.day)}: ${rupees(x.sales)}, ${x.orders} bills`, soft: x.day === d.day }))} /> : <Empty>Sales appear here after the first bill.</Empty>}
        </Panel>}
        <Panel title="Best sellers today"><Ranking empty="No bills yet today." rows={d.topDishes.map((x) => ({ key: x.name, name: x.name, value: x.qty, text: count(x.qty) }))} /></Panel>
        <Panel title="Low stock">
          {d.lowStock.length ? <ul className="lines">{d.lowStock.slice(0, 8).map((s) => <li key={s.id}><span>{s.name}</span><span>{qty(s.stock, s.unit)} <Tag tone={s.state === 'out' ? 'bad' : 'warn'}>{s.state === 'out' ? 'Finished' : 'Low'}</Tag></span></li>)}</ul> : <Empty>{d.setup.ingredients ? 'Nothing is low.' : 'No ingredients yet.'}</Empty>}
          {manager && d.lowStock.length > 0 && <Button onClick={() => go('purchases')}>See what to buy</Button>}
        </Panel>
      </div>
      {!manager && <p className="muted">Signed in as {user.name}.</p>}
    </Page>
  );
}
