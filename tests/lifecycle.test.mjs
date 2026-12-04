import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const uri = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const transpile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const configUrl = uri(transpile(await readFile(new URL('../frontend/config.ts', import.meta.url), 'utf8')));
const i18nUrl = uri(transpile(await readFile(new URL('../frontend/i18n.ts', import.meta.url), 'utf8')));
const hudUrl = uri(`export class SteamHud { matches(info){return globalThis.hudOpened?.unPID===info.unPID && globalThis.hudOpened?.nBrowserID===info.nBrowserID} async open(info){globalThis.hudOpenCalls++;await globalThis.openHud(info);globalThis.hudOpened=info} apply(){globalThis.hudApplies++} render(value,settings,ping){globalThis.hudValue=value;globalThis.hudPing=ping} close(){globalThis.hudClosed=true;globalThis.hudOpened=undefined} }`);
const gamesUrl = uri(`export class SteamGames { list(){globalThis.gameLists++;return globalThis.readGames()} mainAppId(){return 730} async installFolder(){globalThis.installFolderReads++;return globalThis.installFolder();} cancel(){} }`);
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
function environment({ settings = {}, games = [], browsers = [], resolve = async () => ({ok:true,pid:123}), installFolder = async () => 'C:\\Steam\\game', start = async () => ({ ok: true }), read = async () => ({ status: 3, fps: 144 }), stop = async () => true, pingSample = { status: 'waiting' },
  discover=async () => browsers,openHud=async () => {},missingNotifications=[],registrationErrors=[],
  access=async () => ({state:'ready',tokenHasGroup:true,isGroupMember:true,elevated:false,userSid:'S-1-5-21-1-2-3-1001',error:0,autoAttempted:false,setupState:'idle'}),
  automaticSetup=async () => ({state:'launched',error:0}),manualSetup=async () => ({state:'launched',error:0}),saveSettings=async () => true,notifyRestart } = {}) {
  const calls = { discovery: 0, start: 0, read: 0, stop: 0, resolve: 0, unregister: 0, starts: [], saved:[],access:0,automaticSetup:0,manualSetup:0,automaticArgs:[],manualArgs:[],ping: { start: 0, read: 0, stop: 0 } };
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.runningGames = games; globalThis.readGames=() => globalThis.runningGames;globalThis.gameLists = 0; globalThis.hudOpened = undefined;
  globalThis.installFolderReads = 0; globalThis.installFolder = installFolder; globalThis.hudApplies = 0; globalThis.hudPing = undefined; globalThis.hudValue = undefined;
  globalThis.hudOpenCalls=0;globalThis.openHud=openHud;
  globalThis.pingCalls = calls.ping; globalThis.pingSample = pingSample;
  const registration = (type) => () => {if(registrationErrors.includes(type)) throw new Error(`${type} notifications are not ready`);return { unregister() { calls.unregister++; } };};
  globalThis.SteamClient = { Overlay: {
    ...(!missingNotifications.includes('overlay')?{RegisterForOverlayActivated:registration('overlay')}:{}),
    GetOverlayBrowserInfo: async () => { calls.discovery++; return discover(); },
  }, GameSessions: {...(!missingNotifications.includes('games')?{RegisterForAppLifetimeNotifications:registration('games')}:{})} };
  const bridge = {
    get_settings: async () => settings, save_settings: async (encoded) => {calls.saved.push(JSON.parse(encoded));return saveSettings(encoded);},
    resolve_counter: async () => { calls.resolve++; return resolve(); },
    start_counter: async (...args) => { calls.start++; calls.starts.push(args); return start(); },
    read_counter: async () => { calls.read++; return read(); },
    stop_counter: async () => { calls.stop++; return stop(); },
    get_access_status:async () => {calls.access++;return access();},
    auto_request_access_setup:async (...args) => {calls.automaticSetup++;calls.automaticArgs.push(args);return automaticSetup();},
    request_access_setup:async (...args) => {calls.manualSetup++;calls.manualArgs.push(args);return manualSetup();},
  };
  return { controller: new CounterController(bridge,notifyRestart), calls };
}

