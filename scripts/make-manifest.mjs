// Usage: node scripts/make-manifest.mjs --installer <file> --version <v> --channel <c> --url <https url>
//          --notes-file <file> [--mandatory true] --out <file>
// Reads the private key (PEM) from the UPDATE_SIGNING_KEY environment variable.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import manifestModule from '../dist/updater/manifest.js';

const { canonicalize, verifyManifest } = manifestModule;
const s = { type: 'string' };
const { values: a } = parseArgs({ options: { installer: s, version: s, channel: s, url: s, 'notes-file': s, mandatory: s, out: s, config: s } });
for (const k of ['installer', 'version', 'channel', 'url', 'notes-file', 'out']) if (!a[k]) throw new Error(`Missing --${k}`);
if (!process.env.UPDATE_SIGNING_KEY) throw new Error('UPDATE_SIGNING_KEY is not set');

const config = JSON.parse(readFileSync(a.config ?? new URL('../dist/update.config.json', import.meta.url), 'utf8'));
const privateKey = createPrivateKey(process.env.UPDATE_SIGNING_KEY);
const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
const keyId = Object.keys(config.publicKeys).find((id) => config.publicKeys[id] === spki);
if (!keyId) throw new Error('UPDATE_SIGNING_KEY does not match any public key in update.config.json');

const installer = readFileSync(a.installer);
const manifest = {
  schema: 1,
  app_name: config.appName,
  version: a.version,
  release_channel: a.channel,
  download_url: a.url,
  sha256: createHash('sha256').update(installer).digest('hex'),
  size: installer.length,
  mandatory: a.mandatory === 'true',
  release_notes: readFileSync(a['notes-file'], 'utf8').trim(),
  published_at: new Date().toISOString(),
  key_id: keyId,
};
const signed = { ...manifest, signature: sign(null, canonicalize(manifest), privateKey).toString('base64') };
verifyManifest(signed, config); // the exact check that installed apps will run
writeFileSync(a.out, `${JSON.stringify(signed, null, 2)}\n`);
console.log(`Signed manifest for ${a.version} (${a.channel}) written to ${a.out}`);
