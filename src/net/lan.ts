import { createHash, randomInt } from 'node:crypto';
import { createServer, Agent, request, type Server } from 'node:https';
import { networkInterfaces } from 'node:os';
import type { TlsOptions } from 'node:tls';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Reply, Request } from '../core/service';

/**
 * PCs in the shop talk over TLS with a shared key (TLS-PSK). The key comes from the connection code, so
 * only PCs that know the code can connect, and nobody else on the Wi-Fi can read or change the traffic.
 */
const TLS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const;
export const DEFAULT_PORT = 47615;
const MAX_BODY = 4 * 1024 * 1024;
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U: they are easy to misread

/** 20 characters, 100 bits: too many possibilities to guess. */
export const createCode = (): string => Array.from({ length: 20 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
export const showCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');
export function readCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === 20 && [...code].every((c) => LETTERS.includes(c)) ? code : null;
}
const keyOf = (code: string) => createHash('sha256').update(`restaurant-lan-1:${code}`).digest();

export function localAddresses(): string[] {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (/vethernet|virtual|vmware|docker|loopback/i.test(name) ? [] : list ?? []))
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);
}

export function startLanServer(o: { port: number; code: string; host?: string; handle: (r: Request) => Reply }): Promise<Server> {
  const key = keyOf(o.code);
  const options: TlsOptions = { ...TLS, pskCallback: (_socket, identity) => (identity === 'pos' ? key : null) };
  const server = createServer({ ...options, requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('error', () => undefined);
    req.on('end', () => {
      let body: Request;
      try {
        const b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Partial<Request>;
        if (req.method !== 'POST' || req.url !== '/call' || typeof b.method !== 'string' || typeof b.requestId !== 'string') throw new Error('bad request');
        body = { token: typeof b.token === 'string' ? b.token : null, method: b.method, params: b.params, requestId: b.requestId, protocol: Number(b.protocol) };
      } catch { res.writeHead(400).end(); return; }
      const reply = JSON.stringify(o.handle(body));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(reply) }).end(reply);
    });
  });
  server.keepAliveTimeout = 60_000;
  server.maxConnections = 200;
  server.on('tlsClientError', () => undefined); // wrong code, or a scanner
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, o.host ?? '0.0.0.0', () => { server.off('error', reject); server.on('error', () => undefined); resolve(server); });
  });
}

export class LanClient {
  readonly #agent = new Agent({ keepAlive: true, maxSockets: 6 });
  readonly #psk: object;
  constructor(private readonly address: string, private readonly port: number, code: string, private readonly timeoutMs = 8000, private readonly onOffline: (reason: string) => void = () => undefined) {
    const psk = keyOf(code);
    this.#psk = { ...TLS, pskCallback: () => ({ psk, identity: 'pos' }), checkServerIdentity: () => undefined };
  }
  #send(body: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = request({ host: this.address, port: this.port, path: '/call', method: 'POST', agent: this.#agent, timeout: this.timeoutMs, ...this.#psk,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          try { if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`); resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Reply); } catch (e) { reject(e as Error); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', reject);
      req.end(body);
    });
  }
  /** Tries again once with the same request id, so the main PC never does the same thing twice. */
  async call(r: Request): Promise<Reply> {
    const body = JSON.stringify(r);
    try {
      return await this.#send(body);
    } catch {
      await sleep(400);
      try { return await this.#send(body); } catch (e) {
        this.onOffline(String(e));
        return { ok: false, code: 'OFFLINE', message: 'The main PC cannot be reached. Check that it is on, the app is open there, and both PCs use the same network.', revision: 0 };
      }
    }
  }
  close(): void { this.#agent.destroy(); }
}