function manualClock() {
  let now = 0, nextId = 0;
  const timers = new Map();
  const previousPerformance = globalThis.performance;
  const previousDateNow = Date.now;
  const settle = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
  Date.now = () => now;
  globalThis.performance = {now:() => now};
  globalThis.window = {
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, {id,callback,at:now+delay}); return id; },
    clearTimeout(id) {timers.delete(id);},
  };
  return {
    now:() => now,
    async next() {
      await settle();
      const next = [...timers.values()].sort((a,b) => a.at-b.at)[0];
      assert.ok(next, 'The active overlay must keep scheduling updates');
      timers.delete(next.id); now = next.at; next.callback(); await settle();
    },
    async until(predicate) {
      await settle();
      for (let i = 0; i < 200 && !predicate(); i++) await this.next();
      assert.ok(predicate(), 'Expected the controller to reach the observable state');
    },
    async restore() {
      await settle(); Date.now = previousDateNow; globalThis.performance = previousPerformance;
      globalThis.window = {setTimeout,clearTimeout};
    },
  };
}
test('disabled plugin never polls games or starts collection', async () => {
  const { controller, calls } = environment({settings:{enabled:false}});
  await controller.initialize(); const initialReads = globalThis.gameLists; await pause();
  assert.equal(globalThis.gameLists, initialReads); assert.equal(calls.discovery, 0); assert.equal(calls.start, 0);
  controller.dispose(); assert.equal(calls.unregister, 2);
});

const missingAccess = (patch={}) => ({state:'setupRequired',tokenHasGroup:false,isGroupMember:false,elevated:false,
  userSid:'S-1-5-21-1-2-3-1001',error:0,autoAttempted:false,setupState:'idle',setupError:0,...patch});

test('first enabled no-game setup is requested once, cancellation remains visible, and retry never repeats UAC', async () => {
  let diagnosis=missingAccess();
  const {controller,calls}=environment({settings:{enabled:true},access:async () => ({...diagnosis}),
    automaticSetup:async () => {diagnosis=missingAccess({autoAttempted:true,setupState:'prompting'});return {state:'launched',error:0};}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => calls.automaticSetup===1);
    assert.equal(calls.start,0);assert.deepEqual(calls.automaticArgs,[[]],'The frontend must not supply a SID or script path');
    diagnosis=missingAccess({autoAttempted:true,setupState:'cancelled',setupError:1223});
    await clock.until(() => controller.getSnapshot().access?.setupState==='cancelled');
    assert.equal(controller.getSnapshot().access.setupError,1223);
    controller.retry();await clock.until(() => clock.now()>=15000);
    assert.equal(calls.automaticSetup,1,'Polling and ordinary retry must preserve the single automatic attempt');
    assert.equal(calls.manualSetup,0);
  } finally {controller.dispose();await clock.restore();}
});

test('a previously attempted automatic setup survives a controller reload without another prompt', async () => {
  const {controller,calls}=environment({settings:{enabled:true},access:async () => missingAccess({autoAttempted:true,setupState:'idle'})});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => calls.access>0);
    await clock.until(() => clock.now()>=10000);
    assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);assert.equal(calls.start,0);
  } finally {controller.dispose();await clock.restore();}
});

test('automatic setup ignores ready, restart-required, unsupported, unknown and already attempted diagnostics', async () => {
  for(const diagnosis of [
    missingAccess({state:'ready',tokenHasGroup:true,isGroupMember:true}),
    missingAccess({state:'restartRequired',isGroupMember:true}),
    missingAccess({state:'unsupported'}),missingAccess({state:'unknown',error:5}),
    missingAccess({autoAttempted:true}),
  ]) {
    const {controller,calls}=environment({settings:{enabled:true},access:async () => ({...diagnosis})});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.until(() => calls.access>0);
      await clock.until(() => clock.now()>=6000);
      assert.equal(calls.automaticSetup,0,diagnosis.state);assert.equal(calls.manualSetup,0);
      assert.equal(calls.start,0);
    } finally {controller.dispose();await clock.restore();}
  }
});

test('disabled, hidden, ping-only and no-metric configurations never inspect or configure ETW access', async () => {
  for(const settings of [{enabled:false},{enabled:true,hidden:true},
    {enabled:true,showFps:false,pingEnabled:true},{enabled:true,showFps:false,pingEnabled:false}]) {
    const {controller,calls}=environment({settings,games:[game],browsers:[info],access:async () => missingAccess(),pingSample:{status:'live',value:25}});
    try {
      await controller.initialize();await pause();
      assert.equal(calls.access,0,JSON.stringify(settings));assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);
      assert.equal(calls.start,0);
      if(settings.pingEnabled)assert.equal(globalThis.hudPing,25);
    } finally {controller.dispose();}
  }
});

