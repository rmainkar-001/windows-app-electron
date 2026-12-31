export type UpdateErrorCode =
  | 'NETWORK' | 'SERVER' | 'MANIFEST_INVALID' | 'SIGNATURE_INVALID' | 'HASH_MISMATCH'
  | 'AUTHENTICODE_INVALID' | 'INSECURE_URL' | 'DISK_SPACE' | 'INSTALL_FAILED' | 'NOT_CONFIGURED';

/** `message` is written for the person using the app; `detail` is for the log. */
export class UpdateError extends Error {
  constructor(readonly code: UpdateErrorCode, message: string, readonly detail?: string) {
    super(message);
    this.name = 'UpdateError';
  }
}

export const errorInfo = (e: unknown): Record<string, unknown> =>
  e instanceof UpdateError ? { code: e.code, error: e.message, detail: e.detail }
    : { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
