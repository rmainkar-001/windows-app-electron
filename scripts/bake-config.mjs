// Writes dist/update.config.json: the update settings built into this particular build.
import { readFileSync, writeFileSync } from 'node:fs';
import channels from './channels.cjs';

const root = new URL('../', import.meta.url);
const channel = process.env.UPDATE_CHANNEL || 'stable';
if (!Object.hasOwn(channels, channel)) throw new Error(`Unknown UPDATE_CHANNEL "${channel}"`);

const config = JSON.parse(readFileSync(process.env.UPDATE_CONFIG || new URL('update.config.json', root), 'utf8'));
const repo = process.env.RELEASE_REPO || process.env.GITHUB_REPOSITORY;
if (repo) config.manifestUrl = config.manifestUrl.replace('OWNER/REPO', repo);
config.manifestUrl = config.manifestUrl.replace('{channel}', channel);
config.channel = channel;

if (process.env.RELEASE_BUILD === 'true') {
  if (config.allowInsecureLoopback) throw new Error('allowInsecureLoopback must not be set in a release');
  if (!config.manifestUrl.startsWith('https://') || config.manifestUrl.includes('OWNER/REPO')) throw new Error('manifestUrl is not configured');
  if (!Object.keys(config.publicKeys).length) throw new Error('No update public key. Run "npm run keys:generate" first.');
}
writeFileSync(new URL('dist/update.config.json', root), JSON.stringify(config, null, 2));
console.log(`Update channel ${channel}: ${config.manifestUrl}`);
