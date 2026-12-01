import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const uri = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const transpile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const configUrl = uri(transpile(await readFile(new URL('../frontend/config.ts', import.meta.url), 'utf8')));
const i18nUrl = uri(transpile(await readFile(new URL('../frontend/i18n.ts', import.meta.url), 'utf8')));
const hudUrl = uri(`export class SteamHud { matches(info){return globalThis.hudOpened?.unPID===info.unPID && globalThis.hudOpened?.nBrowserID===info.nBrowserID} async open(info){globalThis.hudOpened=info} apply(){globalThis.hudApplies++} render(value,settings,ping){globalThis.hudValue=value;globalThis.hudPing=ping} close(){globalThis.hudClosed=true;globalThis.hudOpened=undefined} }`);
const gamesUrl = uri(`export class SteamGames { list(){globalThis.gameLists++;return globalThis.runningGames} mainAppId(){return 730} async installFolder(){globalThis.installFolderReads++;return 'C:\\\\Steam\\\\game'} cancel(){} }`);
const pingUrl = uri(`export class SteamPing {
  appId=0;
  start(appId){ if(this.appId===appId)return;this.stop();this.appId=appId;globalThis.pingCalls.start++; }
  read(){globalThis.pingCalls.read++;return globalThis.pingSample;}
  stop(){if(this.appId){this.appId=0;globalThis.pingCalls.stop++;}}
}`);
const payloadUrl = uri(transpile(await readFile(new URL('../frontend/runtime/payload.ts', import.meta.url), 'utf8')));
const controllerCode = transpile(await readFile(new URL('../frontend/runtime/controller.ts', import.meta.url), 'utf8'))
  .replace("'../config'", JSON.stringify(configUrl)).replace("'./hud'", JSON.stringify(hudUrl)).replace("'./games'", JSON.stringify(gamesUrl)).replace("'./payload'", JSON.stringify(payloadUrl))
  .replace("'./ping'", JSON.stringify(pingUrl)).replace("'../i18n'", JSON.stringify(i18nUrl));
const { CounterController } = await import(uri(controllerCode));
const pause = () => new Promise((resolve) => setTimeout(resolve, 35));
async function waitFor(predicate, message = 'Expected observable controller state') {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, message);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const game = { appId: 730, name: 'Counter-Strike 2' };
const info = { unPID: 456, nBrowserID: 42, appID: 730, gameID: '730', nScreenWidth: 1920, nScreenHeight: 1080, eBrowserType: 0 };
function environment({ settings = {}, games = [], browsers = [], start = async () => ({ ok: true }), read = async () => ({ status: 3, fps: 144 }), pingSample = { status: 'waiting' } } = {}) {
  const calls = { discovery: 0, start: 0, read: 0, stop: 0, resolve: 0, unregister: 0, starts: [], ping: { start: 0, read: 0, stop: 0 } };
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.runningGames = games; globalThis.gameLists = 0; globalThis.hudOpened = undefined;
  globalThis.installFolderReads = 0; globalThis.hudApplies = 0; globalThis.hudPing = undefined;
  globalThis.pingCalls = calls.ping; globalThis.pingSample = pingSample;
  const registration = () => ({ unregister() { calls.unregister++; } });
  globalThis.SteamClient = { Overlay: {
    RegisterForOverlayActivated: registration,
    GetOverlayBrowserInfo: async () => { calls.discovery++; return browsers; },
  }, GameSessions: { RegisterForAppLifetimeNotifications: registration } };
  const bridge = {
    get_settings: async () => settings, save_settings: async () => true,
    resolve_counter: async () => { calls.resolve++; return { ok: true, pid: 123 }; },
    start_counter: async (...args) => { calls.start++; calls.starts.push(args); return start(); },
    read_counter: async () => { calls.read++; return read(); },
    stop_counter: async () => { calls.stop++; return true; },
  };
  return { controller: new CounterController(bridge), calls };
}
test('disabled plugin never polls games or starts collection', async () => {
  const { controller, calls } = environment();
  await controller.initialize(); const initialReads = globalThis.gameLists; await pause();
  assert.equal(globalThis.gameLists, initialReads); assert.equal(calls.discovery, 0); assert.equal(calls.start, 0);
  controller.dispose(); assert.equal(calls.unregister, 2);
});
test('waiting for a game does not start ETW', async () => {
  const { controller, calls } = environment({ settings: { enabled: true } });
  await controller.initialize(); await pause();
  assert.equal(controller.getSnapshot().phase, 'waiting');
  assert.equal(calls.start, 0); assert.equal(calls.resolve, 0);
  assert.doesNotMatch(controller.getSnapshot().message, /Shift/);
  controller.dispose();
});
test('game and overlay PIDs can differ; AppID binds the correct surface without activation', async () => {
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [info] });
  await controller.initialize(); await pause();
  assert.equal(calls.start, 1); assert.equal(calls.starts[0][1], 730); assert.equal(calls.starts[0][2], 123);
  assert.equal(globalThis.hudOpened.unPID, 456); assert.equal(controller.getSnapshot().game.name, 'Counter-Strike 2');
  controller.dispose();
});
test('another game overlay is not used for the current Steam AppID', async () => {
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [{ ...info, appID: 570 }] });
  await controller.initialize(); await pause();
  assert.equal(controller.getSnapshot().phase, 'waiting'); assert.equal(calls.start, 1); assert.equal(globalThis.hudOpened, undefined);
  controller.dispose();
});
test('permission error is reported even before any overlay browser exists', async () => {
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], start: async () => ({ ok: false, error: 5 }) });
  await controller.initialize(); await pause();
  assert.equal(controller.getSnapshot().phase, 'error'); assert.match(controller.getSnapshot().message, /Performance Log Users/);
  assert.equal(controller.getSnapshot().game.appId, 730);
  await pause(); assert.equal(calls.start, 1); assert.equal(calls.discovery, 0);
  controller.dispose();
});
test('disabling during asynchronous startup never publishes FPS', async () => {
  let resolveStart; const pending = new Promise((resolve) => { resolveStart = resolve; });
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [info], start: () => pending });
  try {
    await controller.initialize();
    await waitFor(() => calls.start === 1, 'The asynchronous collector startup must be pending before disabling');
    const stopCount = calls.stop;
    controller.update({ enabled: false }); resolveStart({ ok: true });
    await waitFor(() => calls.stop > stopCount && controller.getSnapshot().phase === 'disabled', 'Disabled startup must finish queued cleanup');
    assert.equal(calls.read, 0); assert.equal(controller.getSnapshot().phase, 'disabled'); assert.ok(calls.stop >= 2);
  } finally { resolveStart({ ok: true }); controller.dispose(); }
});
test('stale samples hide the number', async () => {
  globalThis.hudValue = 'unset';
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [info] });
  await controller.initialize(); await pause();
  assert.equal(calls.read, 1); assert.equal(globalThis.hudValue, null); assert.equal(controller.getSnapshot().phase, 'collecting');
  controller.dispose();
});
test('retry stop waits for unfinished start and cannot revive a disabled counter', async () => {
  let resolveStart; const pending = new Promise((resolve) => { resolveStart = resolve; });
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [info], start: () => pending });
  try {
    await controller.initialize();
    await waitFor(() => calls.start === 1, 'Retry must overlap an unfinished collector startup');
    const stopCount = calls.stop;
    controller.retry(); await pause(); assert.equal(calls.stop, stopCount);
    controller.update({ enabled: false }); resolveStart({ ok: true });
    await waitFor(() => calls.stop > stopCount && controller.getSnapshot().phase === 'disabled');
    assert.equal(calls.start, 1); assert.equal(calls.read, 0); assert.equal(controller.getSnapshot().phase, 'disabled');
  } finally { resolveStart({ ok: true }); controller.dispose(); }
});

