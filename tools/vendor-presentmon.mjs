import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const revision = '8170aab2b770556b0c4a190602c4448b0cda4a47'; // PresentMon v2.3.0, MIT
const repository = 'GameTechDev/PresentMon';
const response = await fetch(`https://api.github.com/repos/${repository}/git/trees/${revision}?recursive=1`, {
  headers: { 'User-Agent': 'FPS-Overlay-Plus-build' },
});
if (!response.ok) throw new Error(`GitHub tree request: ${response.status}`);
const tree = await response.json();
if (tree.truncated || tree.sha !== revision) throw new Error('Unexpected vendor revision');
const files = tree.tree.filter((entry) => entry.type === 'blob' && (
  entry.path === 'LICENSE.txt' || /^PresentData\/(?:[^/]+\.(?:cpp|hpp|h)|ETW\/[^/]+\.h)$/.test(entry.path)
));
for (const entry of files) {
  if (entry.path.includes('..')) throw new Error('Invalid vendor path');
  const destination = `vendor/PresentMon/${entry.path}`;
  let data;
  try { data = await readFile(destination); } catch { /* first build */ }
  const valid = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === entry.sha;
  if (data && valid(data)) continue;
  const remote = await fetch(`https://raw.githubusercontent.com/${repository}/${revision}/${entry.path}`);
  if (!remote.ok) throw new Error(`Vendor download: ${entry.path}: ${remote.status}`);
  data = Buffer.from(await remote.arrayBuffer());
  if (!valid(data)) throw new Error(`Vendor integrity check failed: ${entry.path}`);
  await mkdir(destination.slice(0, destination.lastIndexOf('/')), { recursive: true });
  await writeFile(destination, data);
}
console.log(`PresentMon ${revision}: ${files.length} source/license files verified`);
