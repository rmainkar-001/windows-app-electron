import type { Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import type { Reply, Request } from '../../src/core/service';
import { createCode, LanClient, readCode, showCode, startLanServer } from '../../src/net/lan';

let server: Server | undefined;
afterEach(() => { server?.closeAllConnections(); server?.close(); });
const req = (params: unknown): Request => ({ token: null, method: 'x', params, requestId: '1', protocol: 1 });
const open = async (code: string, handle: (r: Request) => Reply) => { server = await startLanServer({ port: 0, host: '127.0.0.1', code, handle }); return (server.address() as AddressInfo).port; };

it('carries requests, including Marathi text, over an encrypted connection', async () => {
  const code = createCode();
  const port = await open(code, (r) => ({ ok: true, result: r.params, revision: 7 }));
  const client = new LanClient('127.0.0.1', port, code);
  expect(await client.call(req({ name: 'पनीर टिक्का' }))).toEqual({ ok: true, result: { name: 'पनीर टिक्का' }, revision: 7 });
  client.close();
});
it('refuses a PC with the wrong code, and plain connections', async () => {
  let calls = 0;
  const port = await open(createCode(), () => { calls++; return { ok: true, result: 1, revision: 1 }; });
  const client = new LanClient('127.0.0.1', port, createCode(), 1500);
  expect(await client.call(req(1))).toMatchObject({ ok: false, code: 'OFFLINE' });
  await expect(fetch(`http://127.0.0.1:${port}/call`, { method: 'POST', body: '{}' })).rejects.toThrow();
  expect(calls).toBe(0);
  client.close();
});
it('retries with the same id after a lost connection', async () => {
  const code = createCode();
  const seen: string[] = [];
  const port = await open(code, (r) => { seen.push(r.requestId); if (seen.length === 1) server!.closeAllConnections(); return { ok: true, result: 1, revision: 1 }; });
  const client = new LanClient('127.0.0.1', port, code);
  expect(await client.call(req(1))).toMatchObject({ ok: true });
  expect(seen).toEqual(['1', '1']);
  client.close();
});
it('reads codes the way people type them', () => {
  const code = createCode();
  expect(readCode(showCode(code).toLowerCase())).toBe(code);
  expect(readCode('O0I1-0000-0000-0000-000L')).toBe('00110000000000000001');
  expect(readCode('1234')).toBeNull();
});
