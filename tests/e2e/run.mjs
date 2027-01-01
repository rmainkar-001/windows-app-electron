// End-to-end test with real packaged apps: update, update-on-close, crash rollback, dead-exe rollback.
// Windows: real NSIS installers. Linux: the same app and update code with a shell script as installer.
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '../..');
const work = join(root, '.e2e');
const win = process.platform === 'win32';
// The development channel keeps the test away from a real installation of the stable app.
const appName = 'MyWindowsApp Dev';
const packageName = 'dev-my-windows-app';
const local = win ? process.env.LOCALAPPDATA : join(work, 'appdata');
const installDir = win ? join(local, 'Programs', packageName) : join(work, 'installed');
const exe = join(installDir, win ? `${appName}.exe` : packageName);
const updates = join(local, `${appName}-updates`);
const PORT = 38917;
const DEBUG_PORT = 38918;

const env = { ...process.env, UPDATE_CHANNEL: 'development' };
if (!win) Object.assign(env, { LOCALAPPDATA: local, XDG_CONFIG_HOME: join(work, 'config'), ELECTRON_DISABLE_SANDBOX: '1' });

const run = (command, args, extra = {}) => {
  const r = spawnSync(command, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
};
const bin = (file, args, extra) => run(process.execPath, [join(root, 'node_modules', file), ...args], extra);
const version = () => {
  const asar = readFileSync(join(installDir, 'resources', 'app.asar'), 'latin1');
  return /"version": ?"([^"]+)"/.exec(asar.slice(asar.lastIndexOf('"name": "' + packageName)))?.[1];
};
const log = () => (existsSync(join(updates, 'update.log')) ? readFileSync(join(updates, 'update.log'), 'utf8').trim().split('\n').map(JSON.parse) : []);
async function until(what, test, ms = 240_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const v = await Promise.resolve().then(test).catch(() => undefined);
    if (v) return v;
  }
  console.error(log().slice(-25));
  throw new Error(`Timed out: ${what}`);
}
function assert(ok, text) { if (!ok) { console.error(log().slice(-25)); throw new Error(`FAILED: ${text}`); } console.log(`  ok  ${text}`); }

function build(v, fault) {
  console.log(`Building ${v}${fault ? ` (${fault})` : ''}`);
  const main = join(root, 'dist/main/appMain.js');
  const good = readFileSync(main, 'utf8');
  if (fault === 'crash') writeFileSync(main, `throw new Error('broken release');\n`);
  const out = join(work, 'build', v);
  const pack = (...args) => bin('electron-builder/cli.js', ['--config', 'electron-builder.config.cjs', '--publish', 'never',
    `-c.directories.output=${out}`, '-c.compression=store', ...args], { APP_VERSION: v });
  try {
    if (!win) {
      pack('--linux', 'dir');
      if (fault === 'dead-exe') truncateSync(join(out, 'linux-unpacked', packageName), 4096);
      const installer = join(out, 'setup.sh');
      writeFileSync(installer, `#!/bin/sh\nset -e\nrm -rf '${installDir}'\ncp -a '${join(out, 'linux-unpacked')}' '${installDir}'\n`);
      chmodSync(installer, 0o755);
      return installer;
    }
    if (fault === 'dead-exe') {
      pack('--win', 'dir', '--x64');
      truncateSync(join(out, 'win-unpacked', `${appName}.exe`), 4096);
      pack('--win', 'nsis', '--x64', '--prepackaged', join(out, 'win-unpacked'));
    } else pack('--win', 'nsis', '--x64');
    return join(out, readdirSync(out).find((f) => f.endsWith('-setup.exe')));
  } finally {
    writeFileSync(main, good);
  }
}

