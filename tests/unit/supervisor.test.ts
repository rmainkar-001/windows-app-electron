import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runSupervisor } from '../../src/updater/supervisor';
import { recoveryExeName, type Transaction, UpdateStore } from '../../src/updater/transaction';
import { config, sha, signed, tempDir } from './helpers';

// Small shell scripts stand in for the app and the installer. Windows is covered by the e2e test.
describe.skipIf(process.platform === 'win32')('supervisor', () => {
  let store: UpdateStore;
  let installDir: string;
  const script = (file: string, body: string) => fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const healthy = () => `echo '{"token":"t","version":"1.0.1"}' > '${store.root}/health.json'`;
  const installed = () => fs.readFileSync(join(installDir, 'version'), 'utf8').trim();

  beforeEach(() => {
    const dir = tempDir();
    store = new UpdateStore(fs, join(dir, 'updates'));
    installDir = join(dir, 'app');
    for (const d of [installDir, store.recovery, store.downloads]) fs.mkdirSync(d, { recursive: true });
    for (const d of [installDir, store.recovery]) fs.writeFileSync(join(d, 'version'), '1.0.0');
    script(join(installDir, 'app'), 'exit 0');
    script(join(store.recovery, recoveryExeName('app')), 'exit 0');
  });

  async function prepare(newApp: string, patch: Partial<Transaction> = {}, installer?: string) {
    const pkg = store.packagePath('1.0.1');
    script(pkg, installer ?? `echo 1.0.1 > '${installDir}/version'\ncat > '${installDir}/app' <<'X'\n#!/bin/sh\n${newApp}\nX`);
    const body = fs.readFileSync(pkg);
    await store.writeTransaction({
      token: 't', from: '1.0.0', to: '1.0.1', phase: 'prepared', mode: 'quit', installDir, exeName: 'app',
      appPid: spawnSync('true').pid, supervisorPid: null, startedAt: Date.now(), manifest: signed({ sha256: sha(body), size: body.length }), ...patch,
    });
  }
  const clearResume = vi.fn();
  const run = (over = {}) => runSupervisor({
    store, config, log: () => undefined, clearResume, verifyAuthenticode: async () => undefined,
    installerArgs: [], healthTimeoutMs: 1500, settleMs: 500, ...over,
  });
  const expectRestored = async () => {
    expect(installed()).toBe('1.0.0');
    expect(fs.existsSync(join(installDir, 'app'))).toBe(true);
    expect((await store.readFailed())?.version).toBe('1.0.1');
    expect(await store.readTransaction()).toBeNull();
  };

  it('keeps an update that reports healthy', async () => {
    await prepare(`${healthy()}\nsleep 1`);
    expect(await run()).toBe('committed');
    expect(installed()).toBe('1.0.1');
    expect(clearResume).toHaveBeenCalled();
  });
  it('rolls back a version that hangs', async () => {
    await prepare('sleep 30');
    expect(await run()).toBe('rolled-back');
    await expectRestored();
  });
  it('rolls back a version that crashes right after reporting healthy', async () => {
    await prepare(`${healthy()}\nsleep 0.3\nexit 3`);
    expect(await run()).toBe('rolled-back');
    await expectRestored();
  });
  it('rolls back when the installer fails half way', async () => {
    await prepare('', {}, `rm '${installDir}/app'\nexit 2`);
    expect(await run()).toBe('rolled-back');
    await expectRestored();
  });
  it('restores after a power cut, even if the install folder is gone', async () => {
    await prepare('', { phase: 'rolling-back' });
    fs.rmSync(installDir, { recursive: true });
    expect(await run()).toBe('rolled-back');
    await expectRestored();
  });
  it('does not touch the installation when verification fails', async () => {
    await prepare(healthy());
    fs.appendFileSync(store.packagePath('1.0.1'), 'tampered');
    expect(await run()).toBe('aborted');
    expect(installed()).toBe('1.0.0');

    await prepare(healthy());
    expect(await run({ config: { ...config, publisherName: 'Me' }, verifyAuthenticode: async () => { throw new Error('unsigned'); } })).toBe('aborted');
    expect(installed()).toBe('1.0.0');
  });
});
