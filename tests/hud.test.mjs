import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const uri = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const source = (file) => readFile(new URL(file, import.meta.url), 'utf8');
const configUri = uri(compile(await source('../frontend/config.ts')));
const i18nUri = uri(compile(await source('../frontend/i18n.ts')));
const fontUri = uri('export const loadFont = async () => true; export const fontReady = () => true;');
const { defaults } = await import(configUri);
const hudSource = compile(await source('../frontend/runtime/hud.ts'))
  .replaceAll("'../config'", JSON.stringify(configUri))
  .replaceAll("'../i18n'", JSON.stringify(i18nUri))
  .replaceAll("'./fonts'", JSON.stringify(fontUri));
const { SteamHud } = await import(uri(hudSource));

function createPopup(calls) {
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.style = {}; this.dataset = {}; this.children = []; this.attributes = {}; this.textContent = ''; }
    setAttribute(name, value) { this.attributes[name] = value; }
    replaceChildren(...children) { this.children = children; }
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.children.push(child); return child; }
    getBoundingClientRect() { return { width: this.tagName === 'DIV' ? 240 : 120, height: 32, left: 0, top: 0, right: 240, bottom: 32 }; }
  }
  const document = { title: '', documentElement: new Element('html'), body: new Element('body'), createElement: (tag) => new Element(tag) };
  const listeners = new Map();
  const popup = { closed: false, close() { this.closed = true; }, document, SteamClient: {
    Overlay: { SetWindowPinned(value) { calls.push(['pin', value]); }, SetWindowAlpha(value) { calls.push(['alpha', value]); } },
    Window: {
      SetMinSize() {},
      SetKeyFocus(value) { calls.push(['focus', value]); assert.equal(value, false); },
      ResizeTo(...args) { assert.equal(args.length, 3); assert.ok(args.every((value) => typeof value === 'boolean' || Number.isFinite(value))); calls.push(['resize', ...args]); },
      MoveTo(...args) { assert.equal(args.length, 3); calls.push(['move', ...args]); },
    },
  } };
  popup.listeners = listeners;
  popup.addEventListener = (type, listener) => { let current = listeners.get(type); if (!current) listeners.set(type, current = new Set()); current.add(listener); };
  popup.removeEventListener = (type, listener) => listeners.get(type)?.delete(listener);
  document.defaultView = popup;
  return popup;
}

const overlay = { appID: 730, unPID: 456, nBrowserID: 42, eBrowserType: 0, nScreenWidth: 1440, nScreenHeight: 1080 };
function metric(popup, name) { return popup.document.body.children[0].children.find((item) => item.dataset.metric === name || item.attributes['data-metric'] === name); }

test('HUD uses the overlay PID, required native call arguments, stays unfocused, and unpins on close', async () => {
  const calls = [];
  const popup = createPopup(calls);
  let url;
  globalThis.window = { setTimeout, clearTimeout, open(value) { url = value; return popup; } };
  const hud = new SteamHud();
  await hud.open(overlay, { ...defaults, corner: 'bottom-right' });
  assert.equal(popup.listeners.get('resize').size, 1, 'One layout listener remains after the initial reveal');
  assert.equal(new URL(url).searchParams.get('pid'), '456');
  assert.equal(new URL(url).searchParams.get('pinned'), 'true');
  assert.equal(new URL(url).searchParams.get('createflags'), '16');
  const [, width, height] = calls.find((call) => call[0] === 'resize');
  assert.ok(calls.findIndex((call) => call[0] === 'resize') < calls.findIndex((call) => call[0] === 'pin'));
  assert.deepEqual(calls.filter((call) => call[0] === 'alpha'), [['alpha', 0], ['alpha', 1]]);
  assert.deepEqual(calls.find((call) => call[0] === 'move'), ['move', 1440 - defaults.offsetX - width, 1080 - defaults.offsetY - height, false]);
  hud.render(150, defaults);
  assert.equal(metric(popup, 'fps').textContent, '150 FPS');
  hud.apply(overlay, defaults);
  assert.equal(metric(popup, 'fps').textContent, '150 FPS', 'Appearance changes preserve the last real sample');
  hud.close();
  assert.equal(popup.listeners.get('resize').size, 0, 'Closing removes persistent layout listeners');
  assert.equal(popup.closed, true);
  assert.deepEqual(calls.at(-1), ['pin', false]);
});

