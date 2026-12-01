import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

// Research only. No Steam settings or resources are written by this script.
const targets = [
  {
    file: 'steamui/sp.js',
    format: 'javascript',
    markers: ['overlay_fps_counter_corner', 'overlay_fps_counter_bgopacity'],
  },
  {
    file: 'resource/layout/ingamefpsbanner.layout',
    format: 'native-resource',
    markers: ['CIngameFPSPresentationFPS', 'CIngameFPSGameFPS'],
  },
  {
    file: 'resource/layout/ingamegamefps.layout',
    format: 'native-resource',
    markers: ['CPerfLabel', 'GameFPSValue'],
  },
  {
    file: 'resource/layout/ingamepresentationfps.layout',
    format: 'native-resource',
    markers: ['CPerfLabel', 'PresentationFPSNumber'],
  },
  {
    file: 'resource/styles/gameoverlay.styles',
    format: 'native-resource',
    markers: ['PerfTextLargeClassic', 'PerfHighContrastClassic'],
  },
  {
    file: 'bin/gameoverlayui.dll',
    format: 'binary',
    markers: [
      'ingamefpsbanner',
      'CIngameFPS',
      'CPerfLabel',
      'PerfTextLargeClassic',
    ],
  },
  {
    file: 'millennium/lib/millennium.dll',
    format: 'binary',
    markers: [],
  },
];

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function usage() {
  return 'Usage: node tools/inspect-steam.mjs --steam-path "C:\\Program Files (x86)\\Steam"';
}

async function inspect(root, target) {
  try {
    const absolute = await realpath(path.resolve(root, target.file));
    if (!isInside(root, absolute)) {
      return { file: target.file, status: 'skipped', reason: 'Resolved path leaves Steam directory' };
    }
    const info = await stat(absolute);
    if (!info.isFile()) return { file: target.file, status: 'skipped', reason: 'Not a regular file' };
    const data = await readFile(absolute);
    const result = {
      file: target.file,
      status: 'read',
      format: target.format,
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      // Offsets refer to bytes in the file, starting at zero.
      markers: target.markers.map((name) => ({
        name,
        asciiByteOffset: data.indexOf(Buffer.from(name, 'ascii')),
      })),
    };
    if (target.format !== 'binary') {
      const source = data.toString('utf8');
      if (target.format === 'javascript') {
        result.settingIdentifiers = [...new Set(source.match(/\boverlay_fps_counter_[a-z_]+\b/g) ?? [])].sort();
      } else {
        result.controlNames = [...new Set(
          [...source.matchAll(/\bcontrolname\s*=\s*"?([A-Za-z][A-Za-z0-9_]*)/g)].map((m) => m[1]),
        )].sort();
      }
    }
    return result;
  } catch (error) {
    return { file: target.file, status: 'unavailable', reason: error.code ?? 'READ_ERROR' };
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log(usage());
    return;
  }
  if (args.length !== 2 || args[0] !== '--steam-path' || !args[1]) {
    throw new Error(usage());
  }
  const root = await realpath(path.resolve(args[1]));
  if (!(await stat(root)).isDirectory()) throw new Error('Steam path must be a directory');
  const files = await Promise.all(targets.map((target) => inspect(root, target)));
  console.log(JSON.stringify({
    schemaVersion: 1,
    capturedAtUtc: new Date().toISOString(),
    platform: process.platform,
    nodeVersion: process.version,
    scope: 'Static inspection of allowlisted files; no live DOM or in-game verification',
    limitations: [
      'Resource names and binary strings do not prove runtime loading or override behavior.',
      'Setting identifiers do not establish a public or supported plugin API.',
      'No live FPS element, CSS styling, persistence, or game compatibility is tested.',
    ],
    files,
  }, null, 2));
  if (!files.some((file) => file.status === 'read' && file.file === 'steamui/sp.js')) {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