test('a running game requests automatic setup only after a confirmed ETW access failure, while ping keeps running', async () => {
  let diagnosis=missingAccess();
  const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    access:async () => ({...diagnosis}),pingSample:{status:'live',value:24},
    start:async () => {assert.equal(calls.automaticSetup,0,'A running game must reach native stage classification first');return {ok:false,error:5,stage:'etw'};},
    automaticSetup:async () => {assert.equal(calls.start,1);diagnosis=missingAccess({autoAttempted:true,setupState:'prompting'});return {state:'launched',error:0};}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => calls.automaticSetup===1&&globalThis.hudPing===24);
    assert.equal(controller.getSnapshot().access?.applicable,true);assert.equal(calls.ping.stop,0);
    await clock.until(() => clock.now()>=6000);
    assert.equal(calls.automaticSetup,1);assert.equal(globalThis.hudPing,24);assert.deepEqual(calls.automaticArgs,[[]]);
  } finally {controller.dispose();await clock.restore();}
});

test('protected-process and unclassified Windows 5 failures do not suggest or launch an ETW group change', async () => {
  for(const [stage,key] of [['process','status.processDenied'],['unknown','status.startFailed'],[undefined,'status.startFailed']]) {
    const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
      access:async () => missingAccess(),start:async () => ({ok:false,error:5,...(stage?{stage}:{})}),pingSample:{status:'live',value:20}});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.until(() => controller.getSnapshot().fps?.status==='error'&&globalThis.hudPing===20);
      assert.equal(controller.getSnapshot().fps.messageKey,key,`${stage}`);
      assert.equal(controller.getSnapshot().fps.messageArgs?.code,5,'Technical details preserve the original Windows error');
      assert.notEqual(controller.getSnapshot().access?.applicable,true);
      await clock.until(() => clock.now()>=6000);
      assert.equal(calls.automaticSetup,0,`${stage}`);assert.equal(calls.manualSetup,0);assert.equal(calls.ping.stop,0);
    } finally {controller.dispose();await clock.restore();}
  }
});

test('a game starting during no-game diagnostics cancels preflight setup until its failure stage is known', async () => {
  let completeAccess;const pending=new Promise((resolve) => {completeAccess=resolve;});
  const games=[],browsers=[];
  const {controller,calls}=environment({settings:{enabled:true},games,browsers,access:() => pending,
    start:async () => ({ok:false,error:5,stage:'process'})});
  const clock=manualClock();
  try {
    const initialized=controller.initialize();
    await clock.until(() => calls.access===1);
    games.push(game);browsers.push(info);completeAccess(missingAccess());await initialized;
    await clock.until(() => controller.getSnapshot().fps?.messageKey==='status.processDenied');
    assert.equal(calls.automaticSetup,0);assert.notEqual(controller.getSnapshot().access?.applicable,true);
  } finally {completeAccess(missingAccess());controller.dispose();await clock.restore();}
});

test('an explicit setup retry after cancellation uses the manual RPC once and reports the required sign-in', async () => {
  let diagnosis=missingAccess({autoAttempted:true,setupState:'cancelled',setupError:1223});
  const {controller,calls}=environment({settings:{enabled:true},access:async () => ({...diagnosis}),
    manualSetup:async () => {diagnosis=missingAccess({state:'restartRequired',isGroupMember:true,autoAttempted:true,setupState:'complete'});return {state:'launched',error:0};}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => controller.getSnapshot().access?.setupState==='cancelled');
    assert.equal(typeof controller.setupAccess,'function');
    void controller.setupAccess();
    await clock.until(() => controller.getSnapshot().access?.state==='restartRequired');
    assert.equal(calls.manualSetup,1);assert.equal(calls.automaticSetup,0);assert.deepEqual(calls.manualArgs,[[]]);
    assert.equal(controller.getSnapshot().access.isGroupMember,true);
    assert.equal(controller.getSnapshot().access.tokenHasGroup,false,'Group membership does not grant the existing Steam token new rights');
  } finally {controller.dispose();await clock.restore();}
});

test('a failed read-only permission diagnosis never launches setup and preserves a working ping', async () => {
  const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    access:async () => {throw new Error('diagnostic transport unavailable');},
    start:async () => ({ok:false,error:5,stage:'etw'}),pingSample:{status:'live',value:18}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => controller.getSnapshot().fps?.status==='error'&&globalThis.hudPing===18);
    await clock.until(() => clock.now()>=6000);
    assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);assert.equal(calls.ping.stop,0);
    assert.equal(globalThis.hudPing,18);
  } finally {controller.dispose();await clock.restore();}
});

