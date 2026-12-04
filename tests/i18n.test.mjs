import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

async function sourceModule(relative) {
  const source = await readFile(new URL(relative, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}
const [{ languages, translations, translate }, { defaults, normalize, presets }, { fontChoices }] = await Promise.all([
  sourceModule('../frontend/i18n.ts'), sourceModule('../frontend/config.ts'), sourceModule('../frontend/fonts.ts'),
]);
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test('English and Russian dictionaries contain the same nonempty keys and substitution fields', () => {
  assert.deepEqual(languages, ['en', 'ru']);
  const englishKeys = Object.keys(translations.en).sort();
  assert.ok(englishKeys.length > 100, 'The complete interface and runtime messages are translated');
  for (const language of languages) {
    assert.deepEqual(Object.keys(translations[language]).sort(), englishKeys);
    for (const key of englishKeys) {
      assert.ok(translations[language][key].trim(), `${language} ${key} must have copy`);
      assert.deepEqual(placeholders(translations[language][key]), placeholders(translations.en[key]), `${language} ${key} must keep its substitution fields`);
    }
  }
});

test('translated runtime messages keep exact technical values and localized measurement units', () => {
  assert.equal(translate('en', 'common.version', { version: '0.1.0' }), 'Version 0.1.0');
  assert.equal(translate('ru', 'common.version', { version: '0.1.0' }), 'Версия 0.1.0');
  assert.equal(translate('en', 'common.ms'), 'ms');
  assert.equal(translate('ru', 'common.ms'), 'мс');
  for (const language of languages) {
    const detail = 'DXGI $& {other}';
    assert.ok(translate(language, 'common.version', { version: detail }).endsWith(detail), 'Replacement text remains literal');
    assert.ok(translate(language, 'common.version', { version: 0 }).endsWith('0'), 'Zero is a valid substitution value');
    assert.doesNotMatch(translate(language, 'status.startFailed', { code: 0 }), /Windows 0/, 'Primary status keeps the code in the technical details');
    assert.doesNotMatch(translate(language, 'status.unexpected', { detail }), /DXGI/, 'Primary status does not append raw transport errors');
    for (const key of ['access.details','access.code','access.stage.process','access.stage.etw','access.stage.unknown',
      'status.permissionSetupRequired','status.permissionRestartRequired','status.permissionSetupRunning',
      'status.permissionSetupCancelled','status.permissionSetupFailed','status.permissionCheckFailed','status.processDenied']) {
      assert.ok(translate(language,key).trim(), `${language} ${key} is localized`);
    }
    for (const key of Object.keys(translations[language])) {
      const params = Object.fromEntries(placeholders(translations[language][key]).map((name) => [name, name === 'code' ? 5 : 'value']));
      assert.deepEqual(placeholders(translate(language, key, params)), [], `${language} ${key} leaves no unresolved field`);
    }
  }
});

test('existing configurations migrate to English without changing their counter preferences', () => {
  assert.equal(defaults.language, 'en');
  const legacy = { enabled: true, color: '#ff0000', fontFamily: 'Segoe UI', fontSize: 32, corner: 'top-right', offsetX: 44, offsetY: 12, updateMs: 250 };
  const migrated = normalize(legacy);
  assert.equal(migrated.language, 'en');
  for (const [key, value] of Object.entries(legacy)) assert.equal(migrated[key], value, `Migration preserves ${key}`);
  for (const language of ['en', 'ru']) assert.equal(normalize({ ...legacy, language }).language, language);
  for (const language of ['RU', 'English', '../ru', 1, null]) assert.equal(normalize({ language }).language, 'en');
});

test('ping configuration accepts the local font catalogue and contains invalid persisted values', () => {
  assert.equal(fontChoices.length, 8);
  for (const { value } of fontChoices) {
    const settings = normalize({ fontFamily: value, pingFontFamily: value });
    assert.equal(settings.fontFamily, value);
    assert.equal(settings.pingFontFamily, value);
  }
  for (const pingLayout of ['above', 'below', 'inline']) assert.equal(normalize({ pingLayout }).pingLayout, pingLayout);
  const unsafe = normalize({
    language: 'url(https://example.com)', pingEnabled: 'true', pingShowUnit: 1, pingShowLabel: 'false',
    pingLayout: 'fixed', pingColor: 'red;position:fixed', pingFontFamily: 'url(https://example.com/font.woff2)',
    pingFontSize: Infinity, pingFontWeight: -1000, pingOpacity: NaN, pingGap: 1e9, unknownPingSetting: true,
  });
  for (const key of ['language', 'pingEnabled', 'pingShowUnit', 'pingShowLabel', 'pingLayout', 'pingColor', 'pingFontFamily', 'pingFontSize', 'pingOpacity']) {
    assert.equal(unsafe[key], defaults[key], `Invalid ${key} falls back safely`);
  }
  assert.equal(unsafe.pingFontWeight, 400);
  assert.equal(unsafe.pingGap, 32);
  assert.equal('unknownPingSetting' in unsafe, false);
  const bounded = normalize({ pingEnabled: true, pingShowUnit: false, pingShowLabel: true, pingColor: '#AB09ff', pingFontSize: 500, pingFontWeight: 900, pingOpacity: -1, pingGap: -10 });
  assert.equal(bounded.pingEnabled, true);
  assert.equal(bounded.pingShowUnit, false);
  assert.equal(bounded.pingShowLabel, true);
  assert.equal(bounded.pingColor, '#AB09ff');
  assert.equal(bounded.pingFontSize, 64);
  assert.equal(bounded.pingFontWeight, 800);
  assert.equal(bounded.pingOpacity, 0.15);
  assert.equal(bounded.pingGap, 0);
});

test('appearance presets never overwrite language, ping, game position, or operating state', () => {
  const current = normalize({
    language: 'ru', enabled: true, hidden: true, showFps: false, updateMs: 250,
    corner: 'bottom-right', offsetX: 172, offsetY: 84,
    pingEnabled: true, pingLayout: 'inline', pingColor: '#18ccff', pingFontSize: 30,
    pingFontFamily: 'Tektur', pingFontWeight: 700, pingOpacity: 0.6, pingShowUnit: false, pingShowLabel: true, pingGap: 12,
  });
  const preserved = ['language', 'enabled', 'hidden', 'showFps', 'updateMs', 'corner', 'offsetX', 'offsetY', ...Object.keys(current).filter((key) => key.startsWith('ping'))];
  for (const preset of presets) {
    for (const key of preserved) assert.equal(key in preset.settings, false, `${preset.name} must not own ${key}`);
    const result = normalize({ ...current, ...preset.settings });
    for (const key of preserved) assert.equal(result[key], current[key], `${preset.name} preserves ${key}`);
  }
});
