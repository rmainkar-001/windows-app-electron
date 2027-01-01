import { type FormEvent, useEffect, useState } from 'react';
import { BUSINESS_TYPES, type BusinessType } from '../../shared/business';
import type { Setup, User } from '../../shared/types';
import { ask, refreshDevice, set, useBusy, useStore } from '../api';
import { Button, Field, Select } from '../ui';

/** Shown at every start: what should this PC open? */
export function Welcome({ connect, onDone }: { connect: boolean; onDone: () => void }) {
  const device = useStore((s) => s.device)!;
  const [step, setStep] = useState<'choose' | 'connect' | 'sample'>(connect ? 'connect' : 'choose');
  const [address, setAddress] = useState(device.address);
  const [code, setCode] = useState('');
  const [busy, run] = useBusy();
  const go = (action: () => Promise<unknown>) => run(async () => { await action(); const d = await refreshDevice(); set({ user: d.user, online: true }); onDone(); });
  if (step === 'connect') {
    return (
      <Centre title="Connect to the main PC" text="On the main PC, open Settings, then Counter PCs. It shows the address and the code.">
        <form className="form" onSubmit={(e) => { e.preventDefault(); void go(async () => ask(window.api.connect(address.trim(), code))); }}>
          <Field label="Address" placeholder="192.168.1.20" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus wide />
          <Field label="Connection code" value={code} onChange={(e) => setCode(e.target.value)} wide />
          <div className="wide actions"><Button onClick={() => setStep('choose')}>Back</Button><Button kind="main" type="submit" disabled={busy}>Connect</Button></div>
        </form>
      </Centre>
    );
  }
  if (step === 'sample') {
    return (
      <Centre title="Which sample?" text="Everything can be tried out. Nothing you do there counts.">
        <div className="choices">
          <button type="button" disabled={busy} onClick={() => void go(() => ask(window.api.startDemo('restaurant')))}><strong>Sample restaurant</strong><span>Tables, kitchen, recipes, Swiggy and Zomato. 90 days of sales.</span></button>
          <button type="button" disabled={busy} onClick={() => void go(() => ask(window.api.startDemo('shop')))}><strong>Sample shop</strong><span>Barcodes, packed and loose goods, MRP and GST. 60 days of sales.</span></button>
        </div>
        <div className="actions"><Button onClick={() => setStep('choose')}>Back</Button></div>
      </Centre>
    );
  }
  return (
    <Centre brand title="What do you want to open?" text="Each choice keeps its own data. You can change whenever you open the app.">
      <div className="choices">
        <button type="button" disabled={busy} onClick={() => void go(() => ask(window.api.startMain()))}><strong>{device.hasData ? 'Open my business' : 'Start my business'}</strong><span>{device.hasData ? 'Your real bills, stock and staff. Sign in with your PIN.' : 'Restaurant, shop, showroom and more. This PC keeps your bills, stock and staff data.'}</span></button>
        <button type="button" disabled={busy} onClick={() => setStep('sample')}><strong>Look around with sample data</strong><span>A restaurant or a shop with many days of sales. Your own data is not touched.{device.share ? ' Other counters lose their connection until you open your business again.' : ''}</span></button>
        <button type="button" disabled={busy} onClick={() => (device.address ? void go(() => ask(window.api.startCounter())) : setStep('connect'))}><strong>Use as a second billing counter</strong><span>{device.address ? `Connects to the main PC at ${device.address}.` : 'Works on the data of the main PC in the same business.'}</span></button>
      </div>
    </Centre>
  );
}
const Centre = ({ title, text, brand, children }: { title: string; text?: string; brand?: boolean; children: React.ReactNode }) =>
  <main className="centre"><div className="card">{brand && <div className="brand"><strong>RozBill</strong><span lang="mr">रोजचं बिल, रोजचा हिशोब</span></div>}<h1>{title}</h1>{text && <p className="muted">{text}</p>}{children}</div></main>;