test('a Windows prompt left open for twenty seconds still observes cancellation and completion', async () => {
  for(const outcome of ['cancelled','complete']) {
    let diagnosis=missingAccess();
    const {controller,calls}=environment({settings:{enabled:true},access:async () => ({...diagnosis}),
      automaticSetup:async () => {diagnosis=missingAccess({autoAttempted:true,setupState:'prompting'});return {state:'launched',error:0};}});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.until(() => calls.automaticSetup===1);
      await clock.until(() => clock.now()>=20000);
      assert.equal(controller.getSnapshot().access?.busy,true);
      diagnosis=missingAccess({state:outcome==='complete'?'restartRequired':'setupRequired',isGroupMember:outcome==='complete',
        autoAttempted:true,setupState:outcome,setupError:outcome==='cancelled'?1223:0});
      await clock.until(() => controller.getSnapshot().access?.setupState===outcome);
      assert.equal(controller.getSnapshot().access.busy,false);
      assert.equal(calls.automaticSetup,1);assert.equal(calls.manualSetup,0);
    } finally {controller.dispose();await clock.restore();}
  }
});

test('disabling or hiding while a diagnostic is pending prevents automatic setup and late status publication', async () => {
  for(const patch of [{enabled:false},{hidden:true}]) {
    let completeAccess;const pending=new Promise((resolve) => {completeAccess=resolve;});
    const {controller,calls}=environment({settings:{enabled:true},access:() => pending});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.until(() => calls.access===1);
      controller.update(patch);completeAccess(missingAccess());await clock.next();
      assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);assert.equal(controller.getSnapshot().phase,'disabled');
      assert.notEqual(controller.getSnapshot().access?.busy,true);
    } finally {completeAccess(missingAccess());controller.dispose();await clock.restore();}
  }
});

test('a rejected automatic setup RPC consumes the local attempt and never repeats through retry or polling', async () => {
  const {controller,calls}=environment({settings:{enabled:true},access:async () => missingAccess(),
    automaticSetup:async () => {throw new Error('setup IPC disconnected');}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => calls.automaticSetup===1&&!controller.getSnapshot().access?.busy);
    controller.retry();await clock.until(() => clock.now()>=10000);
    assert.equal(calls.automaticSetup,1);assert.equal(calls.manualSetup,0);
  } finally {controller.dispose();await clock.restore();}
});

test('the restart notice is localized and sent once despite repeated permission checks and retries', async () => {
  const notices=[];
  const {controller,calls}=environment({settings:{enabled:true,language:'ru'},notifyRestart:(body) => notices.push(body),
    access:async () => missingAccess({state:'restartRequired',isGroupMember:true,autoAttempted:true,setupState:'complete'})});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => notices.length===1);
    assert.match(notices[0],/[А-Яа-яЁё]/);assert.doesNotMatch(notices[0],/S-1-5-|559|ETW|1223/);
    controller.retry();await clock.until(() => calls.access>=2);
    assert.equal(notices.length,1);assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);
    assert.equal('userSid' in controller.getSnapshot().access,false,'Settings state does not expose the Windows account identifier');
  } finally {controller.dispose();await clock.restore();}
});
test('waiting for a game does not start ETW', async () => {
  const { controller, calls } = environment({ settings: { enabled: true } });
  await controller.initialize(); await pause();
  assert.equal(controller.getSnapshot().phase, 'waiting');
  assert.equal(calls.start, 0); assert.equal(calls.resolve, 0);
  assert.doesNotMatch(controller.getSnapshot().message, /Shift/);
  controller.dispose();
});

test('a fresh installation persists its enabled default before asking the backend to resolve a running game', async () => {
  const {controller,calls}=environment({games:[game],browsers:[info],read:async () => ({status:2,fps:144}),
    start:async () => {assert.equal(calls.saved[0]?.enabled,true,'Backend settings must agree with the fresh enabled UI');return {ok:true};}});
  try {
    await controller.initialize();await waitFor(() => globalThis.hudValue===144);
    assert.equal(controller.getSnapshot().settings.enabled,true);
    assert.equal(calls.saved.length,1);assert.equal(calls.saved[0].enabled,true);
    assert.equal(calls.start,1);
  } finally {controller.dispose();}
});

