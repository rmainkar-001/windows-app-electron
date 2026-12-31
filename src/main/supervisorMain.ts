import { app } from 'electron';
import * as originalFs from 'original-fs';
import { join } from 'node:path';
import { verifyAuthenticode } from '../updater/authenticode';
import { errorInfo } from '../updater/errors';
import { createLogger } from '../updater/logger';
import { runSupervisor } from '../updater/supervisor';
import { SUPERVISOR_FLAG, UpdateStore } from '../updater/transaction';
import { config, setResume, updatesRoot } from './paths';

export async function start(): Promise<void> {
  const store = new UpdateStore(originalFs, updatesRoot);
  const log = createLogger(store.log, 'supervisor');
  app.setPath('userData', join(updatesRoot, 'supervisor-profile')); // never touch the app's own profile
  app.disableHardwareAcceleration();
  // A second copy (for example started at sign-in) must not work on the same files.
  if (!app.requestSingleInstanceLock()) return app.exit(0);
  await app.whenReady();
  try {
    log('info', 'supervisor.result', {
      result: await runSupervisor({ store, config, log, verifyAuthenticode, clearResume: () => setResume(null, SUPERVISOR_FLAG) }),
    });
    app.exit(0);
  } catch (e) {
    log('error', 'supervisor.crashed', errorInfo(e));
    app.exit(1);
  }
}