// --- build -------------------------------------------------------------------------------------
if (win) spawnSync('taskkill', ['/IM', `${appName}.exe`, '/T', '/F']);
rmSync(work, { recursive: true, force: true });
rmSync(updates, { recursive: true, force: true });
mkdirSync(join(work, 'www'), { recursive: true });
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const signingKey = privateKey.export({ type: 'pkcs8', format: 'pem' });
writeFileSync(join(work, 'config.json'), JSON.stringify({
  appName: 'MyWindowsApp', manifestUrl: `http://127.0.0.1:${PORT}/manifest.json`, publisherName: '', allowInsecureLoopback: true,
  publicKeys: { test: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
}));
run(process.execPath, ['scripts/clean.mjs']);
bin('typescript/bin/tsc', ['-p', 'tsconfig.main.json']);
bin('vite/bin/vite.js', ['build']);
run(process.execPath, ['scripts/bake-config.mjs'], { UPDATE_CONFIG: join(work, 'config.json') });
const packages = { '1.0.0': build('1.0.0'), '1.0.1': build('1.0.1'), '1.0.2': build('1.0.2'), '1.0.3': build('1.0.3', 'crash'), '1.0.4': build('1.0.4', 'dead-exe') };

function publish(v) {
  writeFileSync(join(work, 'notes.txt'), `Test release ${v}`);
  run(process.execPath, ['scripts/make-manifest.mjs', '--installer', packages[v], '--version', v, '--channel', 'development',
    '--url', `http://127.0.0.1:${PORT}/${v}`, '--notes-file', join(work, 'notes.txt'), '--out', join(work, 'www/manifest.json')], { UPDATE_SIGNING_KEY: signingKey });
}
const server = createServer((req, res) => {
  const file = req.url === '/manifest.json' ? join(work, 'www/manifest.json') : packages[req.url.slice(1)];
  if (!file || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-length': statSync(file).size });
  return createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1');

// --- drive the app through its real window -------------------------------------------------------
async function evaluate(expression) {
  const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const reply = new Promise((ok) => { ws.onmessage = (m) => ok(JSON.parse(m.data)); ws.onclose = () => ok({}); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  const r = await reply;
  ws.close();
  return r.result?.result?.value;
}
async function screenshot(name) {
  const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok) => { ws.onopen = ok; });
  const reply = new Promise((ok) => { ws.onmessage = (m) => ok(JSON.parse(m.data)); });
  ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
  writeFileSync(join(work, `${name}.png`), Buffer.from((await reply).result.data, 'base64'));
  ws.close();
}
const running = [];
async function startApp() {
  const child = spawn(exe, [`--remote-debugging-port=${DEBUG_PORT}`], { env, stdio: 'ignore' });
  running.push(child);
  await until('window opens', () => evaluate('!!window.api && !!document.querySelector(".card, .shell")'), 60_000);
  return child;
}
const status = () => evaluate('window.api.getStatus()');
async function stopApp() {
  if (win) spawnSync('taskkill', ['/IM', `${appName}.exe`, '/T', '/F']);
  else spawnSync('pkill', ['-9', '-f', installDir]);
  await sleep(1500);
}
async function downloadUpdate(v) {
  await evaluate('window.api.checkForUpdates()');
  await until(`${v} ready`, async () => { const s = await status(); return s.state === 'ready' && s.latestVersion === v; });
}
const settled = (event) => until(event, () => log().some((l) => l.event === event) && !existsSync(join(updates, 'transaction.json')));
const clearLog = () => { if (existsSync(join(updates, 'update.log'))) renameSync(join(updates, 'update.log'), join(updates, `update-${Date.now()}.log`)); };

try {
  console.log('Install 1.0.0');
  run(packages['1.0.0'], win ? ['/S'] : []);
  assert(version() === '1.0.0', '1.0.0 installed');

  console.log('Offline and tampered updates');
  await startApp();
  await evaluate('window.api.startMain()');
  const made = await evaluate(`window.api.setUp({ restaurantName: 'Keep me', gstScheme: 'unregistered', gstin: '', ownerName: 'Asha', pin: '2468', tables: ['1'] })`);
  assert(made?.ok, 'restaurant created');
  await evaluate('window.api.checkForUpdates()');
  assert((await status()).state === 'error', 'nothing published yet is reported, app keeps running');
  publish('1.0.1');
  const manifest = readFileSync(join(work, 'www/manifest.json'), 'utf8');
  writeFileSync(join(work, 'www/manifest.json'), manifest.replace('"mandatory": false', '"mandatory": true'));
  await evaluate('window.api.checkForUpdates()');
  assert(/signature/.test((await status()).message), 'changed manifest refused');
  assert(!existsSync(join(updates, 'downloads')), 'nothing downloaded for it');

  console.log('Update with restart');
  writeFileSync(join(work, 'www/manifest.json'), manifest);
  await downloadUpdate('1.0.1');
  await screenshot('ready');
  await evaluate('window.api.installUpdate()');
  await settled('update.committed');
  assert(version() === '1.0.1', '1.0.1 installed and confirmed');
  assert(log().some((l) => l.event === 'app.started' && l.version === '1.0.1' && !l.probe), 'app reopened by itself');
  await stopApp();

  console.log('Update when the app is closed');
  clearLog();
  publish('1.0.2');
  await startApp();
  assert((await evaluate('window.api.people()'))?.result?.restaurant === 'Keep me', 'restaurant data kept');
  await downloadUpdate('1.0.2');
  await evaluate('window.close()');
  await settled('update.committed');
  assert(version() === '1.0.2', '1.0.2 installed after closing');
  assert(log().some((l) => l.event === 'app.started' && l.probe), 'checked in the background without opening a window');

  for (const [v, what] of [['1.0.3', 'version that crashes at startup'], ['1.0.4', 'version whose program file is damaged']]) {
    console.log(`Rollback: ${what}`);
    clearLog();
    publish(v);
    await startApp();
    await downloadUpdate(v);
    await evaluate('window.api.installUpdate()');
    await settled('rollback.finished');
    assert(version() === '1.0.2', '1.0.2 restored');
    await until('old version reopened', () => log().filter((l) => l.event === 'app.started' && l.version === '1.0.2').length >= 2);
    await stopApp();
    await startApp();
    assert((await status()).rolledBackFrom === v, 'person is told about it');
    assert((await evaluate('window.api.people()'))?.result?.restaurant === 'Keep me', 'restaurant data kept');
    if (v === '1.0.4') await screenshot('rolled-back');
    await stopApp();
  }
  console.log('\nAll end-to-end checks passed.');
} finally {
  await stopApp();
  server.close();
}
