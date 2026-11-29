// Loads model and runtime bytes through the Cache API so each file downloads once per
// device. Files are served in parts (see PART_BYTES); they are fetched in order into one
// buffer, and every load (network or cache) is checked against the expected size and
// SHA-256 before use.

import { PART_BYTES, partCount, partName, type ModelFile } from '../models/manifest';
import { AppError } from './errors';

export const MODEL_CACHE = 'removebg-models-v1';

export interface LoadProgress {
  loaded: number;
  total: number;
  cached: boolean;
}

function base(dir: string): URL {
  return new URL(import.meta.env.BASE_URL + dir, self.location.origin);
}

/** Cache key for the whole file. The hash in the query makes a rebuilt file a new entry. */
export function modelRequestUrl(spec: ModelFile, dir = 'models/'): string {
  return new URL(`${spec.file}?v=${spec.sha256.slice(0, 16)}`, base(dir)).href;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(MODEL_CACHE);
  } catch {
    return null; // private mode or storage blocked: still works, just downloads again next time
  }
}

export async function loadFileBytes(spec: ModelFile, dir: string, onProgress: (p: LoadProgress) => void): Promise<Uint8Array> {
  const key = modelRequestUrl(spec, dir);
  const cache = await openCache();

  const hit = cache ? await cache.match(key) : undefined;
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer());
    if (buf.byteLength === spec.bytes && (await sha256Hex(buf)) === spec.sha256) {
      onProgress({ loaded: spec.bytes, total: spec.bytes, cached: true });
      return buf;
    }
    await cache!.delete(key); // corrupt or stale entry
  }

  const buf = new Uint8Array(spec.bytes);
  let loaded = 0;
  let last = 0;
  const parts = partCount(spec.bytes);
  for (let i = 0; i < parts; i++) {
    const res = await fetch(new URL(partName(spec.file, i), base(dir)).href, { credentials: 'same-origin' });
    if (!res.ok || !res.body) throw new AppError('network', `Download failed (HTTP ${res.status}).`);
    const expected = Math.min(PART_BYTES, spec.bytes - i * PART_BYTES);
    const start = loaded;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (loaded + value.byteLength > start + expected) {
        await reader.cancel();
        throw new AppError('integrity', 'A downloaded file is larger than expected. It was not used.');
      }
      buf.set(value, loaded);
      loaded += value.byteLength;
      const now = performance.now();
      if (now - last > 100) {
        last = now;
        onProgress({ loaded, total: spec.bytes, cached: false });
      }
    }
    if (loaded - start !== expected) throw new AppError('integrity', 'A downloaded file was cut short. It was not used.');
  }
  onProgress({ loaded, total: spec.bytes, cached: false });
  if (loaded !== spec.bytes || (await sha256Hex(buf)) !== spec.sha256) {
    throw new AppError('integrity', 'The downloaded file did not match its checksum. It was not used.');
  }
  if (cache) {
    try {
      await cache.put(key, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.byteLength) } }));
    } catch {
      // Quota exceeded: keep going, the file is in memory for this session.
    }
  }
  return buf;
}

export function loadModelBytes(spec: ModelFile, onProgress: (p: LoadProgress) => void): Promise<Uint8Array> {
  return loadFileBytes(spec, 'models/', onProgress);
}
