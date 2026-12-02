import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The catalog packs on Linux without running this project's Windows build.
// Keep the prebuilt DLL auditable and detect stale source/binary pairs before submission.
const root = fileURLToPath(new URL('../', import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (name) => readFile(path.join(root, name));
async function sources(directory) {
  const result = [];
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const name = `${directory}/${entry.name}`;
    if (entry.isDirectory()) result.push(...await sources(name));
    else result.push(name);
  }
  return result;
}

const inputs = [...await sources('native'), 'tools/build-native.ps1',
  'tools/catalog-assets.mjs', 'tools/vendor-presentmon.mjs'].sort();
const sourceHashes = {};
for (const name of inputs) {
  sourceHashes[name] = sha256(Buffer.from((await read(name)).toString('utf8').replace(/\r\n/g, '\n')));
}
const vendorScript = (await read('tools/vendor-presentmon.mjs')).toString('utf8');
const revision = vendorScript.match(/const revision = '([a-f0-9]{40})'/)?.[1];
if (!revision) throw new Error('Pinned PresentMon revision not found');
const binary = await read('assets/fps-native.dll');
const peOffset = binary.readUInt32LE(0x3c);
if (binary.toString('ascii', 0, 2) !== 'MZ' || binary.readUInt32LE(peOffset) !== 0x4550 ||
    binary.readUInt16LE(peOffset + 4) !== 0x8664) {
  throw new Error('Catalog native library must be a Windows x64 PE DLL');
}

if (process.argv.includes('--write')) {
  const license = await read('vendor/PresentMon/LICENSE.txt');
  await writeFile(path.join(root, 'assets/PresentMon-LICENSE.txt'), license);
  await writeFile(path.join(root, 'assets/native-build.json'), JSON.stringify({
    platform: 'windows-x64',
    build: 'MSVC Release /O2 /MT; npm run build:native',
    presentmonRevision: revision,
    sha256: sha256(binary),
    licenseSha256: sha256(license),
    sourceHashes,
  }, null, 2) + '\n');
  console.log('Catalog DLL, license and source hashes recorded');
} else {
  const manifest = JSON.parse(await read('assets/native-build.json'));
  if (manifest.platform !== 'windows-x64' || manifest.presentmonRevision !== revision ||
      manifest.sha256 !== sha256(binary) ||
      manifest.licenseSha256 !== sha256(await read('assets/PresentMon-LICENSE.txt')) ||
      JSON.stringify(manifest.sourceHashes) !== JSON.stringify(sourceHashes)) {
    throw new Error('Catalog native assets are stale or modified. Rebuild on Windows and commit the DLL, license and manifest.');
  }
  console.log('Catalog native assets match their recorded binary, license and source hashes');
}
