// Estimated progress for steps the runtime cannot report progress for (a model run is one
// call with no callbacks). The estimate is the duration of the same step last time on this
// device, falling back to typical defaults. The shown percentage never reaches 100 before
// the step really finishes.

const KEY = 'removebg.durations';

/** Typical durations (ms) on a mid-range laptop, used until a real measurement exists. */
const DEFAULTS: Record<string, number> = {
  'isnet-w8|wasm': 4000,
  'isnet-w8|webgpu': 5000,
  'isnet-fp16|webgpu': 3500,
  'birefnet-lite-fp16|webgpu': 15000,
  'mobilesam-encoder|wasm': 4000,
  'mobilesam-encoder|webgpu': 2500,
};

export function stepKey(modelId: string, backend: string, step: 'run' | 'selftest' | 'total' = 'run'): string {
  return step === 'run' ? `${modelId}|${backend}` : `${modelId}|${backend}|${step}`;
}

function load(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function expectedMs(key: string): number {
  const stored = load()[key];
  if (stored && stored > 0) return stored;
  const base = key.replace(/\|(selftest|total)$/, '');
  const d = DEFAULTS[base] ?? 5000;
  if (key.endsWith('|selftest')) return d * 1.3;
  if (key.endsWith('|total')) return d + 1500; // + loading the model from cache and starting the session
  return d;
}

export function recordMs(key: string, ms: number | undefined) {
  if (!ms || ms <= 0) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), [key]: Math.round(ms) }));
  } catch {
    // storage blocked: defaults are used next time
  }
}

/**
 * Elapsed time to a percentage: linear up to 90% at the expected time, then easing
 * toward 99% so a slower run never shows 100% early.
 */
export function estimatedPercent(elapsed: number, expected: number): number {
  if (expected <= 0) return 0;
  const r = elapsed / expected;
  const p = r <= 1 ? 90 * r : 90 + 9 * (1 - Math.exp(-(r - 1) * 1.5));
  return Math.max(0, Math.min(99, Math.round(p)));
}
