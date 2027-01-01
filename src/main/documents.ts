import type { DailyReport } from '../core/modules/reports';
import type { OrderView } from '../core/modules/orders';
import type { Receipt } from '../core/modules/credit';
import type { ReturnView } from '../core/modules/returns';
import type { Settings } from '../core/modules/settings';
import type { ResultOf } from '../core/service';
import { CHANNELS, count, isPlatform, longDay, METHODS, percent, qty, rupees, time } from '../shared/format';

/** Everything printed is built here as plain HTML. All text from people is escaped. */
const e = (s: string | number) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const amount = (paise: number) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (day: string) => day.split('-').reverse().join('/');
const page = (css: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style></head><body>${body}</body></html>`;

const slipCss = (paper: 80 | 58) => `
  @page { margin: 0; } * { box-sizing: border-box; }
  body { width: ${paper === 80 ? 72 : 48}mm; margin: 0; padding: 2mm ${paper === 80 ? 2 : 0}mm 6mm; color: #000; background: #fff; font: ${paper === 80 ? 12 : 11}px/1.35 'Segoe UI', 'Nirmala UI', Mukta, sans-serif; }
  h1 { font-size: 17px; line-height: 1.2; margin: 0; } p { margin: 0; } .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; } table { width: 100%; border-collapse: collapse; } td, th { padding: 1px 0; vertical-align: top; text-align: left; font-weight: 400; }
  td.r, th.r { text-align: right; padding-left: 6px; } .b, .b td { font-weight: 700; } .big td { font-size: 16px; font-weight: 700; padding-top: 3px; } .s { font-size: 10px; }
  .kot td { font-size: 17px; font-weight: 700; padding: 3px 0; line-height: 1.2; } .kot td:first-child { width: 34px; } .note { font-size: 13px; font-weight: 400; } .void { border: 2px solid #000; font-size: 16px; font-weight: 700; text-align: center; margin: 4px 0; }`;

export function billHtml(o: OrderView, s: Settings, paper: 80 | 58): string {
  const platform = isPlatform(o.channel);
  const registered = o.tax_mode === 'regular';
  const title = o.status === 'open' ? 'Estimate, not a bill' : platform ? `${CHANNELS[o.channel]} order` : registered ? 'Tax invoice' : o.tax_mode === 'composition' ? 'Bill of supply' : 'Bill';
  const row = (a: string, b: string, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
  const half = (bp: number) => `${bp / 200}%`;
  return page(slipCss(paper), `
    <div class="c"><h1>${e(s.restaurantName)}</h1>${s.address ? `<p>${e(s.address)}</p>` : ''}${s.phone ? `<p>Phone ${e(s.phone)}</p>` : ''}
    ${s.gstin && s.gstScheme !== 'unregistered' ? `<p>GSTIN ${e(s.gstin)}</p>` : ''}${s.fssai ? `<p>FSSAI ${e(s.fssai)}</p>` : ''}</div>
    <hr><p class="c b">${e(title)}</p>${o.status === 'void' ? '<p class="void">CANCELLED</p>' : ''}
    <table>${row(o.bill_no ? `No. ${e(o.bill_no)}` : 'Not billed yet', e(new Date(o.billed_at ?? o.opened_at).toLocaleDateString('en-IN')))}
    ${row(o.workflow === 'shop' ? 'Counter sale' : o.table_name ? `Table ${e(o.table_name)}` : e(CHANNELS[o.channel]), e(time(o.billed_at ?? o.opened_at)))}</table>
    ${platform && o.platform_ref ? `<p>Order ID ${e(o.platform_ref)}</p>` : ''}
    ${[o.customer_name, o.customer_phone, o.customer_address, o.customer_gstin && `GSTIN ${o.customer_gstin}`].filter(Boolean).map((x) => `<p>${e(x as string)}</p>`).join('')}
    <hr><table><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr>
    ${o.lines.map((l) => `<tr><td>${e(l.name)}${l.hsn && registered ? `<div class="s">HSN ${e(l.hsn)}</div>` : ''}</td><td class="r">${l.weight === null ? l.qty : `${l.qty > 1 ? `${l.qty} × ` : ''}${(l.weight / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${l.unit === 'ml' ? 'l' : 'kg'}`}</td><td class="r">${amount(l.rate ?? l.price)}</td><td class="r">${amount(l.price * l.qty)}</td></tr>`).join('')}</table>
    <hr><table>${o.discount || o.rates.length || o.round_off ? row('Subtotal', amount(o.subtotal)) : ''}${o.discount ? row('Discount', `-${amount(o.discount)}`) : ''}
    ${o.rates.length && (s.pricesIncludeTax || o.discount) ? row('Taxable value', amount(o.taxable)) : ''}
    ${o.rates.filter((r) => r.gstBp).map((r) => row(`CGST ${half(r.gstBp)}`, amount(r.cgst)) + row(`SGST ${half(r.gstBp)}`, amount(r.sgst))).join('')}
    ${o.round_off ? row('Round off', amount(o.round_off)) : ''}${row('Total', `₹${amount(o.total)}`, 'big')}</table>
    ${(o.payments.length || o.credit) && !platform ? `<table>${o.payments.map((p) => row(`Paid by ${METHODS[p.method]}`, amount(p.amount))).join('')}${o.credit ? row('Udhaar, to be paid', amount(o.credit), 'b') + (o.due_day ? row('Pay by', e(date(o.due_day))) : '') : ''}${o.returns.map((r) => row(`Returned, ${e(r.no)}`, `-${amount(r.total)}`)).join('')}${o.credit && o.status === 'paid' && o.due !== o.credit ? row('Still open today', amount(o.due), 'b') : ''}</table>` : ''}
    ${platform ? `<p class="s">GST on this order is paid by ${CHANNELS[o.channel]} under section 9(5) of the CGST Act. This is not a tax invoice.</p>` : ''}
    ${registered && o.workflow === 'restaurant' ? '<p class="s">SAC 996331</p>' : ''}
    ${o.tax_mode === 'composition' ? '<p class="s">Composition taxable person, not eligible to collect tax on supplies.</p>' : ''}
    ${s.receiptFooter ? `<hr><p class="c">${e(s.receiptFooter)}</p>` : ''}`);
}

export function returnHtml(r: ReturnView, s: Settings, paper: 80 | 58): string {
  const row = (a: string, b: string, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
  return page(slipCss(paper), `
    <div class="c"><h1>${e(s.restaurantName)}</h1>${s.address ? `<p>${e(s.address)}</p>` : ''}${s.phone ? `<p>Phone ${e(s.phone)}</p>` : ''}
    ${s.gstin && s.gstScheme !== 'unregistered' ? `<p>GSTIN ${e(s.gstin)}</p>` : ''}</div>
    <hr><p class="c b">${r.tax_mode === 'regular' ? 'Credit note' : 'Return slip'}</p>
    <table>${row(`No. ${e(r.no)}`, date(r.day))}${row(`For bill ${e(r.bill_no)}`, date(r.bill_day))}</table>
    ${[r.customer_name, r.customer_phone, r.customer_gstin && `GSTIN ${r.customer_gstin}`].filter(Boolean).map((x) => `<p>${e(x as string)}</p>`).join('')}
    <p>Reason: ${e(r.reason)}</p>
    <hr><table><tr><th>Returned</th><th class="r">Qty</th><th class="r">Amount</th></tr>
    ${r.lines.map((l) => `<tr><td>${e(l.name)}${l.hsn && r.tax_mode === 'regular' ? `<div class="s">HSN ${e(l.hsn)}</div>` : ''}</td><td class="r">${l.weight === null ? l.qty : `${l.qty > 1 ? `${l.qty} × ` : ''}${(l.weight / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${l.unit === 'ml' ? 'l' : 'kg'}`}</td><td class="r">${amount(l.amount)}</td></tr>`).join('')}</table>
    <hr><table>${r.rates.length ? row('Taxable value', amount(r.taxable)) : ''}${r.rates.map((x) => row(`CGST ${x.gstBp / 200}%`, amount(x.cgst)) + row(`SGST ${x.gstBp / 200}%`, amount(x.sgst))).join('')}
    ${r.round_off ? row('Round off', amount(r.round_off)) : ''}${row('Total', `₹${amount(r.total)}`, 'big')}</table>
    <table>${r.refunds.map((p) => row(p.method === 'account' ? 'Taken off the account' : `Given back by ${METHODS[p.method]}`, amount(p.amount))).join('')}</table>
    <hr><p class="s">Customer signature</p><p>&nbsp;</p>`);
}

export function receiptHtml(r: Receipt, s: Settings, paper: 80 | 58): string {
  const row = (a: string, b: string, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
  return page(slipCss(paper), `
    <div class="c"><h1>${e(s.restaurantName)}</h1>${s.address ? `<p>${e(s.address)}</p>` : ''}${s.phone ? `<p>Phone ${e(s.phone)}</p>` : ''}</div>
    <hr><p class="c b">${r.amount < 0 ? 'Paid to customer' : 'Payment receipt'}</p>${r.reversed ? '<p class="void">CANCELLED</p>' : ''}
    <table>${row(`No. ${e(r.no)}`, e(date(r.day)))}</table><p>${r.amount < 0 ? 'To' : 'From'} ${e(r.customer)}${r.phone ? `, ${e(r.phone)}` : ''}</p>
    <hr><table>${row(METHODS[r.method], `₹${amount(Math.abs(r.amount))}`, 'big')}${row(r.balance >= 0 ? 'Still to be paid' : 'Kept on the account', amount(Math.abs(r.balance)))}</table>
    ${r.reference ? `<p>Reference ${e(r.reference)}</p>` : ''}${r.note ? `<p>${e(r.note)}</p>` : ''}
    <hr><p class="c">Thank you.</p>`);
}

const ENTRY: Record<string, string> = { opening: 'Opening balance', debit: 'Correction', credit: 'Correction', sale: 'Bill', payment: 'Paid with the bill', cancelled: 'Bill cancelled', return: 'Goods returned', refund: 'Money given back', collection: 'Payment received', reversal: 'Receipt cancelled', payout: 'Paid out' };
export function statementHtml(l: ResultOf<'credit.ledger'>, s: Settings): string {
  const tr = (x: string[], cls = '') => `<tr class="${cls}">${x.map((v, i) => `<td${i > 2 ? ' class="r"' : ''}>${v}</td>`).join('')}</tr>`;
  const signed = (n: number) => `${n < 0 ? '-' : ''}${amount(Math.abs(n))}`;
  return page(`@page { size: A4; margin: 14mm; } body { margin: 0; font: 12px/1.45 'Segoe UI', 'Nirmala UI', Mukta, sans-serif; color: #15242a; } h1 { font-size: 20px; margin: 0; } h2 { font-size: 15px; margin: 18px 0 4px; } p { margin: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; } thead { display: table-header-group; } tr { break-inside: avoid; } td, th { padding: 4px 6px 4px 0; border-bottom: 1px solid #d5dcde; text-align: left; vertical-align: top; } .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; } .b td { font-weight: 700; } .due { margin-top: 16px; padding: 10px 12px; border: 1px solid #15242a; font-size: 15px; font-weight: 700; }`, `
    <h1>${e(s.restaurantName)}</h1><p>${e([s.address, s.phone && `Phone ${s.phone}`, s.gstScheme !== 'unregistered' && s.gstin && `GSTIN ${s.gstin}`].filter(Boolean).join(', '))}</p>
    <h2>Account statement, ${e(l.customer.name)}</h2><p>${e([l.customer.phone, l.customer.address, l.customer.gstin && `GSTIN ${l.customer.gstin}`].filter(Boolean).join(', '))}</p><p>${e(date(l.from))} to ${e(date(l.to))}. All amounts in rupees.</p>
    <table><thead><tr><th>Date</th><th>Number</th><th>What</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th></tr></thead><tbody>
    ${tr([e(date(l.from)), '', 'Balance before', '', '', signed(l.opening)], 'b')}
    ${l.rows.map((r) => tr([e(date(r.day)), e(r.no), e([ENTRY[r.kind], r.method && METHODS[r.method], r.kind !== 'opening' && r.text].filter(Boolean).join(', ')), r.debit ? amount(r.debit) : '', r.credit ? amount(r.credit) : '', signed(r.balance)])).join('')}
    ${tr([e(date(l.to)), '', 'Balance at the end', '', '', signed(l.closing)], 'b')}</tbody></table>
    <p class="due">${l.now > 0 ? `To be paid today: ₹${amount(l.now)}${l.overdue ? ` (₹${amount(l.overdue)} overdue)` : ''}` : l.now < 0 ? `Your credit with us: ₹${amount(-l.now)}` : 'Nothing to be paid'}</p>
    ${l.dues.length ? `<h2>Open amounts</h2><table><tr><th>Number</th><th>Date</th><th>Due</th><th class="r">Open</th></tr>${l.dues.map((d) => `<tr><td>${e(d.no)}</td><td>${e(date(d.day))}</td><td>${e(date(d.due))}</td><td class="r">${amount(d.left)}</td></tr>`).join('')}</table>` : ''}`);
}

export function kitchenHtml(t: ResultOf<'orders.sendToKitchen'>, paper: 80 | 58): string {
  return page(slipCss(paper), `
    <div class="c"><h1>${e(t.table ? `Table ${t.table}` : CHANNELS[t.channel])}</h1><p>Order ${t.orderId}${t.platformRef ? `, ID ${e(t.platformRef)}` : ''}${t.customer ? `, ${e(t.customer)}` : ''}</p>
    <p>${e(time(t.at))}, ${e(t.staff)}</p></div><hr>
    <table class="kot">${t.lines.map((l) => `<tr><td>${l.qty}</td><td>${e(l.name)}${l.note ? `<div class="note">${e(l.note)}</div>` : ''}</td></tr>`).join('')}</table>`);
}

export function dailyHtml(r: DailyReport, label: (text: string) => string = (x) => x, speak = label): string {
  const s = r.summary;
  const table = (head: string[], rows: string[][]) => (rows.length ? `<table><tr>${head.map((h, i) => `<th${i ? ' class="r"' : ''}>${e(label(h))}</th>`).join('')}</tr>${rows.map((x) => `<tr>${x.map((v, i) => `<td${i ? ' class="r"' : ''}>${e(v)}</td>`).join('')}</tr>`).join('')}</table>` : '<p>None</p>');
  const block = (title: string, body: string) => `<section><h2>${e(label(title))}</h2>${body}</section>`;
  return page(`@page { size: A4; margin: 14mm; } body { margin: 0; font: 12px/1.45 'Segoe UI', 'Nirmala UI', Mukta, sans-serif; color: #15242a; }
    h1 { font-size: 22px; margin: 0; } h2 { font-size: 14px; margin: 0 0 4px; } section { break-inside: avoid; margin-top: 16px; } .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; }
    table { width: 100%; border-collapse: collapse; } td, th { padding: 3px 0; border-bottom: 1px solid #d5dcde; text-align: left; } .r { text-align: right; font-variant-numeric: tabular-nums; } p { margin: 0; } li { margin-bottom: 3px; } ul { margin: 0; padding-left: 18px; }`, `
    <h1>${e(r.restaurant)}</h1><p>Daily report, ${e(longDay(r.day))}</p>
    <div class="cols">
    ${block('Money', table(['', ''], [['Sales without GST', rupees(s.netSales)], [label('Ingredients') === 'Ingredients' ? 'Ingredients' : 'Cost of goods', rupees(-s.foodCost)], ['Wastage', rupees(-s.waste)], ['Stock count difference', rupees(-s.stockDifference)], ['Platform commission (estimate)', rupees(-s.commission)], ['Expenses', rupees(-s.expenses)], ['Profit', rupees(s.profit)]]))}
    ${block('Orders', table(['', ''], [['Orders', count(s.orders)], ['Average bill', rupees(s.averageBill)], ['GST collected', rupees(s.gst)], ['Discounts', rupees(s.discount)], ...(s.credit?.given ? [['Udhaar given', rupees(s.credit.given)]] : []), ...(s.credit?.collected ? [['Udhaar received', rupees(s.credit.collected)]] : []), ['Unpaid bills', `${s.unpaid.count}, ${rupees(s.unpaid.total)}`], ['Cancelled bills', `${s.cancelled.count}, ${rupees(s.cancelled.total)}`], ...(s.returns?.count ? [['Returns', `${s.returns.count}, ${rupees(s.returns.total)}`]] : []), ['Stock value', rupees(r.stockValue)]]))}
    ${block('Where orders came from', table(['', 'Orders', 'Sales'], s.byChannel.map((x) => [label('dish') !== 'dish' && x.channel === 'takeaway' ? 'Counter sale' : CHANNELS[x.channel], count(x.orders), rupees(x.sales)])))}
    ${block('Money received, with GST', table(['', 'Amount'], s.byMethod.map((x) => [METHODS[x.method], rupees(x.amount)])))}
    ${block('Best-selling dishes', table(['Dish', 'Sold', 'Sales', 'Food cost'], [...s.byItem].sort((a, b) => b.qty - a.qty).slice(0, 10).map((x) => [x.name, count(x.qty), rupees(x.sales), x.sales && x.cost ? percent(x.cost / x.sales) : ''])))}
    ${block('Buy next', table(['Ingredient', 'Amount', 'Supplier'], r.buy.slice(0, 14).map((x) => [x.name, qty(x.qty, x.unit), x.supplier ?? ''])))}
    </div>
    ${s.salesWithoutRecipe ? `<section><p>${e(rupees(s.salesWithoutRecipe))} ${label('of sales came from dishes without a recipe, so the real profit is lower.')}</p></section>` : ''}
    ${block('What stands out', `<ul>${r.insights.map((i) => `<li><b>${e(speak(i.title))}.</b> ${e(speak(i.detail))}</li>`).join('')}</ul>`)}`);
}