/** Setup for a new restaurant, and sign-in for everyone afterwards. */
export function SignIn({ onBack }: { onBack: (connect: boolean) => void }) {
  const [info, setInfo] = useState<{ needsSetup: boolean; restaurant: string; people: User[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mode = useStore((s) => s.device?.mode);
  const load = () => { setProblem(null); ask(window.api.people()).then(setInfo, (e: Error) => setProblem(e.message)); };
  useEffect(load, []);
  if (problem) return <Centre title="No connection" text={problem}><div className="actions"><Button kind="main" onClick={load}>Try again</Button>{mode === 'counter' && <Button onClick={() => onBack(true)}>Enter a new address or code</Button>}<Button onClick={() => onBack(false)}>Other choices</Button></div></Centre>;
  if (!info) return <Centre title="Opening…">{null}</Centre>;
  return info.needsSetup ? <NewRestaurant onBack={() => onBack(false)} /> : <Login restaurant={info.restaurant} people={info.people} onBack={() => onBack(false)} />;
}

function NewRestaurant({ onBack }: { onBack: () => void }) {
  const [f, setF] = useState({ restaurantName: '', ownerName: '', pin: '', again: '', gstScheme: 'unregistered' as Setup['gstScheme'], gstin: '', tables: '8', businessType: 'restaurant' as BusinessType });
  const type = BUSINESS_TYPES[f.businessType];
  const restaurant = (type.modules as readonly string[]).includes('restaurant');
  const [busy, run] = useBusy();
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const [wrong, setWrong] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.pin !== f.again) { setWrong('The two PINs are not the same.'); return; }
    setWrong('');
    void run(async () => {
      const tables = Array.from({ length: Math.min(Math.max(Math.floor(Number(f.tables)) || 0, 0), 100) }, (_, i) => String(i + 1));
      const { user } = await ask(window.api.setUp({ restaurantName: f.restaurantName, ownerName: f.ownerName, pin: f.pin, gstScheme: f.gstScheme, gstin: f.gstin, tables: restaurant ? tables : [], businessType: f.businessType }));
      set({ user });
    });
  };
  return (
    <Centre title="Your business" text="You can change all of this later in Settings.">
      <form className="form" onSubmit={submit}>
        <Select label="Type of business" value={f.businessType} onChange={on('businessType')} autoFocus hint={type.later && `Billing and stock work now. Not in the app yet: ${type.later}.`}>{Object.entries(BUSINESS_TYPES).map(([k, b]) => <option key={k} value={k}>{b.name}</option>)}</Select>
        <Field label="Business name" value={f.restaurantName} onChange={on('restaurantName')} required />
        <Select label="GST" value={f.gstScheme} onChange={on('gstScheme')}>
          <option value="unregistered">Not registered for GST</option><option value="regular">Registered, charges GST</option><option value="composition">Composition scheme</option>
        </Select>
        {f.gstScheme !== 'unregistered' ? <Field label="GSTIN" value={f.gstin} onChange={on('gstin')} required maxLength={15} /> : <span />}
        {restaurant && <Field label="Number of tables" type="number" min={0} max={100} value={f.tables} onChange={on('tables')} hint="0 if you only do takeaway" />}
        <Field label="Your name (owner)" value={f.ownerName} onChange={on('ownerName')} required />
        <Field label="Your PIN" type="password" inputMode="numeric" pattern="\d{4,8}" title="4 to 8 numbers" value={f.pin} onChange={on('pin')} required hint="4 to 8 numbers. Write it down safely: it cannot be recovered." />
        <Field label="PIN again" type="password" inputMode="numeric" value={f.again} onChange={on('again')} required />
        {wrong && <p className="wide error" role="alert">{wrong}</p>}
        <div className="wide actions"><Button onClick={onBack}>Back</Button><Button kind="main" type="submit" disabled={busy}>Start</Button></div>
      </form>
    </Centre>
  );
}

function Login({ restaurant, people, onBack }: { restaurant: string; people: User[]; onBack: () => void }) {
  const [who, setWho] = useState<User | null>(people.length === 1 ? people[0]! : null);
  const [pin, setPin] = useState('');
  const [busy, run] = useBusy();
  const signIn = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { const { user } = await ask(window.api.login(who!.id, pin)); set({ user }); }).then((ok) => { if (!ok) setPin(''); });
  };
  return (
    <Centre title={restaurant} text={who ? `Enter the PIN of ${who.name}.` : 'Who is working?'}>
      {who ? (
        <form className="pin" onSubmit={signIn}>
          <input type="password" inputMode="numeric" aria-label="PIN" autoFocus maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          <div className="pad">{['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => <Button key={n} onClick={() => setPin((p) => (p + n).slice(0, 8))}>{n}</Button>)}
            <Button onClick={() => setPin('')}>Clear</Button><Button onClick={() => setPin((p) => `${p}0`.slice(0, 8))}>0</Button><Button kind="main" type="submit" disabled={busy || pin.length < 4}>Sign in</Button></div>
          {people.length > 1 && <Button kind="quiet" onClick={() => { setWho(null); setPin(''); }}>Someone else</Button>}
        </form>
      ) : <div className="people">{people.map((p) => <Button key={p.id} onClick={() => setWho(p)}>{p.name}</Button>)}</div>}
      <Button kind="quiet" onClick={onBack}>← Other choices</Button>
    </Centre>
  );
}
