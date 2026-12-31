import { createPublicKey, verify } from 'node:crypto';
import { UpdateError } from './errors';
import { isVersion } from './version';

export interface UpdateConfig {
  appName: string;
  /** Contains "{channel}", replaced at build time. */
  manifestUrl: string;
  channel: string;
  /** Exact certificate common name. Empty = Authenticode is not enforced (unsigned builds). */
  publisherName: string;
  /** key id -> base64 SPKI DER of an Ed25519 public key. More than one allows key rotation. */
  publicKeys: Record<string, string>;
  /** Test builds only: permits http:// on 127.0.0.1. The release workflow rejects it. */
  allowInsecureLoopback?: boolean;
}

export interface UpdateManifest {
  schema: 1;
  app_name: string;
  version: string;
  release_channel: string;
  download_url: string;
  sha256: string;
  size: number;
  mandatory: boolean;
  release_notes: string;
  published_at: string;
  key_id: string;
}

export type SignedManifest = UpdateManifest & { signature: string };

export const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_PACKAGE_BYTES = 2 * 1024 ** 3;

/** Byte string that is signed: every field except `signature`, keys sorted. Fields must be scalars. */
export function canonicalize(manifest: object): Buffer {
  const entries = Object.entries(manifest)
    .filter(([k]) => k !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [k, v] of entries) {
    if (!['string', 'number', 'boolean'].includes(typeof v)) throw new Error(`Field ${k} must be a scalar`);
  }
  return Buffer.from(JSON.stringify(entries), 'utf8');
}

export function assertSecureUrl(raw: string, allowLoopback = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UpdateError('INSECURE_URL', 'The update address is not valid.', raw);
  }
  const loopback = allowLoopback && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !loopback) {
    throw new UpdateError('INSECURE_URL', 'The update was refused because its address is not secure (HTTPS).', raw);
  }
  return url;
}

/** Authenticates first, then validates. Nothing in the manifest is trusted before the signature passes. */
export function verifyManifest(raw: unknown, config: UpdateConfig): SignedManifest {
  const bad = (detail: string) =>
    new UpdateError('MANIFEST_INVALID', 'The update information from the server is not valid.', detail);
  const untrusted = (detail: string) =>
    new UpdateError('SIGNATURE_INVALID', 'The update was refused because its signature could not be verified.', detail);

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw bad('not an object');
  const m = raw as SignedManifest;
  if (typeof m.key_id !== 'string' || typeof m.signature !== 'string') throw untrusted('unsigned manifest');
  if (!Object.hasOwn(config.publicKeys, m.key_id)) throw untrusted(`unknown key id ${m.key_id}`);

  let ok = false;
  try {
    const key = createPublicKey({ key: Buffer.from(config.publicKeys[m.key_id]!, 'base64'), format: 'der', type: 'spki' });
    ok = key.asymmetricKeyType === 'ed25519' && verify(null, canonicalize(m), key, Buffer.from(m.signature, 'base64'));
  } catch (e) {
    throw untrusted(String(e));
  }
  if (!ok) throw untrusted('signature mismatch');

  if (m.schema !== 1) throw bad(`unsupported schema ${m.schema}`);
  if (m.app_name !== config.appName) throw bad(`manifest is for ${m.app_name}`);
  if (m.release_channel !== config.channel) throw bad(`manifest is for channel ${m.release_channel}`);
  if (!isVersion(m.version)) throw bad('bad version');
  if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) throw bad('bad sha256');
  if (!Number.isSafeInteger(m.size) || m.size <= 0 || m.size > MAX_PACKAGE_BYTES) throw bad('bad size');
  if (typeof m.mandatory !== 'boolean' || typeof m.release_notes !== 'string') throw bad('bad fields');
  if (typeof m.download_url !== 'string') throw bad('bad download_url');
  assertSecureUrl(m.download_url, config.allowInsecureLoopback);
  return m;
}
