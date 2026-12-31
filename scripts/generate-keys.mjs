// Creates the Ed25519 key pair that signs update manifests.
// The public key goes into update.config.json. The private key is written OUTSIDE the project.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const configFile = new URL('../update.config.json', import.meta.url);
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const spki = publicKey.export({ type: 'spki', format: 'der' });
const id = createHash('sha256').update(spki).digest('hex').slice(0, 16);

const dir = join(homedir(), '.update-signing-keys');
const file = join(dir, `update-key-${id}.pem`);
mkdirSync(dir, { recursive: true, mode: 0o700 });
if (existsSync(file)) throw new Error(`${file} already exists`);
writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });

const config = JSON.parse(readFileSync(configFile, 'utf8'));
config.publicKeys[id] = spki.toString('base64'); // older keys stay, so existing installs keep working
writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

console.log(`Public key ${id} added to update.config.json. Commit that file.

Private key: ${file}
  1. Put its full contents in the GitHub Actions secret UPDATE_SIGNING_KEY.
  2. Keep an offline backup. If you lose it, installed apps can no longer be updated.
  3. Never commit it or send it to anyone.`);
