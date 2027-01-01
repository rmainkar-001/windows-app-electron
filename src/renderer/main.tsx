import '@fontsource/mukta/latin-400.css';
import '@fontsource/mukta/latin-600.css';
import '@fontsource/mukta/latin-ext-400.css';
import '@fontsource/mukta/latin-ext-600.css';
import '@fontsource/mukta/devanagari-400.css';
import '@fontsource/mukta/devanagari-600.css';
import './styles.css';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { UpdateStatus } from '../shared/types';
import { isShopOnly, type Module } from '../shared/business';
import { useShopWords } from './words';
import { ask, attempt, refreshDevice, set, startSync, useQuery, useStore } from './api';
import { Analysis } from './screens/Analysis';
import { Ask, clearChat } from './screens/Ask';
import { Billing } from './screens/Billing';
import { Bills } from './screens/Bills';
import { Branches } from './screens/Branches';
import { Cash } from './screens/Cash';
import { Customers } from './screens/Customers';
import { Home } from './screens/Home';
import { Menu } from './screens/Menu';
import { Products } from './screens/Products';
import { Purchases } from './screens/Purchases';
import { Reports } from './screens/Reports';
import { Settings } from './screens/Settings';
import { Staff } from './screens/Staff';
import { ShopBilling } from './screens/ShopBilling';
import { SignIn, Welcome } from './screens/Start';
import { Stock, WasteForm } from './screens/Stock';
import { Button, Guard, Loading } from './ui';

const SCREENS = { home: 'Today', billing: 'Billing', shop: 'Shop billing', bills: 'Bills and orders', cash: 'Cash', customers: 'Customers', menu: 'Menu and recipes', products: 'Products', stock: 'Stock', purchases: 'Purchases', staff: 'Staff', analysis: 'Analysis', ask: 'Ask', reports: 'Reports', branches: 'Branches', settings: 'Settings' };
type Screen = keyof typeof SCREENS;
export type Go = (to: Screen, tab?: string) => void;
const CASHIER: Screen[] = ['home', 'billing', 'shop', 'bills', 'cash', 'customers', 'staff'];
const MODULE_OF: Partial<Record<Screen, Module>> = { billing: 'restaurant', menu: 'restaurant', shop: 'shop', products: 'shop', purchases: 'purchases', staff: 'staff', analysis: 'analysis', ask: 'analysis', branches: 'branches' };
const SHOP_NAMES: Partial<Record<Screen, string>> = { shop: 'Billing', bills: 'Bills' };

let reported = false;

function App() {
  const device = useStore((s) => s.device);
  const user = useStore((s) => s.user);
  const toasts = useStore((s) => s.toasts);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    const stop = window.api.onStatus(setStatus);
    const stopSync = startSync();
    void Promise.all([window.api.getStatus(), refreshDevice()]).then(async ([s, d]) => {
      setStatus(s);
      // A new version is kept only after its page works and the restaurant data answers.
      if (d.mode === 'main' || d.mode === 'demo') await ask(window.api.people());
      if (!reported) { reported = true; window.api.reportReady(); }
    }).catch(console.error);
    return () => { stop(); stopSync(); };
  }, []);
  // The three choices come first at every start.
  const [start, setStart] = useState<'choose' | 'connect' | 'done'>('choose');
  const back = (connect: boolean) => { clearChat(); set({ user: null }); setStart(connect ? 'connect' : 'choose'); };
  const content = !device ? null : start !== 'done' ? <Welcome key={start} connect={start === 'connect'} onDone={() => setStart('done')} /> : !user ? <SignIn key={device.mode} onBack={back} /> : <Shell key={`${device.mode}${user.id}`} status={status} onLeaveDemo={() => back(false)} />;
  // In the top layer, so that messages also show above an open dialog.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const b = box.current!; if (b.matches(':popover-open')) b.hidePopover(); if (toasts.length) b.showPopover(); }, [toasts]);
  return <>{content}<div ref={box} popover="manual" className="toasts" role="status">{toasts.map((t) => <p key={t.id} className={t.bad ? 'bad' : ''}>{t.text}</p>)}</div></>;
}

function Shell({ status, onLeaveDemo }: { status: UpdateStatus | null; onLeaveDemo: () => void }) {
  const user = useStore((s) => s.user)!;
  const device = useStore((s) => s.device)!;
  const online = useStore((s) => s.online);
  const [at, setAt] = useState<{ screen: Screen; tab?: string; n: number }>({ screen: 'home', n: 0 });
  const [waste, setWaste] = useState(false);
  const go: Go = (screen, tab) => setAt((o) => ({ screen, tab, n: o.n + 1 }));
  const settings = useQuery('settings.get', {});
  const kept = useRef(settings.data);
  kept.current = settings.data ?? kept.current;
  const modules = kept.current?.modules;
  if (!modules) return <Loading error={settings.error} />;
  const shop = isShopOnly(modules);
  useShopWords(shop);
  const shown = (Object.keys(SCREENS) as Screen[]).filter((s) => (!MODULE_OF[s] || modules.includes(MODULE_OF[s])) && (user.role !== 'cashier' || CASHIER.includes(s)) && (s !== 'branches' || device.mode !== 'counter'));
  const signOut = () => attempt(async () => { clearChat(); await ask(window.api.logout()); set({ user: null, device: { ...device, user: null } }); });
  return (
    <div className="shell">
      <nav aria-label="Main">
        <ul>{shown.map((s) => <li key={s}><button type="button" aria-current={at.screen === s ? 'page' : undefined} onClick={() => go(s)}>{(shop && SHOP_NAMES[s]) || SCREENS[s]}</button></li>)}</ul>
        <div className="who">
          {user.role === 'cashier' && <Button onClick={() => setWaste(true)}>Record wastage</Button>}
          {status?.state === 'ready' && user.role !== 'cashier' && <button type="button" className="update" onClick={() => void window.api.installUpdate()}>Version {status.latestVersion} is ready{status.mandatory ? ' and required' : ''}. Restart now</button>}
          <span>{user.name}</span>{device.mode !== 'demo' && <Button kind="quiet" onClick={() => void signOut()}>Sign out</Button>}
        </div>
      </nav>
      <div className="content">
        {device.mode === 'demo' && <p className="strip">Sample data. <button type="button" className="link" onClick={onLeaveDemo}>Open my own business</button></p>}
        {!online && <p className="strip bad" role="alert">The main PC cannot be reached. Nothing can be saved until it is back.</p>}
        {device.backupProblem && user.role === 'owner' && <p className="strip bad" role="alert">{device.backupProblem}</p>}
        <div className="screen" key={`${at.n}${shop}`}><Guard>
          {at.screen === 'home' && <Home go={go} />}{at.screen === 'billing' && <Billing />}{at.screen === 'shop' && <ShopBilling />}{at.screen === 'bills' && <Bills />}{at.screen === 'cash' && <Cash />}{at.screen === 'customers' && <Customers start={at.tab} />}{at.screen === 'menu' && <Menu />}{at.screen === 'products' && <Products />}{at.screen === 'stock' && <Stock />}{at.screen === 'purchases' && <Purchases />}{at.screen === 'staff' && <Staff />}{at.screen === 'analysis' && <Analysis start={at.tab} />}{at.screen === 'ask' && <Ask />}{at.screen === 'reports' && <Reports />}{at.screen === 'branches' && <Branches />}{at.screen === 'settings' && <Settings status={status} />}
        </Guard></div>
      </div>
      {waste && <WasteForm onClose={() => setWaste(false)} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
