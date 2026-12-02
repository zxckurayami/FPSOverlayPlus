import { mkdir, readFile, writeFile } from 'node:fs/promises';
const css = (await readFile(new URL('../frontend/settings/settings.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const destination = new URL('../frontend/settings/style.generated.ts', import.meta.url);
const output = `// Generated from settings.css by tools/prepare-styles.mjs.\nexport default ${JSON.stringify(css)};\n`;
if (process.argv.includes('--check')) {
  if (await readFile(destination, 'utf8') !== output) {
    throw new Error('Settings stylesheet is stale. Run node tools/prepare-styles.mjs and commit its output.');
  }
  console.log('Tracked settings stylesheet matches settings.css');
} else {
  await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
  await writeFile(destination, output);
}
