// Opens the real app, sets up a restaurant by clicking, and visits every screen with sample data.
// Screenshots go to .e2e/screens. Run "npm run build" first.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '../..');
const work = join(root, '.e2e', 'screens');
const electron = createRequire(import.meta.url)('electron');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

async function open(name, PORT = 38931) {
  const data = join(work, name);
  const child = spawn(electron, [root, `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { stdio: 'ignore', env: { ...process.env, LOCALAPPDATA: join(data, 'local'), ...(process.platform !== 'win32' && { ELECTRON_DISABLE_SANDBOX: '1' }) } });
  let page;
  for (let i = 0; i < 120 && !page; i++) { await sleep(250); page = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l) => l.find((p) => p.type === 'page' && p.url.startsWith('file:'))).catch(() => undefined); }
  if (!page) throw new Error('The window did not open');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok) => { ws.onopen = ok; });
  const waiting = new Map();
  const problems = [];
  let n = 0;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result?.result?.value;
  };
  const app = {
    js, problems,
    async until(what, expression) { for (let i = 0; i < 100; i++) { if (await js(expression).catch(() => false)) return; await sleep(100); } await app.shot('failed'); throw new Error(`Not seen: ${what}\n${await js('document.body.innerText.slice(0, 1500)')}`); },
    text: (t) => app.until(t, `document.body.innerText.includes(${JSON.stringify(t)})`),
    /** Clicks a button by its visible text or label; the innermost open dialog wins. */
    async click(t) {
      const find = `(() => { const r = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document; const all = [...r.querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent !== null); const name = (b) => (b.getAttribute('aria-label') ?? b.innerText).replace(/\\s+/g, ' ').trim(); return all.find((b) => name(b) === ${JSON.stringify(t)}) ?? all.find((b) => name(b).startsWith(${JSON.stringify(t)})) ?? null; })()`;
      await app.until(`button "${t}"`, `!!${find}`);
      await js(`${find}.click()`);
      await sleep(120);
    },
    /** Like fill, for an input without a visible label. */
    async put(selector, value) {
      await app.until(selector, `!!document.querySelector(${JSON.stringify(selector)})`);
      await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    },
    async fill(label, value) {
      const find = `(() => { const r = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document; const l = [...r.querySelectorAll('label')].find((x) => x.innerText.trim().startsWith(${JSON.stringify(label)})); return (l && (l.control ?? r.querySelector('#' + CSS.escape(l.htmlFor)))) || r.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']'); })()`;
      await app.until(`field "${label}"`, `!!${find}`);
      await js(`(() => { const e = ${find}; const p = e.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement; const v = e.tagName === 'SELECT' ? ([...e.options].find((o) => o.text.startsWith(${JSON.stringify(value)})) ?? {}).value ?? ${JSON.stringify(value)} : ${JSON.stringify(value)}; Object.getOwnPropertyDescriptor(p.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
      await sleep(40);
    },
    async key(key) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 111 + Number(key.slice(1)), ...(key === 'Enter' && { text: '\r' }) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key }); },
    /** Real key presses, as a keyboard or a barcode scanner sends them. */
    async type(text) { for (const ch of text) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); } await app.key('Enter'); },
    async shot(file) { await sleep(350); const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(work, `${file}.png`), Buffer.from(r.result.data, 'base64')); },
    /** Anything wider than the window would need sideways scrolling. */
    overflow: () => js(`[...document.querySelectorAll('.screen, .page, .panel, dialog')].filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => e.className || e.tagName).join(',')`),
    async close() { ws.close(); child.kill(); await new Promise((ok) => child.once('exit', ok)); },
  };
  return app;
}
function check(ok, text) { if (!ok) throw new Error(`FAILED: ${text}`); console.log(`  ok  ${text}`); }

