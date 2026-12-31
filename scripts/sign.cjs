// electron-builder signing hook for cloud signing services (SSL.com eSigner, DigiCert KeyLocker, ...).
// WINDOWS_SIGN_COMMAND is your provider's command line, with {file} where the file name belongs.
const { spawnSync } = require('node:child_process');

module.exports = async ({ path }) => {
  const command = process.env.WINDOWS_SIGN_COMMAND.replaceAll('{file}', `"${path}"`);
  const { status } = spawnSync(command, { shell: true, stdio: 'inherit' });
  if (status !== 0) throw new Error(`Signing failed for ${path}`); // the command is not printed; it can hold secrets
};