test('an explicitly disabled installation is preserved without automatic setup or a config rewrite', async () => {
  const {controller,calls}=environment({settings:{enabled:false},games:[game],browsers:[info],
    access:async () => ({state:'setupRequired',tokenHasGroup:false,isGroupMember:false,userSid:'S-1-5-21-1-2-3-1001',autoAttempted:false,setupState:'idle'})});
  try {
    await controller.initialize();await pause();
    assert.equal(controller.getSnapshot().settings.enabled,false);assert.equal(controller.getSnapshot().phase,'disabled');
    assert.equal(calls.saved.length,0);assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);assert.equal(calls.start,0);
  } finally {controller.dispose();}
});

test('automatic game appearance works without optional Steam notifications or Shift+Tab', async () => {
  for(const options of [{missingNotifications:['overlay','games']},{registrationErrors:['overlay','games']},
    {missingNotifications:['games'],registrationErrors:['overlay']}]) {
    const games=[],browsers=[];
    const {controller,calls}=environment({settings:{enabled:true},games,browsers,read:async () => ({status:2,fps:144}),...options});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.next();
      assert.equal(calls.start,0);
      games.push(game);browsers.push(info);
      await clock.until(() => globalThis.hudValue===144);
      assert.equal(controller.getSnapshot().phase,'live');assert.equal(globalThis.hudOpened.appID,730);
      assert.equal(calls.start,1);assert.ok(calls.discovery>0);
    } finally {controller.dispose();await clock.restore();}
  }
});

test('temporary overlay discovery failures recover automatically while the game keeps running', async () => {
  const responses=[new Error('Overlay IPC is warming up'),undefined,null,{},[],[info]];
  const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],
    discover:async () => {const response=responses.length?responses.shift():[info];if(response instanceof Error)throw response;return response;},
    read:async () => ({status:2,fps:120}),pingSample:{status:'live',value:25}});
  const clock=manualClock();
  try {
    await controller.initialize();await clock.until(() => globalThis.hudValue===120&&globalThis.hudPing===25);
    assert.ok(calls.discovery>=6);assert.equal(controller.getSnapshot().phase,'live');
    assert.equal(calls.start,1,'Temporary overlay IPC failures must not tear down a working FPS collector');
    assert.equal(calls.automaticSetup,0);
  } finally {controller.dispose();await clock.restore();}
});

test('temporary Steam popup bridge failures recover automatically without restarting FPS or ping', async () => {
  for(const key of ['status.pinUnavailable','status.windowClosed','status.windowFailed']) {
    let attempts=0;
    const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
      openHud:async () => {if(attempts++===0)throw Object.assign(new Error('Steam popup is not ready'),{messageKey:key});},
      read:async () => ({status:2,fps:144}),pingSample:{status:'live',value:30}});
    const clock=manualClock();
    try {
      await controller.initialize();await clock.until(() => globalThis.hudValue===144&&globalThis.hudPing===30);
      assert.equal(globalThis.hudOpenCalls,2);assert.equal(controller.getSnapshot().phase,'live');
      assert.equal(calls.start,1);assert.equal(calls.ping.start,1);assert.equal(calls.ping.stop,0);
    } finally {controller.dispose();await clock.restore();}
  }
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
  const { controller, calls } = environment({ settings: { enabled: true }, games: [game], start: async () => ({ ok: false, error: 5, stage:'etw' }) });
  await controller.initialize(); await pause();
  assert.equal(controller.getSnapshot().phase, 'error'); assert.equal(controller.getSnapshot().fps?.messageKey,'status.permissionDenied');
  assert.equal(controller.getSnapshot().game.appId, 730);
  await pause(); assert.equal(calls.start, 1); assert.ok(calls.discovery > 0);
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