test('ping-only overlay reads Steam telemetry without resolving or starting an ETW collector', async () => {
  const { controller, calls } = environment({
    settings: { enabled: true, showFps: false, pingEnabled: true },
    games: [game], browsers: [info], pingSample: { status: 'live', value: 42 },
  });
  try {
    await controller.initialize(); await pause();
    assert.equal(calls.resolve, 0);
    assert.equal(calls.start, 0);
    assert.equal(calls.read, 0);
    assert.equal(globalThis.installFolderReads, 0);
    assert.equal(calls.ping.start, 1);
    assert.ok(calls.ping.read > 0);
    assert.deepEqual(controller.getSnapshot().ping, { status: 'live', value: 42 });
    assert.equal(controller.getSnapshot().phase, 'live');
    assert.equal(controller.getSnapshot().game.pid, 0);
    assert.equal(globalThis.hudValue, null);
    assert.equal(globalThis.hudPing, 42);
    assert.equal(globalThis.hudOpened.appID, 730);
  } finally { controller.dispose(); }
});

test('ping keeps observing freshness while Steam has no overlay browser', async () => {
  const { controller, calls } = environment({
    settings: { enabled: true, showFps: false, pingEnabled: true },
    games: [game], browsers: [], pingSample: { status: 'live', value: 45 },
  });
  try {
    await controller.initialize();
    await waitFor(() => calls.discovery > 0 && controller.getSnapshot().ping?.status === 'live');
    assert.deepEqual(controller.getSnapshot().ping, { status: 'live', value: 45 });
    assert.equal(controller.getSnapshot().phase, 'waiting');
    assert.equal(globalThis.hudOpened, undefined);
    const reads = calls.ping.read;
    globalThis.pingSample = { status: 'stale' };
    await waitFor(() => calls.ping.read > reads && controller.getSnapshot().ping?.status === 'stale', 'Waiting for an overlay must still observe stale network data');
    assert.deepEqual(controller.getSnapshot().ping, { status: 'stale' });
    assert.equal(calls.ping.start, 1, 'The existing source remains subscribed while its data expires');
    assert.equal(calls.resolve, 0); assert.equal(calls.start, 0); assert.equal(calls.read, 0);
  } finally { controller.dispose(); }
});

