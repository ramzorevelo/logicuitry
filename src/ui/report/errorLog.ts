// A small ring of the most recent errors, so a bug report can carry what
// actually went wrong instead of only what the reporter remembers.

import { createRing } from './ring';
import { restoreTrail } from './trail';

export interface LoggedError {
  at: number;
  message: string;
  stack?: string;
}

const CAPACITY = 10;
const ERRORS_KEY = 'lcir.reportErrors';

const isLoggedError = (x: unknown): x is LoggedError => {
  const e = x as Partial<LoggedError> | null;
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof e.at === 'number' &&
    typeof e.message === 'string' &&
    (e.stack === undefined || typeof e.stack === 'string')
  );
};

// A stack is a few KB; ten of them with room to spare.
const ring = createRing<LoggedError>(CAPACITY, ERRORS_KEY, 200_000, isLoggedError);

export function logError(message: string, stack?: string): void {
  // A loop that throws every frame would otherwise rewrite the stored ring every frame.
  const last = ring.items().at(-1);
  if (last && last.message === message && last.stack === stack) return;
  ring.push({ at: Date.now(), message, ...(stack ? { stack } : {}) });
}

/** Oldest first. */
export function recentErrors(): readonly LoggedError[] {
  return ring.items();
}

export function lastError(): LoggedError | undefined {
  return ring.items().at(-1);
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Installed once from main.tsx. The ErrorBoundary reports separately: a React
 *  render error it catches never reaches window.onerror. Both rings come back
 *  from sessionStorage first, so a reload before reporting keeps them. */
export function installErrorLog(): void {
  const storage = sessionStore();
  if (storage) {
    ring.restore(storage);
    restoreTrail(storage);
  }
  window.addEventListener('error', (e) => {
    logError(e.message, e.error instanceof Error ? e.error.stack : undefined);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    logError(
      r instanceof Error
        ? `Unhandled rejection: ${r.message}`
        : `Unhandled rejection: ${String(r)}`,
      r instanceof Error ? r.stack : undefined,
    );
  });
}
