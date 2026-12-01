import { readFile, writeFile } from 'node:fs/promises';
const css = await readFile(new URL('../frontend/settings/settings.css', import.meta.url), 'utf8');
await writeFile(new URL('../frontend/settings/style.generated.ts', import.meta.url),
  `// Generated from settings.css by tools/prepare-styles.mjs.\nexport default ${JSON.stringify(css)};\n`);
