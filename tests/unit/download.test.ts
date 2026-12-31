import * as fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { downloadPackage, fetchManifest } from '../../src/updater/download';
import { serve, sha, tempDir, transfer } from './helpers';

const data = randomBytes(300_000);
let close = () => {};
afterEach(() => close());

async function setup(handler: Parameters<typeof serve>[0]) {
  const s = await serve(handler);
  close = s.close;
  const target = join(tempDir(), 'p.exe');
  return { target, pkg: { url: `${s.url}/p`, sha256: sha(data), size: data.length } };
}

it('resumes a broken connection instead of starting again', async () => {
  const ranges: (string | undefined)[] = [];
  const { target, pkg } = await setup((req, res) => {
    ranges.push(req.headers.range);
    if (!req.headers.range) {
      res.writeHead(200, { 'content-length': data.length });
      return void res.write(data.subarray(0, 100_000), () => setTimeout(() => res.destroy(), 50));
    }
    const from = Number(/\d+/.exec(req.headers.range)![0]);
    res.writeHead(206, { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` });
    return void res.end(data.subarray(from));
  });
  await downloadPackage(fs, pkg, target, transfer);
  expect(ranges).toHaveLength(2);
  expect(ranges[1]).toMatch(/^bytes=[1-9]/);
  expect(sha(fs.readFileSync(target))).toBe(pkg.sha256);
});

it('recovers from server errors, stalls and a stale partial file', async () => {
  let n = 0;
  const { target, pkg } = await setup((_req, res) => {
    n++;
    if (n === 1) return void res.writeHead(503).end();
    if (n === 2) return void res.write(data.subarray(0, 10)); // stalls
    return void res.end(data); // ignores Range
  });
  fs.writeFileSync(`${target}.part`, randomBytes(5000));
  await downloadPackage(fs, pkg, target, transfer);
  expect(sha(fs.readFileSync(target))).toBe(pkg.sha256);
});

it('downloads once more when a resumed file turns out to be damaged', async () => {
  const { target, pkg } = await setup((_req, res) => void res.end(data));
  fs.writeFileSync(`${target}.part`, randomBytes(data.length));
  await downloadPackage(fs, pkg, target, transfer);
  expect(sha(fs.readFileSync(target))).toBe(pkg.sha256);
});

it('never leaves a file behind when content is wrong or too large', async () => {
  for (const body of [randomBytes(data.length), Buffer.concat([data, Buffer.from('x')])]) {
    const { target, pkg } = await setup((_req, res) => void res.end(body));
    await expect(downloadPackage(fs, pkg, target, transfer)).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
    expect(fs.existsSync(target) || fs.existsSync(`${target}.part`)).toBe(false);
    close();
  }
});

it('reports being offline and refuses plain http', async () => {
  await expect(fetchManifest('http://127.0.0.1:1/m', transfer)).rejects.toMatchObject({ code: 'NETWORK' });
  await expect(fetchManifest('http://example.com/m', transfer)).rejects.toMatchObject({ code: 'INSECURE_URL' });
});
