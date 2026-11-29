// Fails if any project text file contains an em dash (U+2014). Project rule: no em dashes
// in UI copy, docs, comments, or commit messages. Also checks the local .md docs.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'models-cache', 'dist', '.git', '.venv', 'test-results', 'playwright-report']);
const EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.html', '.css', '.py', '.txt', '.toml', '.yml', '.yaml', '']);
const EM = String.fromCharCode(0x2014);

const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (EXT.has(extname(name).toLowerCase()) && st.size < 2_000_000) {
      const lines = readFileSync(p, 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (l.includes(EM)) hits.push(`${relative(ROOT, p)}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
  }
}
walk(ROOT);
if (process.argv[2]) {
  // Optional: check a commit message file (used by the commit-msg hook).
  const msg = readFileSync(process.argv[2], 'utf8');
  if (msg.includes(EM)) hits.push(`commit message: ${msg.split('\n')[0]}`);
}
if (hits.length) {
  console.error('Em dash found (use commas, periods, or parentheses instead):\n' + hits.join('\n'));
  process.exit(1);
}
console.log('No em dashes found.');
