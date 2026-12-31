import { setTimeout as sleep } from 'node:timers/promises';
import { dirname } from 'node:path';
import { UpdateError } from './errors';
import { sha256File, type Fs, withRetry } from './files';
import { assertSecureUrl, MAX_MANIFEST_BYTES } from './manifest';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface TransferOptions {
  fetch: Fetch;
  allowInsecureLoopback?: boolean;
  attempts?: number;
  baseDelayMs?: number;
  /** Abort when no bytes arrive for this long. */
  idleTimeoutMs?: number;
}

const network = (detail: string) =>
  new UpdateError('NETWORK', 'Could not reach the update server. Check your internet connection.', detail);

function checkResponse(res: Response, o: TransferOptions): void {
  if (res.url) assertSecureUrl(res.url, o.allowInsecureLoopback); // after redirects
  if (res.ok) return;
  const detail = `HTTP ${res.status}`;
  if (res.status >= 500 || res.status === 408 || res.status === 429) throw network(detail);
  throw new UpdateError('SERVER', res.status === 404
    ? 'No update information has been published for this channel yet.'
    : 'The update server refused the request.', detail);
}

/** Retries network trouble with exponential backoff. Verification failures are never retried here. */
async function retrying<T>(o: TransferOptions, action: () => Promise<T>): Promise<T> {
  const attempts = o.attempts ?? 5;
  for (let i = 1; ; i++) {
    try {
      return await action();
    } catch (e) {
      if (i >= attempts || !(e instanceof UpdateError && e.code === 'NETWORK')) throw e;
      await sleep((o.baseDelayMs ?? 1000) * 2 ** (i - 1) * (0.75 + Math.random() / 2));
    }
  }
}

async function transfer(url: string, headers: Record<string, string>, o: TransferOptions,
  onResponse: (res: Response) => Promise<void> | void, onChunk: (chunk: Uint8Array) => Promise<void>): Promise<void> {
  assertSecureUrl(url, o.allowInsecureLoopback);
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(new Error('timed out')), o.idleTimeoutMs ?? 30_000);
  };
  // Races each network step against the timer, because not every fetch implementation settles on abort.
  const aborted = new Promise<never>((_, reject) => {
    abort.signal.addEventListener('abort', () => reject(network('timed out')), { once: true });
  });
  aborted.catch(() => undefined);
  const net = async <T>(p: Promise<T>): Promise<T> => {
    try { return await Promise.race([p, aborted]); } catch (e) { throw e instanceof UpdateError ? e : network(String(e)); }
  };
  try {
    touch();
    const res = await net(o.fetch(url, { headers, signal: abort.signal, cache: 'no-store', credentials: 'omit' }));
    await onResponse(res);
    if (!res.body) throw network('empty response');
    const reader = res.body.getReader();
    for (;;) {
      touch();
      const { done, value } = await net(reader.read());
      if (done) return;
      await onChunk(value);
    }
  } finally {
    clearTimeout(timer);
    if (!abort.signal.aborted) abort.abort(); // releases the connection after an early exit
  }
}

export function fetchManifest(url: string, o: TransferOptions): Promise<unknown> {
  return retrying(o, async () => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    await transfer(url, { Accept: 'application/json' }, o, (res) => checkResponse(res, o), async (c) => {
      size += c.length;
      if (size > MAX_MANIFEST_BYTES) throw new UpdateError('MANIFEST_INVALID', 'The update information from the server is not valid.', 'too large');
      chunks.push(c);
    });
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch (e) {
      throw new UpdateError('MANIFEST_INVALID', 'The update information from the server is not valid.', String(e));
    }
  });
}

export interface PackageInfo { url: string; sha256: string; size: number }

export async function verifyPackage(fs: Fs, file: string, pkg: { sha256: string; size: number }): Promise<void> {
  const size = (await fs.promises.stat(file)).size;
  const actual = size === pkg.size ? await sha256File(fs, file) : `size ${size}, expected ${pkg.size}`;
  if (actual !== pkg.sha256) {
    throw new UpdateError('HASH_MISMATCH', 'The downloaded update was damaged or changed, so it was not installed.', actual);
  }
}

/**
 * Downloads to `<target>.part`, resuming where an earlier attempt stopped. The file only gets its
 * final name after its size and SHA-256 match, so a partial download can never be installed.
 */
export async function downloadPackage(fs: Fs, pkg: PackageInfo, target: string, o: TransferOptions,
  onProgress: (fraction: number) => void = () => undefined): Promise<void> {
  const part = `${target}.part`;
  await fs.promises.mkdir(dirname(target), { recursive: true });
  try {
    await verifyPackage(fs, target, pkg);
    onProgress(1);
    return; // already downloaded
  } catch { await fs.promises.rm(target, { force: true }); }

  // A resumed file can be stale, so a mismatch after resuming gets one clean download.
  for (let resumedOnce = false; ;) {
    let resumed = false;
    await retrying(o, async () => {
      let have = await fs.promises.stat(part).then((s) => s.size, () => 0);
      if (have > pkg.size) { await fs.promises.rm(part, { force: true }); have = 0; }
      if (have === pkg.size) { resumed = true; return; }
      let handle: Awaited<ReturnType<typeof fs.promises.open>> | undefined;
      try {
        await transfer(pkg.url, have ? { Range: `bytes=${have}-` } : {}, o, async (res) => {
          if (res.status === 416) { await fs.promises.rm(part, { force: true }); throw network('range refused'); }
          checkResponse(res, o);
          const append = res.status === 206 && (res.headers.get('content-range') ?? '').startsWith(`bytes ${have}-`);
          if (have && append) resumed = true; else have = 0;
          handle = await fs.promises.open(part, append ? 'a' : 'w');
        }, async (chunk) => {
          have += chunk.length;
          if (have > pkg.size) {
            throw new UpdateError('HASH_MISMATCH', 'The downloaded update was larger than expected, so it was not installed.');
          }
          await handle!.writeFile(chunk);
          onProgress(have / pkg.size);
        });
        await handle?.sync();
      } finally {
        await handle?.close();
      }
      if (have < pkg.size) throw network(`connection closed at ${have} of ${pkg.size} bytes`);
    }).catch(async (e) => {
      if (e instanceof UpdateError && e.code === 'HASH_MISMATCH') await fs.promises.rm(part, { force: true });
      throw e;
    });
    try {
      await verifyPackage(fs, part, pkg);
      break;
    } catch (e) {
      await fs.promises.rm(part, { force: true });
      if (!resumed || resumedOnce) throw e;
      resumedOnce = true;
    }
  }
  await withRetry(() => fs.promises.rename(part, target));
}
