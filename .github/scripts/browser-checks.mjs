import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const base = 'http://127.0.0.1:4173/preview/';
const executablePath = process.env.FPS_TEST_BROWSER || chromium.executablePath();
await access(executablePath);
const occupied = await fetch(base, { signal: AbortSignal.timeout(1_000) }).then(() => true, () => false);
if (occupied) throw new Error('Port 4173 is already in use; stop the existing preview before running this suite');

const preview = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4173', '--strictPort',
], { stdio: 'inherit' });
let previewExited = false;
preview.once('exit', () => { previewExited = true; });

try {
  let ready = false;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && !previewExited) {
    try { ready = (await fetch(base, { signal: AbortSignal.timeout(1_000) })).ok; } catch { /* Vite is starting. */ }
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error('Preview did not become ready on port 4173');

  for (const file of ['tests/ui-check.mjs', 'tests/hud-layout.mjs', 'tests/hud-presentation.mjs', 'tests/hud-labels.mjs']) {
    await new Promise((resolve, reject) => {
      const check = spawn(process.execPath, [file], {
        stdio: 'inherit', env: { ...process.env, FPS_TEST_BROWSER: executablePath },
      });
      check.once('error', reject);
      check.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${file} exited with ${code}`)));
    });
  }
} finally {
  if (!previewExited) preview.kill();
}