let app;
let second;
try {
  console.log('A new restaurant, from the first start');
  app = await open('main');
  await app.text('What do you want to open?'); await app.shot('01-welcome');
  await app.click('Start my business');
  await app.fill('Business name', 'Test Kitchen'); await app.fill('GST', 'Registered, charges'); await app.fill('GSTIN', '27ABCDE1234F1Z5');
  await app.fill('Number of tables', '6'); await app.fill('Your name', 'Asha'); await app.fill('Your PIN', '2468'); await app.fill('PIN again', '2468');
  await app.shot('02-setup'); await app.click('Start');
  await app.text('Add your dishes and prices');
  await app.click('Stock'); await app.click('Add ingredient'); await app.fill('Name', 'Paneer'); await app.fill('In stock now', '5'); await app.fill('Price per kg', '400'); await app.click('Save'); await app.text('5 kg');
  await app.click('Menu and recipes'); await app.click('Add category'); await app.fill('Name', 'Starters'); await app.click('Save'); await app.click('Add dish');
  await app.fill('Name', 'Paneer Tikka'); await app.fill('Price in', '260'); await app.fill('Add ingredient', 'Paneer'); await app.fill('Amount of Paneer', '200'); await app.click('Save'); await app.text('₹80.00');
  await app.click('Billing'); await app.click('1'); await app.js(`for (let i = 0; i < 3; i++) document.querySelector('.dishes button').click()`);
  await app.text('₹819.00'); check(true, 'three fast taps count as three, with 5% GST: ₹819');
  await app.click('Send to kitchen'); await app.text('Free'); await app.click('1'); await app.click('Take payment'); await app.click('Cash');
  await app.click('Bills and orders'); await app.text('/00001'); await app.text('₹819.00');
  await app.click('Stock'); await app.text('4.4 kg'); check(true, 'stock went from 5 kg to 4.4 kg');
  await app.click('Billing'); await app.click('+ Swiggy'); await app.click('Paneer Tikka'); await app.click('Order ID'); await app.fill('Order ID', 'SW-1'); await app.click('Save'); await app.text('₹260.00'); await app.click('Complete order');
  await app.click('Bills and orders'); await app.text('ON'); check(!(await app.js(`document.body.innerText`)).includes('₹273.00'), 'no GST added on a Swiggy order');
  await app.click('Sign out'); await app.fill('PIN', '1111'); await app.click('Sign in'); await app.text('That PIN is not right.'); await app.fill('PIN', '2468'); await app.click('Sign in'); await app.text('Bills');
  check(true, 'wrong PIN refused, right PIN accepted');
  await app.click('Settings'); await app.click('Backup'); await app.click('Back up now'); await app.text('Last backup');
  check(readdirSync(join(work, 'main', 'backups')).length === 1, 'backup file made');
  check(!app.problems.length, `no errors in the page ${app.problems.join('\n')}`);
  await app.close();
  app = await open('main'); await app.click('Open my business'); await app.text('Test Kitchen'); await app.fill('PIN', '2468'); await app.click('Sign in'); await app.click('Bills and orders'); await app.text('₹819.00'); check(true, 'data is still there after a restart');

  console.log('A second billing counter');
  await app.click('Settings'); await app.click('Counter PCs'); await app.click('Turn on'); await app.until('code', `/^.{4}-/.test(document.querySelector('.code')?.innerText ?? '')`);
  const code = await app.js(`document.querySelector('.code').innerText`);
  second = await open('counter', 38932);
  await second.click('Use as a second'); await second.fill('Address', '127.0.0.1'); await second.fill('Connection code', code.replace(/^./, (c) => (c === '0' ? '1' : '0'))); await second.click('Connect'); await second.text('No connection'); check(true, 'wrong code refused');
  await second.fill('Connection code', code); await second.click('Connect'); await second.text('Enter the PIN of Asha'); await second.fill('PIN', '2468'); await second.click('Sign in');
  await second.click('Billing'); await second.click('2'); await second.click('Paneer Tikka'); await second.text('₹273.00');
  await app.click('Billing'); await app.text('₹273.00'); check(true, 'an order on the counter shows on the main PC');
  check(!second.problems.length, `no errors on the counter ${second.problems.join('\n')}`);
  await second.close(); second = await open('counter', 38932); await second.click('Use as a second'); await second.text('Enter the PIN of Asha'); check(true, 'the counter connects again without typing the code');
  await second.close();
  const saved = join(work, 'counter', 'device.json');
  writeFileSync(saved, readFileSync(saved, 'utf8').replace(/"counterCode": "[^"]*"/, '"counterCode": "enc:AAAA"'));
  second = await open('counter', 38932); await second.click('Use as a second'); await second.text('The saved connection code cannot be read'); await second.click('Enter a new address'); await second.fill('Connection code', code); await second.click('Connect'); await second.text('Enter the PIN of Asha'); check(true, 'a damaged code asks for the code again');
  await second.close(); second = undefined; await app.close();

  console.log('Two branches sharing a folder');
  const shared = join(work, 'shared'); mkdirSync(shared);
  const id = (n) => `${n}23e4567-e89b-42d3-a456-426614174000`;
  const file = join(work, 'main', 'device.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), share: false, branchId: id(1), branchFolder: shared }));
  const now = new Date(Date.now() - 4 * 3_600_000);
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  writeFileSync(join(shared, `branch-${id(2)}.json`), JSON.stringify({ version: 1, id: id(2), restaurant: 'Test Kitchen', branch: 'Second branch', updatedAt: Date.now(), lowStock: 0, days: [{ day, sales: 123400, orders: 3, foodCost: 30000, waste: 0, stockDifference: 0, commission: 0, expenses: 0, profit: 93400 }] }));
  const before = readFileSync(file, 'utf8');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(before), share: true, code: 'enc:AAAA' }));
  app = await open('main'); await app.click('Open my business'); await app.fill('PIN', '2468'); await app.click('Sign in'); await app.click('Settings'); await app.click('Counter PCs'); await app.text('sharing was turned off'); check(!JSON.parse(readFileSync(file, 'utf8')).share, 'sharing stops when the code is damaged');
  await app.close(); writeFileSync(file, before);
  app = await open('main'); await app.click('Open my business'); await app.fill('PIN', '2468'); await app.click('Sign in'); await app.click('Branches'); await app.text('Second branch'); await app.text('₹1,234'); check(true, 'the other branch is in the table');
  for (let i = 0; i < 90 && !readdirSync(shared).includes(`branch-${id(1)}.json`); i++) await sleep(1000);
  const mine = JSON.parse(readFileSync(join(shared, `branch-${id(1)}.json`), 'utf8'));
  check(mine.days.at(-1).sales === 104000, 'this branch saved its own sales in the folder (₹1,040)');
  app = app && await (async () => { await app.close(); return open('main'); })();
  await app.text('Open my business'); await app.text('Look around with sample data'); await app.text('Use as a second billing counter'); await app.shot('03-choices'); check(true, 'the three choices show at every start');
  await app.click('Look around with sample data'); await app.click('Sample restaurant'); await app.text('Sales in the last 14 days'); await app.click('Open my own business'); await app.click('Open my business'); await app.text('Test Kitchen'); await app.click('← Other choices'); await app.click('Open my business');
  await app.fill('PIN', '2468'); await app.click('Sign in'); await app.click('Bills and orders'); await app.click('7 days'); await app.text('₹819.00'); check(true, 'sample data opens and closes, own data is kept');
  await app.close();

  console.log('Every screen, with sample data');
  app = await open('demo');
  await app.click('Look around with sample data'); await app.click('Sample restaurant');
  const see = async (name, text) => { await app.text(text); await app.shot(name); const o = await app.overflow(); check(!o, `${name}${o ? ` is too wide: ${o}` : ''}`); };
  await see('10-today', 'Best sellers today');
  await app.click('Billing'); await see('11-tables', 'Other open orders'); await app.click('+ Takeaway'); await app.click('Butter Naan'); await app.click('Chicken Biryani'); await see('12-order', 'Subtotal'); await app.click('Take payment'); await see('13-payment', 'Cash received'); await app.click('Back'); 
  await app.click('Bills and orders'); await app.click('7 days'); await see('14-bills', 'Zomato');
  await app.click('Menu and recipes'); await see('15-menu', 'Ingredients cost'); await app.click('Paneer Tikka'); await see('16-dish', 'Recipe for one portion'); await app.click('Cancel');
  await app.click('Stock'); await see('17-stock', 'Stock value'); await app.click('Record wastage'); await see('18-wastage', 'What was wasted'); await app.click('Cancel');
  await app.click('Purchases'); await see('19-buy', 'Create purchase orders'); await app.click('Create purchase orders'); await see('20-purchase-orders', 'Draft'); await app.js(`document.querySelector('.row-link').click()`); await see('21-purchase-order', 'Goods arrived'); await app.click('Goods arrived'); await see('22-receive', 'Use by'); await app.click('Add to stock'); await app.text('Received'); await app.click('Close');
  await app.click('Suppliers'); await see('23-suppliers', 'Bought in total'); await app.click('Compare prices'); await see('24-prices', 'Cheapest');
  await app.click('Staff'); await see('25-attendance', 'clocked in now'); await app.click('Shifts'); await see('26-shifts', 'Week after'); await app.click('Hours and sales'); await see('27-work', 'Sales per hour'); await app.click('People'); await see('28-people', 'Access');
  await app.click('Analysis'); await see('29-sales', 'What stands out'); await app.click('Forecast'); await see('30-forecast', 'Typical error'); await app.click('Food cost'); await see('31-food-cost', 'Your target'); await app.click('Menu'); await app.click('Analysis'); await app.js(`[...document.querySelectorAll('.tabs button')].find((b) => b.innerText === 'Menu').click()`); await see('32-menu-groups', 'Stars'); await app.js(`[...document.querySelectorAll('.tabs button')].find((b) => b.innerText === 'Wastage').click()`); await see('33-waste', 'Act on these');
  await app.click('Ask'); await app.click('Which dishes sell best?'); await app.fill('Your question', 'काल किती विक्री झाली?'); await app.js(`document.querySelector('.chat form button').click()`); await see('34-ask', 'Sales yesterday');
  await app.click('Reports'); await see('35-daily', 'Days'); await app.click('Expenses'); await see('36-expenses', 'Add expense'); await app.click('GST'); await see('37-gst', 'CGST'); await app.click('Excel export'); await see('38-export', 'Sales by dish');
  await app.click('Branches'); await see('39-branches', 'Station Road');
  await app.click('Settings'); await see('40-settings', 'Registration'); await app.click('Printers'); await see('41-printers', 'Paper width'); await app.click('Updates'); await see('42-updates', 'Version');
  check(!app.problems.length, `no errors in the page ${app.problems.join('\n')}`);
  await app.close();

  console.log('A new shop, from the first start');
  app = await open('shop');
  await app.click('Start my business'); await app.fill('Type of business', 'Mobile shop'); await app.text('IMEI numbers'); await app.fill('Type of business', 'Supermarket');
  await app.fill('Business name', 'Test Mart'); await app.fill('GST', 'Registered, charges'); await app.fill('GSTIN', '27ABCDE1234F1Z5'); await app.fill('Your name', 'Asha'); await app.fill('Your PIN', '2468'); await app.fill('PIN again', '2468'); await app.shot('50-shop-setup'); await app.click('Start');
  await app.text('Add your products and prices');
  const nav = await app.js(`document.querySelector('nav ul').innerText`);
  check(!/Menu and recipes|Shop billing/.test(nav) && /Products/.test(nav), 'a shop sees no restaurant screens');
  const product = async (fields) => { await app.click('Add product'); for (const [k, v] of Object.entries(fields)) await app.fill(k, v); await app.click('Save'); await app.until('saved', `!document.querySelector('dialog[open]')`); };
  await app.click('Products');
  await product({ Name: 'Kitchen Towel', Category: 'Household', 'Selling price': '118', MRP: '120', 'GST %': '18', 'HSN code': '6302', 'In stock now': '10', 'Purchase price': '60' });
  await product({ Name: 'Sugar', Category: 'Grains', 'Sold by': 'Weight', 'Selling price': '46', 'GST %': '5', 'In stock now': '50', 'Purchase price': '40' });
  await app.click('Kitchen Towel'); await app.js(`(() => { const e = document.querySelector('#codes'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, '8901234567894\\n'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await app.shot('51-product'); await app.click('Save'); await app.text('8901234567894');
  await app.click('Billing');
  await app.until('cursor in the scan box', `document.activeElement?.type === 'search'`);
  // A scanner types very fast and ends with Enter. Three scans in a row, without waiting.
  await app.js(`document.activeElement.blur()`);
  for (let i = 0; i < 3; i++) await app.type('8901234567894');
  await app.text('₹354.00'); check(true, 'three fast scans count as three, even after a click elsewhere: ₹354');
  await app.type('2*kitchen'); await app.text('₹590.00'); check(true, '"2*kitchen" adds two by name');
  await app.type('sugar'); await app.fill('Weight in kg', '0.75'); await app.text('₹34.50'); await app.click('Add'); await app.text('750 g'); check(true, '750 g of sugar at ₹46 per kg costs ₹34.50');
  await app.type('99999999'); await app.text('No product has the code 99999999.'); check(true, 'an unknown barcode is refused');
  check(await app.js(`(() => { const a = document.querySelector('.toasts').getBoundingClientRect(); return [...document.querySelectorAll('.ticket .buttons button')].every((b) => { const r = b.getBoundingClientRect(); return a.right <= r.left || a.left >= r.right || a.bottom <= r.top || a.top >= r.bottom; }); })()`), 'messages do not cover the payment buttons');
  await app.key('F4'); await app.text('On hold:'); await app.type('8901234567894'); await app.text('₹118.00'); await app.shot('52-shop-billing');
  await app.key('F9'); await app.text('Last bill'); check(true, 'F9 takes exact cash, F4 holds a bill');
  await app.js(`[...document.querySelectorAll('.chips button')][0].click()`); await app.text('750 g'); await app.key('F10'); await app.text('Cash received'); await app.click('UPI'); await app.until('paid', `!document.querySelector('dialog[open]')`);
  await app.click('Products'); await app.text('4 pcs'); await app.text('49.25 kg'); check(true, 'stock is right: 10 - 6 towels, 50 - 0.75 kg sugar');
  await app.click('Bills'); await app.text('Counter sale'); await app.shot('53-shop-bills');
  await app.js(`document.querySelector('.row-link').click()`); await app.click('Cancel bill'); await app.fill('Reason', 'test return'); await app.click('Cancel bill'); await app.text('Cancelled: test return'); await app.click('Close');
  await app.click('Products'); await app.text('9 pcs'); await app.text('50 kg'); check(true, 'a cancelled bill puts the goods back');
  await app.click('Cash'); await app.fill('Cash in the drawer now', '1000'); await app.click('Open drawer'); await app.text('Should be there now');
  await app.click('Billing'); await app.until('scan box', `document.activeElement?.type === 'search'`); await app.type('2*8901234567894'); await app.text('₹236.00'); await app.key('F9'); await app.text('Last bill');
  await app.click('Bills'); await app.text('₹236.00'); await app.js(`document.querySelector('.row-link').click()`); await app.click('Return items');
  await app.js(`document.querySelector('[aria-label="One more Kitchen Towel"]').click()`); await app.text('Give back ₹118.00'); await app.fill('Reason', 'wrong colour'); await app.shot('54-return'); await app.click('Give back ₹118.00');
  await app.text('CN2627/00001'); await app.shot('55-returned-bill'); await app.click('Close'); await app.text('Part returned'); check(true, 'one of two towels comes back: ₹118');
  await app.click('Products'); await app.text('8 pcs'); check(true, 'the returned towel is in stock again');
  await app.click('Cash'); await app.text('₹1,118.00'); check(true, 'the drawer expects 1000 + 236 - 118');
  await app.click('Take cash out'); await app.fill('Amount in', '18'); await app.fill('What for', 'Tea'); await app.click('Save'); await app.text('₹1,100.00');
  await app.click('Count and close'); await app.fill('Cash you counted', '1090'); await app.click('Close drawer'); await app.text('₹10.00 missing'); await app.shot('56-drawer-closed'); await app.click('Close'); check(true, 'a missing ₹10 is shown');
  await app.text('Counted'); await app.shot('57-cash');
  await app.click('Reports'); await app.text('Returns'); await app.click('GST'); await app.until('range', `!!document.querySelector('.screen .filters')`); await app.js(`[...document.querySelectorAll('.screen .filters button')].find((b) => b.innerText === 'Today').click()`); await app.text('GST on returns'); check(true, 'the GST report shows the credit note');
  await app.click('Customers'); await app.click('Add customer'); await app.fill('Name', 'Ram Patil'); await app.fill('Phone', '+91 98220 12345'); await app.fill('Udhaar limit', '500'); await app.shot('80-customer'); await app.click('Save'); await app.text('9822012345');
  const udhaar = async (n, total) => { await app.click('Billing'); await app.until('scan box', `document.activeElement?.type === 'search'`); await app.type(`${n}*8901234567894`); await app.text(total); await app.key('F10'); await app.click('Udhaar'); await app.text('Who will pay later?'); await app.put(`.pick input`, '98220'); await app.until('found', `!!document.querySelector('.pick li button')`); await app.js(`document.querySelector('.pick li button').click()`); await app.text('Goes on udhaar'); };
  await udhaar(2, '₹236.00'); await app.fill('Paid now', '36'); await app.text('Goes on udhaar: ₹200.00'); await app.shot('81-udhaar'); await app.click('Save with udhaar'); await app.text('Last bill'); check(true, '₹236: ₹36 paid now, ₹200 on udhaar');
  await udhaar(3, '₹354.00'); await app.text('above the limit'); check(await app.js(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.innerText === 'Save with udhaar').disabled`), 'above the limit it stops'); await app.shot('82-limit');
  await app.js(`[...document.querySelectorAll('dialog[open] label.check')].find((l) => l.innerText.includes('Allow more')).click()`); await app.click('Save with udhaar'); await app.text('Last bill');
  await app.click('Customers'); await app.text('₹554.00'); await app.click('Take payment'); await app.fill('Amount in', '100'); await app.shot('83-collect'); await app.click('Save payment'); await app.text('RC2627/00001'); await app.text('₹454.00'); await app.click('Done'); check(true, 'a payment of ₹100 leaves ₹454');
  await app.click('Take payment'); await app.fill('Amount in', '100'); await app.click('Save payment'); await app.text('This is another payment'); await app.click('Cancel'); check(true, 'the same payment twice asks first');
  await app.click('Bills'); await app.text('Udhaar'); await app.js(`document.querySelector('.row-link').click()`); await app.text('Still open'); await app.click('Return items'); await app.js(`document.querySelector('[aria-label="One more Kitchen Towel"]').click()`); await app.text('no money is given back'); await app.fill('Reason', 'torn'); await app.shot('84-return'); await app.click('Take ₹118.00 off the account'); await app.text('CN2627/00002'); await app.click('Close');
  await app.click('Customers'); await app.text('₹336.00'); check(true, 'a return of ₹118 leaves ₹336, no money given back');
  await app.js(`document.querySelector('.row-link').click()`); await app.text('Balance at the end'); await app.text('Payment received'); await app.shot('85-account'); await app.click('Bills'); await app.shot('86-bills');
  await app.click('Reminders'); await app.fill('What was said', 'Will pay on Monday'); await app.click('Save'); await app.text('Will pay on Monday'); await app.click('Special prices'); await app.put(`[aria-label="Find a product for a special price"]`, 'towel'); await app.click('Kitchen Towel, ₹118.00'); await app.put(`[aria-label="Special price in ₹"]`, '110'); await app.click('Save price'); await app.text('₹110.00'); await app.shot('87-prices'); await app.click('Close');
  await app.click('Billing'); await app.until('scan box', `document.activeElement?.type === 'search'`); await app.type('8901234567894'); await app.until('bill', `document.querySelector('.ticket').innerText.includes('Kitchen Towel')`); await app.click('Customer'); await app.put(`.pick input`, 'ram'); await app.until('found', `!!document.querySelector('.pick li button')`); await app.shot('88-pick'); await app.js(`document.querySelector('.pick li button').click()`); await app.text('₹110.00'); check(true, 'the special price is used for Ram');
  await app.click('Customer'); await app.click('Remove from this bill'); await app.until('normal price', `document.querySelector('.ticket').innerText.includes('₹118.00')`); await app.click('Customer'); await app.put(`.pick input`, 'Sita'); await app.click('Add "Sita" as a new customer'); await app.click('Save'); await app.until('linked', `document.querySelector('.ticket h1').innerText === 'Sita' && !document.querySelector('dialog[open]')`); check(true, 'a new customer is added from the bill'); await app.key('F9'); await app.text('Last bill');
  await app.click('Customers'); await app.js(`[...document.querySelectorAll('.page-head button')].find((b) => b.innerText === 'Udhaar').click()`); await app.text('Who owes'); await app.shot('89-udhaar-report'); await app.click('Payments received'); await app.text('RC2627/00001'); await app.click('Settings'); await app.text('When a bill goes above the limit'); await app.shot('58-gst');
  check(!app.problems.length, `no errors in the page ${app.problems.join('\n')}`);
  await app.close();
  app = await open('shop'); await app.click('Open my business'); await app.text('Test Mart'); await app.fill('PIN', '2468'); await app.click('Sign in'); await app.click('Customers'); await app.text('₹336.00'); check(true, 'udhaar is still there after a restart');
  await app.close();

  console.log('Every shop screen, with sample data');
  app = await open('shopdemo'); await app.click('Look around with sample data'); await app.click('Sample shop');
  await see('60-today', 'Best sellers today'); await app.click('Billing'); await app.click('Basmati Rice'); await app.type('3*biscuits'); await see('61-billing', 'Payment');
  await app.click('Products'); await see('62-products', 'MRP'); await app.click('Stock'); await see('63-stock', 'Stock value');
  await app.click('Purchases'); await see('64-buy', 'Create purchase orders'); await app.click('Analysis'); await see('65-analysis', 'What stands out'); await app.click('Forecast'); await see('66-forecast', 'Products likely to sell'); await app.click('Cost share'); await see('67-cost', 'Your target');
  await app.click('Ask'); for (const q of ['Which products sell best?', 'What should I buy today?', 'Which products make the least money?', 'How is Dish Wash Bar selling?']) { await app.fill('Your question', q); await app.js(`document.querySelector('.chat form button').click()`); await app.until(q, `[...document.querySelectorAll('.q')].some((e) => e.innerText === ${JSON.stringify(q)})`); }
  await see('68-ask', 'Dish Wash Bar');
  const words = await app.js(`document.querySelector('.screen').innerText.replaceAll('Dish Wash Bar', '')`);
  check(!/ingredient|dish|recipe|restaurant/i.test(words), `Ask speaks of products ${/.{20}(ingredient|dish|recipe|restaurant).{20}/i.exec(words)?.[0] ?? ''}`);
  await app.click('Customers'); await app.click('Udhaar'); await see('75-udhaar', 'Sunita Joshi');
  for (const [screen, name] of [['Today', '69'], ['Stock', '70'], ['Purchases', '71'], ['Reports', '72'], ['Settings', '73'], ['Analysis', '74']]) {
    await app.click(screen); await sleep(700);
    const text = (await app.js(`document.querySelector('.screen').innerText`)).replaceAll('Dish Wash Bar', '').replace(/Restaurant billing[^\n]*/g, '').replace(/\bRestaurant\b(?=\n)/g, '');
    check(!/ingredient|\bdish|recipe|kitchen/i.test(text), `${screen} uses shop words ${/.{0,30}(ingredient|\bdish|recipe|kitchen).{0,30}/i.exec(text)?.[0] ?? ''}`);
    if (screen === 'Settings') check((await app.js(`document.querySelector('.screen').innerText`)).includes('Restaurant billing'), 'the parts of the app keep their real names');
    if (screen === 'Settings' || screen === 'Reports') await app.shot(`${name}-${screen}`);
  }
  check(!app.problems.length, `no errors in the page ${app.problems.join('\n')}`);
  console.log('\nAll screens passed.');
} catch (e) {
  for (const d of readdirSync(work, { withFileTypes: true }).filter((x) => x.isDirectory())) for (const f of readdirSync(join(work, d.name), { recursive: true }).filter((x) => String(x).endsWith('update.log'))) console.error(`--- ${d.name}\n${readFileSync(join(work, d.name, String(f)), 'utf8').split('\n').slice(-12).join('\n')}`);
  throw e;
} finally { await second?.close().catch(() => undefined); await app?.close().catch(() => undefined); }