test('FPS and game ping render independently in both languages and never resize for samples', async () => {
  for (const language of ['en', 'ru']) for (const pingLayout of ['below', 'above', 'inline']) {
    const calls = [], popup = createPopup(calls);
    globalThis.window = { setTimeout, clearTimeout, open: () => popup };
    const hud = new SteamHud();
    const settings = { ...defaults, language, pingEnabled: true, pingShowLabel: true, pingLayout };
    await hud.open(overlay, settings);
    const before = calls.filter((call) => call[0] === 'resize').length;
    hud.render(149.6, settings, 34.8);
    assert.equal(metric(popup, 'fps').textContent, '150 FPS');
    assert.equal(metric(popup, 'ping').textContent, language === 'ru' ? 'Пинг 35 мс' : 'Ping 35 ms');
    hud.render(null, settings, 40);
    assert.equal(metric(popup, 'fps').textContent, '— FPS');
    assert.equal(metric(popup, 'ping').textContent, language === 'ru' ? 'Пинг 40 мс' : 'Ping 40 ms');
    hud.render(144, settings, null);
    assert.equal(metric(popup, 'fps').textContent, '144 FPS');
    assert.equal(metric(popup, 'ping').textContent, language === 'ru' ? 'Пинг — мс' : 'Ping — ms', 'Unavailable ping uses a dash, never a made-up numeric value');
    assert.equal(calls.filter((call) => call[0] === 'resize').length, before);
    hud.close();
  }
});

test('HUD waits for the complete native window bridge and shows an explicit waiting FPS value', async () => {
  const calls = [], popup = createPopup(calls), nativeWindow = popup.SteamClient.Window;
  delete popup.SteamClient.Window;
  globalThis.window = { setTimeout(callback, delay) {
    if (delay === 50) popup.SteamClient.Window = nativeWindow;
    return setTimeout(callback, 0);
  }, clearTimeout, open: () => popup };
  const hud = new SteamHud();
  await hud.open(overlay, defaults);
  assert.equal(metric(popup, 'fps').textContent, '— FPS');
  assert.ok(calls.some((call) => call[0] === 'resize'));
  hud.close();
});

test('closing during compositor preparation cancels a stale reveal', async () => {
  const calls = [], popup = createPopup(calls);
  popup.requestAnimationFrame = () => 1;
  popup.cancelAnimationFrame = () => {};
  globalThis.window = { setTimeout, clearTimeout, open: () => popup };
  const hud = new SteamHud();
  const opening = hud.open(overlay, defaults);
  hud.close();
  await assert.rejects(opening, /closed/i);
  assert.deepEqual(calls.filter((call) => call[0] === 'alpha'), [['alpha', 0]], 'A closed surface must never reveal again');
});

test('invalid screen geometry never reaches Steam native window methods', async () => {
  const calls = [];
  globalThis.window = { setTimeout, clearTimeout, open() { calls.push('open'); } };
  for (const bad of [0, -1, NaN, Infinity]) {
    const hud = new SteamHud();
    await assert.rejects(hud.open({ ...overlay, nScreenWidth: bad }, defaults));
  }
  assert.deepEqual(calls, []);
});

test('Ping-only display and label/unit switches preserve user choices', async () => {
  const calls = [], popup = createPopup(calls);
  globalThis.window = { setTimeout, clearTimeout, open: () => popup };
  const hud = new SteamHud();
  const settings = { ...defaults, showFps: false, pingEnabled: true, pingShowLabel: false, pingShowUnit: false, showUnit: false };
  await hud.open(overlay, settings);
  hud.render(144, settings, 37.4);
  assert.equal(metric(popup, 'fps').style.display, 'none');
  assert.equal(metric(popup, 'ping').textContent, '37');
  hud.apply(overlay, settings);
  assert.equal(metric(popup, 'fps').style.display, 'none');
  assert.equal(metric(popup, 'ping').textContent, '37');
  hud.apply(overlay, { ...settings, pingEnabled: false });
  hud.render(144, { ...settings, pingEnabled: false }, 37);
  assert.equal(metric(popup, 'ping').style.display, 'none');
  hud.close();
});
