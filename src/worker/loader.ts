// Loads model bytes through the Cache API so each model downloads once per device.
// Every load (network or cache) is checked against the manifest size and SHA-256.

import type { ModelSpec } from '../models/manifest';
import { AppError } from './errors';

export const MODEL_CACHE = 'removebg-models-v1';

export interface LoadProgress {
  loaded: number;
  total: number;
  cached: boolean;
}

export function modelRequestUrl(spec: ModelSpec): string {
  // The hash in the query makes a rebuilt model a new cache entry.
  const base = new URL(import.meta.env.BASE_URL + 'models/', self.location.origin);
  return new URL(`${spec.file}?v=${spec.sha256.slice(0, 16)}`, base).href;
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

export async function loadModelBytes(spec: ModelSpec, onProgress: (p: LoadProgress) => void): Promise<Uint8Array> {
  const url = modelRequestUrl(spec);
  const cache = await openCache();

  const hit = cache ? await cache.match(url) : undefined;
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer());
    if (buf.byteLength === spec.bytes && (await sha256Hex(buf)) === spec.sha256) {
      onProgress({ loaded: spec.bytes, total: spec.bytes, cached: true });
      return buf;
    }
    await cache!.delete(url); // corrupt or stale entry
  }

  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok || !res.body) throw new AppError('network', `Model download failed (HTTP ${res.status}).`);

  const buf = new Uint8Array(spec.bytes);
  const reader = res.body.getReader();
  let loaded = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > spec.bytes) {
      await reader.cancel();
      throw new AppError('integrity', 'The model file is larger than expected. It was not used.');
    }
    buf.set(value, loaded);
    loaded += value.byteLength;
    const now = performance.now();
    if (now - last > 100) {
      last = now;
      onProgress({ loaded, total: spec.bytes, cached: false });
    }
  }
  onProgress({ loaded, total: spec.bytes, cached: false });
  if (loaded !== spec.bytes || (await sha256Hex(buf)) !== spec.sha256) {
    throw new AppError('integrity', 'The downloaded model did not match its checksum. It was not used.');
  }
  if (cache) {
    try {
      await cache.put(
        url,
        new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.byteLength) } }),
      );
    } catch {
      // Quota exceeded: keep going, the model is in memory for this session.
    }
  }
  return buf;
}
