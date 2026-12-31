import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { UpdateError } from './errors';

export type AuthenticodeCheck = (file: string, publisherName: string) => Promise<void>;

// The path travels in an environment variable, so a file name can never become script text.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$s = Get-AuthenticodeSignature -LiteralPath $env:UPDATE_PACKAGE_PATH
$n = if ($s.SignerCertificate) { $s.SignerCertificate.GetNameInfo('SimpleName', $false) } else { '' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
@{ status = [string]$s.Status; publisher = $n } | ConvertTo-Json -Compress`;

/** Asks Windows itself whether the signature is valid and trusted, and who signed it. Fails closed. */
export const verifyAuthenticode: AuthenticodeCheck = async (file, publisherName) => {
  const fail = (detail: string) => new UpdateError('AUTHENTICODE_INVALID',
    'The update was refused because it is not signed by the expected publisher.', detail);
  if (process.platform !== 'win32') throw fail('Authenticode can only be checked on Windows');

  const env: NodeJS.ProcessEnv = { ...process.env, UPDATE_PACKAGE_PATH: file };
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k];
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const output = await new Promise<string>((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { env, windowsHide: true, timeout: 60_000 }, (e, stdout) => (e ? reject(fail(e.message)) : resolve(stdout)));
  });
  let result: { status?: string; publisher?: string };
  try { result = JSON.parse(output.trim()); } catch { throw fail(`unexpected output: ${output.slice(0, 200)}`); }
  if (result.status !== 'Valid') throw fail(`signature status is ${result.status}`);
  if (result.publisher !== publisherName) throw fail(`signed by "${result.publisher}"`);
};
