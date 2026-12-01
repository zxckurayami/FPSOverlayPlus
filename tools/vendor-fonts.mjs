import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Download exact, already reviewed WOFF2 subsets and their original notices.
// Runtime code never contacts Google Fonts. --check verifies local bytes only.
const directory = new URL('../assets/fonts/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('sources.json', directory), 'utf8'));
const checkOnly = process.argv.includes('--check');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

if (manifest.repository !== 'google/fonts' || !/^[0-9a-f]{40}$/.test(manifest.revision)) {
  throw new Error('Unexpected font source revision');
}

let total = 0;
let count = 0;
for (const font of manifest.fonts) {
  const files = [
    [font.file, font.url, font.sha256, true],
    [font.licenseFile, font.licenseUrl, font.licenseSha256, false],
    [font.metadataFile, font.metadataUrl, font.metadataSha256, false],
  ];
  for (const [file, source, expected, woff2] of files) {
    if (!/^[a-z0-9-]+(?:\.woff2|-OFL\.txt|-METADATA\.pb)$/.test(file) || !/^[0-9a-f]{64}$/.test(expected)) {
      throw new Error('Invalid font manifest entry');
    }
    const remote = new URL(source);
    const fontHost = woff2 && remote.hostname === 'fonts.gstatic.com' && remote.pathname === '/l/font';
    const noticeHost = !woff2 && remote.hostname === 'raw.githubusercontent.com'
      && remote.pathname.startsWith(`/google/fonts/${manifest.revision}/ofl/`);
    if (remote.protocol !== 'https:' || (!fontHost && !noticeHost)) throw new Error('Unexpected font source');

    const destination = new URL(file, directory);
    let bytes;
    try { bytes = await readFile(destination); } catch { /* First checkout. */ }
    if (!bytes || sha256(bytes) !== expected) {
      if (checkOnly) throw new Error(`Missing or modified font resource: ${file}`);
      const response = await fetch(remote);
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
      if (sha256(bytes) !== expected) throw new Error(`Font integrity check failed: ${file}`);
      await mkdir(directory, { recursive: true });
      await writeFile(destination, bytes);
    }
    if (woff2) {
      if (bytes.subarray(0, 4).toString('ascii') !== 'wOF2' || bytes.length !== font.bytes) {
        throw new Error(`Invalid WOFF2 file: ${file}`);
      }
      total += bytes.length;
    }
    count += 1;
  }
}
if (total > 500_000) throw new Error('Bundled HUD fonts exceed the size budget');
console.log(`${manifest.fonts.length} bundled fonts, ${total} WOFF2 bytes, ${count} resources verified`);
