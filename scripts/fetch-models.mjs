// Downloads model source files once into models-cache/sources.
// - Prints the size before each download.
// - Files over 20 MB need explicit confirmation (interactive "y", or --yes=<id>[,<id>]).
// - Streams to a .part file while hashing, verifies SHA-256 (and md5 if given), then renames.
// - Skips files that are already present with the right size and hash. Never re-downloads.
//
// Usage: node scripts/fetch-models.mjs [--list] [--only=<id>] [--yes=<id>,<id>]

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SOURCES } from '../src/models/manifest.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'models-cache', 'sources');
const LIMIT = 20 * 1024 * 1024;

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const preApproved = new Set(typeof args.yes === 'string' ? args.yes.split(',') : []);
const mb = (n) => (n / 1e6).toFixed(1) + ' MB';

async function hashFile(path) {
  const sha = createHash('sha256');
  const md5 = createHash('md5');
  for await (const chunk of createReadStream(path)) {
    sha.update(chunk);
    md5.update(chunk);
  }
  return { sha256: sha.digest('hex'), md5: md5.digest('hex') };
}

function checkHashes(src, got) {
  if (src.sha256 && got.sha256 !== src.sha256) return `sha256 mismatch: expected ${src.sha256}, got ${got.sha256}`;
  if (src.md5 && got.md5 !== src.md5) return `md5 mismatch: expected ${src.md5}, got ${got.md5}`;
  if (!src.sha256 && !src.md5) return 'no checksum pinned in the manifest';
  return null;
}

async function confirm(src) {
  if (src.bytes <= LIMIT || preApproved.has(src.id)) return true;
  if (!process.stdin.isTTY) {
    console.log(`  ${src.id} is ${mb(src.bytes)} (over 20 MB). Re-run with --yes=${src.id} to approve.`);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`  Download ${src.id} (${mb(src.bytes)})? [y/N] `);
  rl.close();
  return answer.trim().toLowerCase() === 'y';
}

async function fetchOne(src) {
  const dir = src.serve ? join(ROOT, 'models-cache') : SRC_DIR;
  const dest = join(dir, src.file);
  console.log(`\n${src.id}: ${src.file}, ${mb(src.bytes)}, ${src.license}`);
  if (existsSync(dest)) {
    const size = statSync(dest).size;
    if (size === src.bytes) {
      const got = await hashFile(dest);
      const err = checkHashes(src, got);
      if (!err) {
        console.log(`  present and verified, skipping. sha256 ${got.sha256}`);
        return;
      }
      console.log(`  present but ${err}. Not deleting it automatically, please check the file.`);
      return;
    }
    console.log(`  present with size ${size}, expected ${src.bytes}. Not deleting it automatically.`);
    return;
  }
  if (!(await confirm(src))) {
    console.log('  skipped (not approved).');
    return;
  }
  mkdirSync(dir, { recursive: true });
  const part = dest + '.part';
  const res = await fetch(src.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${src.url}`);
  const total = Number(res.headers.get('content-length')) || src.bytes;
  if (total !== src.bytes) {
    res.body.cancel();
    throw new Error(`server reports ${total} bytes, manifest says ${src.bytes}. Not downloading.`);
  }
  const sha = createHash('sha256');
  const md5 = createHash('md5');
  let done = 0;
  let lastPct = -1;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    sha.update(chunk);
    md5.update(chunk);
    done += chunk.length;
    const pct = Math.floor((done / total) * 100);
    if (pct % 5 === 0 && pct !== lastPct) {
      lastPct = pct;
      process.stdout.write(`  ${mb(done)} / ${mb(total)} (${pct}%)\n`);
    }
  });
  await pipeline(body, createWriteStream(part));
  const got = { sha256: sha.digest('hex'), md5: md5.digest('hex') };
  const err = checkHashes(src, got);
  if (err) {
    unlinkSync(part);
    throw new Error(`${src.id}: ${err}. Partial file removed.`);
  }
  renameSync(part, dest);
  console.log(`  verified. sha256 ${got.sha256}${src.sha256 ? '' : '  (pin this in src/models/manifest.ts)'}`);
}

const list = args.only ? SOURCES.filter((s) => s.id === args.only) : SOURCES;
if (args.list) {
  for (const s of list) console.log(`${s.id}  ${mb(s.bytes)}  ${s.license}  ${s.url}`);
} else {
  for (const s of list) await fetchOne(s);
}
