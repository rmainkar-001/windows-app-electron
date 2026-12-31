import { SUPERVISOR_FLAG } from '../updater/transaction';

// Kept minimal on purpose: supervisor mode must not load any of the application's own code.
if (process.argv.includes(SUPERVISOR_FLAG)) {
  void import('./supervisorMain.js').then((m) => m.start());
} else {
  void import('./appMain.js').then((m) => m.start()).catch((e: unknown) => {
    console.error(e);
    process.exit(1); // lets the supervisor see the failure at once
  });
}
