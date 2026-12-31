import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export type Logger = (level: 'info' | 'warn' | 'error', event: string, data?: Record<string, unknown>) => void;

/** One JSON object per line. Rotates to `.1` at 1 MB. Logging problems never stop the app. */
export function createLogger(file: string, source: string, maxBytes = 1024 * 1024): Logger {
  try { mkdirSync(dirname(file), { recursive: true }); } catch { /* reported by later writes */ }
  return (level, event, data = {}) => {
    try {
      try { if (statSync(file).size > maxBytes) renameSync(file, `${file}.1`); } catch { /* no log yet */ }
      appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), level, source, event, ...data })}\n`);
    } catch (e) {
      console.error('log write failed', e);
    }
  };
}