test('FPS folder, resolver, startup and read failures leave the ping HUD running', async () => {
  const failures = [
    {installFolder:async () => undefined, key:'status.readFolderFailed'},
    {installFolder:async () => {throw new Error('folder unavailable');}, key:'status.unexpected'},
    {resolve:async () => ({ok:false,reason:'nativeLoadFailed',detail:'Windows 126'}), key:'status.nativeLoadFailed'},
    {resolve:async () => {throw new Error('resolver transport failed');}, key:'status.unexpected'},
    {start:async () => ({ok:false,error:5,stage:'etw'}), key:'status.permissionDenied'},
    {start:async () => {throw new Error('start transport failed');}, key:'status.unexpected'},
    {read:async () => {throw new Error('read transport failed');}, key:'status.unexpected'},
    {read:async () => ({status:4,error:87}), key:'status.stopped'},
  ];
  for (const failure of failures) {
    const {controller,calls} = environment({
      settings:{enabled:true,pingEnabled:true}, games:[game], browsers:[info],
      pingSample:{status:'live',value:42}, ...failure,
    });
    try {
      await controller.initialize();
      await waitFor(() => controller.getSnapshot().fps?.status === 'error' && globalThis.hudPing === 42, failure.key);
      assert.equal(controller.getSnapshot().phase, 'error', 'A live ping must not hide an FPS failure');
      assert.equal(controller.getSnapshot().fps.messageKey, failure.key);
      assert.equal(controller.getSnapshot().messageKey, failure.key);
      assert.equal(globalThis.hudOpened.appID, 730);
      assert.equal(globalThis.hudValue, null);
      assert.equal(calls.ping.start, 1); assert.equal(calls.ping.stop, 0);
      const reads = calls.ping.read;
      globalThis.pingSample = {status:'live',value:55};
      await waitFor(() => calls.ping.read > reads && globalThis.hudPing === 55);
      assert.equal(calls.start <= 1, true, 'FPS errors must not restart the collector every display tick');
    } finally {controller.dispose();}
  }
});

test('waiting for the FPS process or collector never blocks a live ping', async () => {
  for (const waiting of [
    {resolve:async () => ({ok:false,waiting:true})},
    {start:async () => ({ok:false,waiting:true})},
  ]) {
    const {controller,calls} = environment({
      settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
      pingSample:{status:'live',value:31},...waiting,
    });
    try {
      await controller.initialize(); await waitFor(() => globalThis.hudPing === 31);
      assert.equal(controller.getSnapshot().phase, 'collecting');
      assert.equal(controller.getSnapshot().fps.status, 'waiting');
      assert.equal(controller.getSnapshot().ping.status, 'live');
      assert.equal(globalThis.hudOpened.appID, 730);
      assert.equal(calls.read, 0); assert.equal(calls.ping.stop, 0);
    } finally {controller.dispose();}
  }
});

test('a pending FPS startup does not freeze ping and its eventual sample becomes visible', async () => {
  let completeStart;
  const pending = new Promise((resolve) => {completeStart=resolve;});
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],start:() => pending,
    read:async () => ({status:2,fps:144}),pingSample:{status:'live',value:40},
  });
  try {
    await controller.initialize(); await waitFor(() => calls.start === 1 && globalThis.hudPing === 40);
    assert.equal(globalThis.hudOpened.appID, 730); assert.equal(calls.read, 0);
    globalThis.pingSample = {status:'live',value:24};
    await waitFor(() => globalThis.hudPing === 24);
    assert.equal(controller.getSnapshot().fps.status, 'waiting');
    completeStart({ok:true});
    await waitFor(() => globalThis.hudValue === 144);
    assert.equal(controller.getSnapshot().fps.status, 'live');
    assert.equal(controller.getSnapshot().phase, 'live');
    assert.equal(calls.ping.start, 1);
  } finally {completeStart({ok:true});controller.dispose();}
});

test('no usable FPS samples keep an explicit FPS waiting state while ping stays visible', async () => {
  let sample = {status:1};
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],read:async () => sample,
    pingSample:{status:'live',value:27},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.read > 0);
    for (sample of [{status:0},{status:3,fps:144},{status:2,fps:NaN},{status:2,fps:0}]) {
      const reads = calls.read; await clock.until(() => calls.read > reads);
      assert.equal(globalThis.hudValue, null); assert.equal(globalThis.hudPing, 27);
      assert.equal(controller.getSnapshot().fps.status, 'waiting');
      assert.equal(controller.getSnapshot().phase, 'collecting');
      assert.equal(controller.getSnapshot().messageKey, 'status.collecting');
    }
    assert.equal(calls.start, 1); assert.equal(calls.ping.stop, 0);
  } finally {controller.dispose();await clock.restore();}
});

test('FPS permission errors retry with backoff and recover without restarting ping', async () => {
  let permitted = false;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    start:async () => permitted ? {ok:true} : {ok:false,error:5,stage:'etw'},
    read:async () => ({status:2,fps:120}),pingSample:{status:'live',value:22},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => controller.getSnapshot().fps?.status === 'error');
    const pingStarts = calls.ping.start;
    await clock.until(() => clock.now() >= 4900);
    assert.equal(calls.start, 1, 'A permission error must not hammer ETW at the display cadence');
    assert.equal(globalThis.hudPing, 22); assert.equal(globalThis.hudOpened.appID, 730);
    permitted = true;
    await clock.until(() => controller.getSnapshot().fps?.status === 'live');
    assert.equal(calls.start, 2); assert.equal(globalThis.hudValue, 120);
    assert.equal(calls.ping.start, pingStarts); assert.equal(calls.ping.stop, 0);
  } finally {controller.dispose();await clock.restore();}
});

