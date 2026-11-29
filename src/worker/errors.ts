import type { ErrorKind, WorkerError } from './protocol';

export class AppError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
    public extra: Partial<WorkerError> = {},
  ) {
    super(message);
  }
}

/** Maps any thrown value to a kind the UI can explain in plain language. */
export function classifyError(e: unknown): WorkerError {
  if (e instanceof AppError) return { kind: e.kind, message: e.message, ...e.extra };
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  const low = msg.toLowerCase();
  if (
    low.includes('bad_alloc') ||
    low.includes('out of memory') ||
    low.includes('allocation failed') ||
    low.includes('memory access out of bounds') ||
    (e instanceof RangeError && low.includes('buffer'))
  ) {
    return { kind: 'memory', message: msg };
  }
  if (e instanceof TypeError && (low.includes('fetch') || low.includes('network'))) {
    return { kind: 'network', message: msg };
  }
  return { kind: 'unknown', message: msg };
}
