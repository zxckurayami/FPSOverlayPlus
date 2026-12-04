import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source = await readFile(new URL('../frontend/config.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { normalize, defaults } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
test('untrusted saved configuration cannot inject CSS or paths', () => {
  const settings = normalize({ color: 'red;position:fixed', backgroundColor: 'url(https://example.com)', fontFamily: 'BadFont', processName: '../game.exe', corner: 'center', unknown: true });
  assert.equal(settings.color, defaults.color);
  assert.equal(settings.backgroundColor, defaults.backgroundColor);
  assert.equal(settings.fontFamily, defaults.fontFamily);
  assert.equal('processName' in settings, false);
  assert.equal(settings.corner, defaults.corner);
  assert.equal('unknown' in settings, false);
});
test('invalid persisted types and unbounded values are contained', () => {
  const settings = normalize({ enabled: 'false', fontSize: 1e12, opacity: -100, offsetY: NaN, letterSpacing: Infinity });
  assert.equal(settings.enabled, defaults.enabled);
  assert.equal(settings.fontSize, 64);
  assert.equal(settings.opacity, 0.15);
  assert.equal(settings.offsetY, defaults.offsetY);
  assert.equal(settings.letterSpacing, defaults.letterSpacing);
});

test('new installations start enabled while saved boolean choices remain unchanged', () => {
  assert.equal(defaults.enabled,true);
  assert.equal(normalize({}).enabled,true);
  assert.equal(normalize({enabled:false}).enabled,false);
  assert.equal(normalize({enabled:true}).enabled,true);
});

test('refresh defaults and migrated settings use milliseconds without losing appearance', () => {
  assert.equal(defaults.updateMs, 100);
  for (const updateMs of [100, 250, 500]) assert.equal(normalize({ updateMs }).updateMs, updateMs);
  for (const updateMs of [1000, 2000, 1, NaN, '100']) {
    const settings = normalize({ updateMs, color: '#ff0000', corner: 'top-right', enabled: true });
    assert.equal(settings.updateMs, 100);
    assert.equal(settings.color, '#ff0000');
    assert.equal(settings.corner, 'top-right');
    assert.equal(settings.enabled, true);
  }
});
