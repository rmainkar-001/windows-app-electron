import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AppApi, DeviceInfo, Failure, MethodName, ParamsOf, Result, ResultOf, User } from '../shared/types';

declare global { interface Window { api: AppApi } }

export class ApiError extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** Shared state: the data revision, the connection, short messages and who is signed in. */
interface Store { revision: number; online: boolean; toasts: { id: number; text: string; bad: boolean }[]; user: User | null; device: DeviceInfo | null }
let store: Store = { revision: 0, online: true, toasts: [], user: null, device: null };
const listeners = new Set<() => void>();
export function set(change: Partial<Store>): void { store = { ...store, ...change }; for (const l of listeners) l(); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useStore = <T,>(pick: (s: Store) => T): T => useSyncExternalStore(subscribe, () => pick(store));
export const useUser = (): User => useStore((s) => s.user)!;
export const useManager = (): boolean => useUser().role !== 'cashier';

let toastId = 0;
export function toast(text: string, bad = false): void {
  const id = ++toastId;
  set({ toasts: [...store.toasts.filter((t) => t.text !== text), { id, text, bad }].slice(-3) });
  setTimeout(() => set({ toasts: store.toasts.filter((t) => t.id !== id) }), bad ? 8000 : 3500);
}

function unwrap<T>(r: Result<T> | { ok: true; result: T } | Failure): T {
  if (r.ok) {
    if ('revision' in r) { if (r.revision !== store.revision || !store.online) set({ revision: r.revision, online: true }); }
    return r.result;
  }
  if (r.code === 'OFFLINE') { if (store.online) set({ online: false }); }
  if (r.code === 'LOGIN' && store.user) set({ user: null });
  throw new ApiError(r.code, r.message);
}
export const call = async <K extends MethodName>(method: K, params: ParamsOf<K>): Promise<ResultOf<K>> => unwrap(await window.api.call(method, params));
export const ask = async <T,>(request: Promise<Result<T> | { ok: true; result: T } | Failure>): Promise<T> => unwrap<T>(await request);
export const refreshDevice = async (): Promise<DeviceInfo> => { const device = await window.api.device(); set({ device }); return device; };

/** Runs an action, shows what went wrong, and returns whether it worked. */
export async function attempt(action: () => Promise<unknown>, done?: string): Promise<boolean> {
  try { await action(); if (done) toast(done); return true; } catch (e) {
    toast(e instanceof ApiError ? e.message : 'Something went wrong. Try again.', true);
    if (!(e instanceof ApiError)) console.error(e);
    return false;
  }
}
export function useBusy(): [boolean, (action: () => Promise<unknown>, done?: string) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = useCallback(async (action: () => Promise<unknown>, done?: string) => {
    if (running.current) return false; // a double click must not do things twice
    running.current = true;
    setBusy(true);
    try { return await attempt(action, done); } finally { running.current = false; setBusy(false); }
  }, []);
  return [busy, run];
}

/** Loads data and reloads it whenever something changes, on this PC or another one. */
export function useQuery<K extends MethodName>(method: K, params: ParamsOf<K> | null): { data: ResultOf<K> | undefined; error: string | null } {
  const revision = useStore((s) => s.revision);
  const key = params === null ? null : JSON.stringify([method, params]);
  const [state, setState] = useState<{ key: string | null; data?: ResultOf<K>; error: string | null }>({ key: null, error: null });
  useEffect(() => {
    if (key === null) return;
    let current = true;
    call(method, JSON.parse(key)[1] as ParamsOf<K>).then(
      (data) => { if (current) setState({ key, data, error: null }); },
      (e: unknown) => { if (current) setState((s) => ({ ...(s.key === key ? s : { key }), error: e instanceof ApiError ? e.message : 'This could not be loaded.' })); },
    );
    return () => { current = false; };
  }, [key, revision, method]);
  return state.key === key ? { data: state.data, error: state.error } : { data: undefined, error: null };
}

/** Looks for changes from other screens every few seconds. */
export function startSync(): () => void {
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      await new Promise((r) => setTimeout(r, store.online ? 2500 : 4000));
      if (store.user) await window.api.sync().then((r) => { const s = unwrap(r); if (!s.signedIn) set({ user: null }); }).catch(() => undefined);
    }
  };
  void loop();
  return () => { stopped = true; };
}
export const paise = (rupees: string): number => (rupees.trim() === '' ? 0 : Math.round(Number(rupees.replace(/[₹,\s]/g, '')) * 100));
export const number = (text: string): number => (text.trim() === '' ? 0 : Number(text.replace(/[,\s]/g, '')));
export const rupeeText = (p: number | null | undefined): string => (p === null || p === undefined ? '' : String(p / 100));
