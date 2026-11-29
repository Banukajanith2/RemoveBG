// Runs scripts/build_isnet.py with the project venv (Python 3.12, see scripts/requirements.txt).
// Usage: npm run models:build [-- w8 uint8 fp16]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const py =
  process.platform === 'win32' ? join(ROOT, 'scripts', '.venv', 'Scripts', 'python.exe') : join(ROOT, 'scripts', '.venv', 'bin', 'python');
if (!existsSync(py)) {
  console.error(
    'Python venv missing. Create it with:\n  python -m pip install uv\n  python -m uv venv --python 3.12 scripts/.venv\n  python -m uv pip install --python ' +
      py +
      ' -r scripts/requirements.txt',
  );
  process.exit(1);
}
const r = spawnSync(py, [join(ROOT, 'scripts', 'build_isnet.py'), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, PYTHONWARNINGS: 'ignore' },
});
process.exit(r.status ?? 1);