test('manual retry recovers an FPS failure and keeps both counters available', async () => {
  let permitted = false;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    start:async () => permitted ? {ok:true} : {ok:false,error:5,stage:'etw'},
    read:async () => ({status:2,fps:165}),pingSample:{status:'live',value:18},
  });
  try {
    await controller.initialize(); await waitFor(() => controller.getSnapshot().fps?.status === 'error');
    permitted = true; controller.retry();
    await waitFor(() => globalThis.hudValue === 165 && globalThis.hudPing === 18);
    assert.equal(calls.start, 2); assert.equal(controller.getSnapshot().phase, 'live');
    assert.equal(controller.getSnapshot().fps.status, 'live');
  } finally {controller.dispose();}
});

test('a hung FPS read never freezes ping, expires its old number and reports its source', async () => {
  let completeRead;
  const pending = new Promise((resolve) => {completeRead=resolve;});
  let reads = 0;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    read:() => ++reads === 2 ? pending : Promise.resolve({status:2,fps:144,pid:123}),
    pingSample:{status:'live',value:42},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => globalThis.hudValue === 144);
    await clock.until(() => calls.read === 2);
    globalThis.pingSample = {status:'live',value:19};
    await clock.until(() => clock.now() >= 1500);
    assert.equal(globalThis.hudValue, null, 'An unread old FPS sample must expire');
    assert.equal(globalThis.hudPing, 19); assert.equal(calls.read, 2);
    assert.equal(controller.getSnapshot().fps.status, 'waiting');
    await clock.until(() => controller.getSnapshot().fps?.messageKey === 'status.fpsUnresponsive');
    assert.equal(controller.getSnapshot().phase, 'error');
    assert.equal(globalThis.hudPing, 19); assert.equal(globalThis.hudOpened.appID, 730);
    assert.equal(calls.start, 1); assert.equal(calls.read, 2, 'Never submit a second read while the old bridge call is pending');
    completeRead({status:2,fps:144,pid:123});
    await clock.until(() => controller.getSnapshot().fps?.status === 'live' && globalThis.hudValue === 144);
    assert.equal(controller.getSnapshot().phase, 'live');
  } finally {completeRead({status:2,fps:144,pid:123});controller.dispose();await clock.restore();}
});

test('an uncancellable FPS startup reports a timeout without duplicating collectors', async () => {
  let completeStart;
  const pending = new Promise((resolve) => {completeStart=resolve;});
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],start:() => pending,
    read:async () => ({status:2,fps:120,pid:123}),pingSample:{status:'live',value:33},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.start === 1);
    await clock.until(() => controller.getSnapshot().fps?.messageKey === 'status.fpsUnresponsive');
    assert.equal(globalThis.hudPing, 33); assert.equal(globalThis.hudOpened.appID, 730);
    assert.equal(calls.start, 1); assert.equal(calls.read, 0);
    completeStart({ok:true});
    await clock.until(() => globalThis.hudValue === 120);
    assert.equal(controller.getSnapshot().fps.status, 'live');
    assert.equal(calls.start, 1, 'The original startup is retained rather than abandoned and restarted');
  } finally {completeStart({ok:true});controller.dispose();await clock.restore();}
});

test('a rejected old-generation read cannot stop a replacement capture', async () => {
  let rejectRead;
  const pending = new Promise((_resolve,reject) => {rejectRead=reject;});
  let reads = 0;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    read:() => ++reads === 1 ? pending : Promise.resolve({status:2,fps:165,pid:123}),
    pingSample:{status:'live',value:23},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.read === 1);
    controller.retry(); await clock.until(() => calls.start === 2);
    const stops = calls.stop;
    assert.equal(calls.read, 1, 'Retry must retain ownership of the pending read');
    rejectRead(new Error('An old bridge request failed'));
    await clock.until(() => globalThis.hudValue === 165);
    assert.equal(calls.stop, stops, 'A stale failure must never enqueue cleanup after the new collector started');
    assert.equal(calls.start, 2); assert.equal(controller.getSnapshot().phase, 'live');
    assert.equal(globalThis.hudPing, 23);
  } finally {controller.dispose();await clock.restore();}
});

