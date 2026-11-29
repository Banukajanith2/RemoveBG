/// <reference types="vitest/config" />
import { defineConfig, type Plugin, type Connect } from 'vite';
import type { ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CUTOUT_MODEL,
  GPU_FAST_MODEL,
  HQ_MODEL,
  MODELS,
  ORT_VERSION,
  PART_BYTES,
  RUNTIME_WASM,
  SAM_DECODER,
  SAM_ENCODER,
  partCount,
  partName,
} from './src/models/manifest.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const MODELS_CACHE = join(ROOT, 'models-cache');

/** Cross-origin isolation, needed for multithreaded WASM (SharedArrayBuffer). */
const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Same policy as public/_headers. Not used by the dev server (HMR needs inline scripts). */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Files that ship in dist/models: only the defaults the app loads. */
const SHIPPED = new Set([
  ...[...Object.values(DEFAULT_CUTOUT_MODEL), GPU_FAST_MODEL, HQ_MODEL].map((id) => MODELS.find((m) => m.id === id)!.file),
  SAM_ENCODER.file,
  SAM_DECODER.file,
]);

const ORT_DIST = join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const RUNTIME_FILES = new Set(Object.values(RUNTIME_WASM).map((r) => r.file));

/** Writes a file as numbered parts of PART_BYTES into `destDir`. */
function writeParts(src: string, destDir: string, file: string) {
  mkdirSync(destDir, { recursive: true });
  const data = readFileSync(src);
  for (let i = 0; i < partCount(data.length); i++) {
    writeFileSync(join(destDir, partName(file, i)), data.subarray(i * PART_BYTES, (i + 1) * PART_BYTES));
  }
}

/** Serves one part of a file, read straight from disk with a byte range. */
function servePart(res: ServerResponse, path: string, index: number) {
  const size = statSync(path).size;
  const start = index * PART_BYTES;
  if (start >= size) {
    res.statusCode = 404;
    res.end();
    return;
  }
  const end = Math.min(size, start + PART_BYTES) - 1;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(end - start + 1));
  for (const [k, v] of Object.entries(ISOLATION)) res.setHeader(k, v);
  createReadStream(path, { start, end }).pipe(res);
}

/**
 * Dev: serves /models/<file>.pNNN from models-cache (any manifest file, so variants can be
 * compared with ?model=<id>) and /ort/<version>/<file>.pNNN from node_modules.
 * Build: writes the shipped models and both runtime binaries into dist as parts, and drops
 * the whole wasm files Vite would otherwise emit. Nothing is ever downloaded here.
 */
function localModels(): Plugin {
  const known = new Set([...MODELS.map((m) => m.file), SAM_ENCODER.file, SAM_DECODER.file]);
  const PART = /^(.+)\.p(\d{3})$/;
  const handler =
    (dir: string, files: Set<string>): Connect.NextHandleFunction =>
    (req, res, next) => {
      const name = decodeURIComponent((req.url ?? '').split('?')[0]!.replace(/^\//, ''));
      const m = PART.exec(name);
      if (!m || !files.has(m[1]!)) return next();
      const path = join(dir, m[1]!);
      if (!existsSync(path)) {
        res.statusCode = 404;
        res.end(`${m[1]} is missing. Run: npm run models && npm run models:build`);
        return;
      }
      servePart(res, path, Number(m[2]));
    };
  let outDir = 'dist';
  return {
    name: 'local-models',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use('/models', handler(MODELS_CACHE, known));
      server.middlewares.use(`/ort/${ORT_VERSION}`, handler(ORT_DIST, RUNTIME_FILES));
    },
    generateBundle(_, bundle) {
      for (const name of Object.keys(bundle)) if (name.endsWith('.wasm')) delete bundle[name];
    },
    closeBundle() {
      const dist = join(ROOT, outDir);
      for (const file of SHIPPED) {
        const src = join(MODELS_CACHE, file);
        if (!existsSync(src)) {
          this.warn(`models-cache/${file} is missing, dist will not include it`);
          continue;
        }
        writeParts(src, join(dist, 'models'), file);
      }
      for (const file of RUNTIME_FILES) writeParts(join(ORT_DIST, file), join(dist, 'ort', ORT_VERSION), file);
      // Guard: no file in dist may exceed 10 MB (static hosts discourage bigger files).
      const walk = (dir: string): string[] =>
        readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
      const big = walk(dist).filter((f) => statSync(f).size > 10 * 1024 * 1024);
      if (big.length) throw new Error(`Files over 10 MB in dist: ${big.join(', ')}`);
    },
  };
}

/**
 * Writes dist/sw.js from scripts/sw-template.js: the app shell list (HTML, JS, CSS, small
 * files) and a version hash of the build. wasm and models are left out of the shell.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  let base = '/';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
      base = c.base;
    },
    closeBundle() {
      const dist = join(ROOT, outDir);
      const files: string[] = [];
      const walk = (dir: string, rel: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          const r = rel ? `${rel}/${name}` : name;
          if (statSync(p).isDirectory()) {
            if (r !== 'models' && r !== 'ort') walk(p, r);
          } else if (!/\.(wasm|map)$/.test(name) && name !== 'sw.js' && name !== '_headers') files.push(r);
        }
      };
      walk(dist, '');
      const shell = [base, `${base}about/`, ...files.filter((f) => !f.endsWith('index.html')).map((f) => base + f)];
      const hash = createHash('sha256');
      for (const f of files.sort()) hash.update(f).update(readFileSync(join(dist, f)));
      const version = hash.digest('hex').slice(0, 12);
      const tpl = readFileSync(join(ROOT, 'scripts', 'sw-template.js'), 'utf8');
      writeFileSync(join(dist, 'sw.js'), tpl.replace('__VERSION__', version).replace('__SHELL__', JSON.stringify(shell)));
    },
  };
}

export default defineConfig({
  plugins: [react(), localModels(), serviceWorker()],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { main: join(ROOT, 'index.html'), about: join(ROOT, 'about', 'index.html') } },
  },
  server: { headers: ISOLATION },
  preview: { headers: { ...ISOLATION, 'Content-Security-Policy': CSP } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
