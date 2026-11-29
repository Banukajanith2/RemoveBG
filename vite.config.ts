/// <reference types="vitest/config" />
import { defineConfig, type Plugin, type Connect } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CUTOUT_MODEL, GPU_FAST_MODEL, HQ_MODEL, MODELS, SAM_DECODER, SAM_ENCODER } from './src/models/manifest.ts';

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

/**
 * Serves /models/<file> from models-cache in dev (any manifest file, so variants can be
 * compared with ?model=<id>), and copies the shipped files into dist/models on build.
 * Nothing is ever downloaded here.
 */
function localModels(): Plugin {
  const known = new Set([...MODELS.map((m) => m.file), SAM_ENCODER.file, SAM_DECODER.file]);
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const name = decodeURIComponent((req.url ?? '').split('?')[0]!.replace(/^\//, ''));
    if (!known.has(name)) return next();
    const path = join(MODELS_CACHE, name);
    if (!existsSync(path)) {
      res.statusCode = 404;
      res.end(`Model ${name} is not in models-cache. Run: npm run models && npm run models:build`);
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(statSync(path).size));
    for (const [k, v] of Object.entries(ISOLATION)) res.setHeader(k, v);
    createReadStream(path).pipe(res);
  };
  let outDir = 'dist';
  return {
    name: 'local-models',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use('/models', handler);
    },
    closeBundle() {
      const dest = join(ROOT, outDir, 'models');
      mkdirSync(dest, { recursive: true });
      for (const file of SHIPPED) {
        const src = join(MODELS_CACHE, file);
        if (!existsSync(src)) {
          this.warn(`models-cache/${file} is missing, dist will not include it`);
          continue;
        }
        copyFileSync(src, join(dest, file));
      }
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
            if (r !== 'models') walk(p, r);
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