test('manual retry with both metrics off remains disabled without starting sources', async () => {
  const { controller, calls } = environment({
    settings: { enabled: true, showFps: false, pingEnabled: false },
    games: [game], browsers: [info],
  });
  try {
    await controller.initialize();
    assert.equal(controller.getSnapshot().phase, 'disabled');
    controller.retry(); await pause();
    assert.equal(controller.getSnapshot().phase, 'disabled');
    assert.deepEqual(controller.getSnapshot().ping, { status: 'disabled' });
    assert.equal(calls.resolve, 0); assert.equal(calls.start, 0); assert.equal(calls.read, 0);
    assert.equal(calls.discovery, 0); assert.equal(calls.ping.start, 0);
    assert.equal(globalThis.hudOpened, undefined);
  } finally { controller.dispose(); }
});

test('disabling or hiding the overlay releases ping and stops reading it', async () => {
  for (const patch of [{ enabled: false }, { hidden: true }]) {
    const { controller, calls } = environment({
      settings: { enabled: true, showFps: false, pingEnabled: true },
      games: [game], browsers: [info], pingSample: { status: 'live', value: 25 },
    });
    try {
      await controller.initialize(); await pause();
      assert.equal(calls.ping.start, 1);
      const reads = calls.ping.read;
      controller.update(patch); await pause();
      assert.equal(calls.ping.stop, 1);
      assert.equal(calls.ping.read, reads);
      assert.equal(controller.getSnapshot().phase, 'disabled');
      assert.deepEqual(controller.getSnapshot().ping, { status: 'disabled' });
      assert.equal(globalThis.hudOpened, undefined);
      assert.equal(calls.start, 0);
    } finally { controller.dispose(); }
    assert.equal(calls.ping.stop, 1, 'disposing after disable must not release ping twice');
  }
});

test('appearance and language changes preserve active FPS and ping sources', async () => {
  const { controller, calls } = environment({
    settings: { enabled: true, pingEnabled: true },
    games: [game], browsers: [info], read: async () => ({ status: 2, fps: 120 }),
    pingSample: { status: 'live', value: 30 },
  });
  try {
    await controller.initialize(); await pause();
    assert.equal(calls.start, 1);
    assert.equal(calls.ping.start, 1);
    const stops = calls.stop;
    controller.update({ color: '#ef5634', pingColor: '#68b5ff', pingLayout: 'above' });
    controller.update({ language: 'ru' });
    controller.update({ fontFamily: 'JetBrains Mono', pingFontFamily: 'Roboto Mono' });
    await pause();
    assert.equal(calls.start, 1);
    assert.equal(calls.stop, stops);
    assert.equal(calls.resolve, 1);
    assert.equal(calls.ping.start, 1);
    assert.equal(calls.ping.stop, 0);
    assert.ok(globalThis.hudApplies >= 3);
    assert.equal(controller.getSnapshot().settings.language, 'ru');
    assert.match(controller.getSnapshot().message, /[А-Яа-яЁё]/, 'active status also switches language immediately');
    assert.deepEqual(controller.getSnapshot().ping, { status: 'live', value: 30 });
  } finally { controller.dispose(); }
});

test('100 ms display cadence includes bridge time, avoids repeated discovery and stops when hidden', async () => {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  const performanceBefore = globalThis.performance;
  const settle = async () => { for (let i = 0; i < 40; ++i) await Promise.resolve(); };
  const nextTimer = () => [...timers.values()].sort((a, b) => a.at - b.at)[0];
  const runNext = async () => {
    await settle();
    const next = nextTimer();
    assert.ok(next, 'Expected a scheduled update');
    timers.delete(next.id); now = next.at; next.callback();
    await settle();
  };
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], browsers: [info], read: async () => {
    now += 30; // A bridge round trip is part of the interval, not added to it.
    return { status: 2, fps: 120 };
  } });
  let notifications = 0;
  controller.subscribe(() => { notifications++; });
  globalThis.performance = { now: () => now };
  globalThis.window = {
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { id, callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  try {
    await controller.initialize();
    await runNext();
    assert.equal(calls.read, 1);
    assert.equal(nextTimer().at, 100);
    const initialNotifications = notifications;
    for (let i = 0; i < 9; ++i) await runNext();
    assert.equal(calls.read, 10);
    assert.equal(nextTimer().at, 1000);
    assert.equal(calls.resolve, 1);
    assert.equal(calls.discovery, 1);
    assert.equal(notifications, initialNotifications, 'Unchanged live status should not rerender settings on every sample');

    const changedAt = now;
    controller.update({ updateMs: 250 });
    await runNext();
    assert.equal(nextTimer().at, changedAt + 250);
    controller.update({ hidden: true });
    await settle();
    const readsBefore = calls.read;
    while (timers.size) await runNext(); // A pending settings save is allowed.
    assert.equal(calls.read, readsBefore);
    assert.equal(calls.start, 1);
    assert.equal(controller.getSnapshot().phase, 'disabled');
  } finally {
    controller.dispose(); await settle(); globalThis.performance = performanceBefore;
    globalThis.window = { setTimeout, clearTimeout };
  }
});