test('a late startup completion cannot enqueue a stop after its replacement starts', async () => {
  let completeStart;
  const pending = new Promise((resolve) => {completeStart=resolve;});
  const operations = [];
  let starts = 0;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    start:() => {operations.push('start');return ++starts === 1 ? pending : Promise.resolve({ok:true});},
    stop:async () => {operations.push('stop');return true;},
    read:async () => ({status:2,fps:144,pid:123}),pingSample:{status:'live',value:25},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.start === 1);
    controller.retry(); await clock.next();
    assert.equal(globalThis.hudPing, 25, 'The replacement HUD must not wait for old FPS cleanup');
    assert.equal(calls.start, 1, 'Native startup stays serialized until its old call returns');
    completeStart({ok:true});
    await clock.until(() => globalThis.hudValue === 144);
    assert.equal(calls.start, 2);
    assert.ok(operations.lastIndexOf('stop') < operations.lastIndexOf('start'), 'All old-generation cleanup must precede replacement startup');
  } finally {completeStart({ok:true});controller.dispose();await clock.restore();}
});

test('a pending read from the old PID cannot stop the same game after its process changes', async () => {
  let rejectRead;
  const pending = new Promise((_resolve,reject) => {rejectRead=reject;});
  let pid = 123, reads = 0;
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    resolve:async () => ({ok:true,pid}),
    read:() => ++reads === 1 ? pending : Promise.resolve({status:2,fps:120,pid}),
    pingSample:{status:'live',value:21},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.read === 1);
    pid = 456;
    await clock.until(() => calls.start === 2);
    const stops = calls.stop;
    assert.equal(calls.starts[1][2], 456); assert.equal(calls.read, 1);
    rejectRead(new Error('The old process exited'));
    await clock.until(() => globalThis.hudValue === 120);
    assert.equal(calls.stop, stops);
    assert.equal(controller.getSnapshot().game.pid, 456);
    assert.equal(controller.getSnapshot().fps.status, 'live');
    assert.equal(globalThis.hudPing, 21);
  } finally {controller.dispose();await clock.restore();}
});

test('FPS samples from a different process are rejected without hiding ping', async () => {
  const {controller,calls} = environment({
    settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
    read:async () => ({status:2,fps:999,pid:999}),pingSample:{status:'live',value:29},
  });
  const clock = manualClock();
  try {
    await controller.initialize(); await clock.until(() => calls.read === 1);
    await clock.next();
    assert.equal(globalThis.hudValue, null); assert.equal(globalThis.hudPing, 29);
    assert.equal(controller.getSnapshot().fps.status, 'waiting');
    assert.equal(controller.getSnapshot().phase, 'collecting');
    assert.equal(calls.start, 1);
  } finally {controller.dispose();await clock.restore();}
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

test('disabling or hiding releases active sources even if Steam game discovery is temporarily unavailable', async () => {
  for(const patch of [{enabled:false},{hidden:true}]) {
    const {controller,calls}=environment({settings:{enabled:true,pingEnabled:true},games:[game],browsers:[info],
      read:async () => ({status:2,fps:144}),pingSample:{status:'live',value:25}});
    try {
      await controller.initialize();await waitFor(() => globalThis.hudValue===144&&globalThis.hudPing===25);
      globalThis.readGames=() => {throw new Error('Steam app store is restarting');};
      assert.doesNotThrow(() => controller.update(patch));await pause();
      assert.equal(controller.getSnapshot().phase,'disabled');assert.equal(globalThis.hudOpened,undefined);
      assert.equal(calls.ping.stop,1);assert.equal(calls.automaticSetup,0);assert.equal(calls.manualSetup,0);
      assert.equal(controller.getSnapshot().fps.status,'disabled');assert.equal(controller.getSnapshot().ping.status,'disabled');
    } finally {controller.dispose();}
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
    return { status: 2, fps: 120 + calls.read };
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
    if (calls.read === 0) await runNext(); // Startup runs independently of the HUD tick.
    await runNext(); // Publish the independently completed FPS sample.
    assert.equal(calls.read, 1);
    assert.equal(nextTimer().at, 100);
    const initialNotifications = notifications;
    for (let i = 0; i < 9; ++i) { await runNext(); await runNext(); }
    assert.equal(calls.read, 10);
    assert.equal(nextTimer().at, 1000);
    assert.equal(calls.resolve, 1);
    assert.equal(calls.discovery, 1);
    assert.equal(notifications, initialNotifications, 'Unchanged live status should not rerender settings on every sample');

    const changedAt = now;
    controller.update({ updateMs: 250 });
    await runNext();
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
