import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import * as fs from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalize, type SignedManifest, type UpdateConfig, type UpdateManifest } from '../../src/updater/manifest';

const keys = generateKeyPairSync('ed25519');
export const config: UpdateConfig = {
  appName: 'App', channel: 'stable', manifestUrl: '', publisherName: '', allowInsecureLoopback: true,
  publicKeys: { k1: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
};
export const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const signed = (patch: Partial<UpdateManifest> = {}, key = keys.privateKey): SignedManifest => {
  const m: UpdateManifest = {
    schema: 1, app_name: 'App', version: '1.0.1', release_channel: 'stable', download_url: 'https://example.com/a.exe',
    sha256: 'a'.repeat(64), size: 10, mandatory: false, release_notes: 'Fixes', published_at: '2026-01-01T00:00:00Z', key_id: 'k1', ...patch,
  };
  return { ...m, signature: sign(null, canonicalize(m), key).toString('base64') };
};
export const tempDir = () => fs.mkdtempSync(join(tmpdir(), 'updater-test-'));
export async function serve(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
export const transfer = { fetch: globalThis.fetch as never, allowInsecureLoopback: true, attempts: 4, baseDelayMs: 5, idleTimeoutMs: 300 };
