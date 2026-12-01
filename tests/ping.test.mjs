import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const uri = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const sdk = uri(`
export const findModuleExport = predicate => {
  const candidate = globalThis.__fpsPingCandidate;
  return predicate(candidate) ? candidate : undefined;
};
`);
const source = await readFile(new URL('../frontend/runtime/ping.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { SteamPing } = await import(uri(compiled.replace("'millennium'", JSON.stringify(sdk))));

const summary = (appId, value = 35) => ({
  appid: appId,
  active_connections: 1,
  main_cxn: { connection_state: 3, ping_ms: value },
});

function network(initial) {
  const values = new Map(initial ?? []);
  const calls = [];
  class NetworkStore {
    BeginAppSummaryUpdates(appId) { calls.push(['begin', appId]); }
    EndAppSummaryUpdates(appId) { calls.push(['end', appId]); }
    GetAppSummaryObserved(appId) { return values.get(appId) ?? null; }
  }
  const store = new NetworkStore();
  globalThis.window = { NetworkDiagnosticsStore: store };
  globalThis.__fpsPingCandidate = undefined;
  return { store, values, calls, NetworkStore };
}

test('ping requires a fresh callback and rereading never extends its lifetime', () => {
  const { values, calls } = network([[730, summary(730, 80)]]);
  const ping = new SteamPing();
  ping.start(730);
  assert.deepEqual(ping.read(1_000), { status: 'waiting' }, 'existing cache has no known age');
  values.set(730, summary(730, 35));
  assert.deepEqual(ping.read(2_000), { status: 'live', value: 35 });
  assert.deepEqual(ping.read(11_999), { status: 'live', value: 35 });
  assert.deepEqual(ping.read(12_000), { status: 'stale' });
  assert.deepEqual(ping.read(15_000), { status: 'stale' });
  values.set(730, summary(730, 35));
  assert.deepEqual(ping.read(16_000), { status: 'live', value: 35 }, 'equal value from a new callback is fresh');
  ping.stop();
  assert.deepEqual(ping.read(), { status: 'disabled' });
  assert.deepEqual(calls, [['begin', 730], ['end', 730]]);
});

test('ping filters the game, connected state and present valid values without inventing zero', () => {
  const { values } = network();
  const ping = new SteamPing();
  ping.start(570);
  const rejected = [
    summary(730),
    { ...summary(570), active_connections: 0 },
    { ...summary(570), active_connections: undefined },
    { ...summary(570), active_connections: '1' },
    { ...summary(570), main_cxn: { connection_state: 2, ping_ms: 35 } },
    { ...summary(570), main_cxn: { connection_state: 4, ping_ms: 35 } },
    { ...summary(570), main_cxn: { connection_state: 3 } },
    { ...summary(570), main_cxn: undefined },
    summary(570, undefined),
    summary(570, null),
    summary(570, '35'),
    summary(570, Number.NaN),
    summary(570, Number.POSITIVE_INFINITY),
    summary(570, -1),
    summary(570, 60_001),
  ];
  // The helper has a default argument; explicitly remove this field to test
  // a genuine omitted protobuf value, which must never turn into 0 ms.
  delete rejected[8].main_cxn.ping_ms;
  for (const value of rejected) {
    values.set(570, value);
    assert.deepEqual(ping.read(1_000), { status: 'waiting' });
  }
  values.set(570, summary(570, 0));
  assert.deepEqual(ping.read(2_000), { status: 'live', value: 0 });
  values.set(570, summary(570, 60_000));
  assert.deepEqual(ping.read(3_000), { status: 'live', value: 60_000 });
  values.set(570, { ...summary(570), active_connections: 0 });
  assert.deepEqual(ping.read(4_000), { status: 'waiting' }, 'disconnect immediately removes the previous ping');
  ping.stop();
});

test('switching games releases one reference and never exposes the previous game or stale cache', () => {
  const { values, calls } = network([[570, summary(570, 80)]]);
  const ping = new SteamPing();
  ping.start(730);
  values.set(730, summary(730, 20));
  assert.deepEqual(ping.read(1_000), { status: 'live', value: 20 });
  ping.start(570);
  assert.deepEqual(ping.read(2_000), { status: 'waiting' });
  values.set(730, summary(730, 1));
  assert.deepEqual(ping.read(3_000), { status: 'waiting' });
  values.set(570, summary(570, 45));
  assert.deepEqual(ping.read(4_000), { status: 'live', value: 45 });
  ping.stop();
  assert.deepEqual(calls, [['begin', 730], ['end', 730], ['begin', 570], ['end', 570]]);
  assert.equal(values.size, 2, 'shared Steam cache remains intact');
});

test('start and stop are idempotent and a synchronous initial update is accepted', () => {
  const { store, values, calls } = network();
  const begin = store.BeginAppSummaryUpdates;
  store.BeginAppSummaryUpdates = function (appId) {
    begin.call(this, appId);
    values.set(appId, summary(appId, 12));
  };
  const ping = new SteamPing();
  ping.stop();
  ping.start(730);
  ping.start(730);
  assert.deepEqual(ping.read(), { status: 'live', value: 12 });
  ping.stop();
  ping.stop();
  assert.deepEqual(calls, [['begin', 730], ['end', 730]]);
});

test('unsupported APIs and invalid AppIDs report unavailable without native registration', () => {
  globalThis.window = {};
  globalThis.__fpsPingCandidate = undefined;
  const ping = new SteamPing();
  ping.start(730);
  assert.deepEqual(ping.read(), { status: 'unavailable' });
  for (const appId of [0, -1, Number.NaN, 1.5, 0x1_0000_0000]) {
    ping.start(appId);
    assert.deepEqual(ping.read(), { status: 'unavailable' });
  }
  ping.stop();
  assert.deepEqual(ping.read(), { status: 'disabled' });
});

test('the shared class is discovered when Steam has not yet instantiated its store', () => {
  const { NetworkStore, store, calls, values } = network();
  delete globalThis.window.NetworkDiagnosticsStore;
  NetworkStore.Get = () => store;
  globalThis.__fpsPingCandidate = NetworkStore;
  const ping = new SteamPing();
  ping.start(730);
  values.set(730, summary(730, 55));
  assert.deepEqual(ping.read(1_000), { status: 'live', value: 55 });
  ping.stop();
  assert.deepEqual(calls, [['begin', 730], ['end', 730]]);
});

test('store failures release only owned subscriptions and cleanup tolerates prototype changes', () => {
  const { store, values, calls } = network();
  let fail = false;
  const read = store.GetAppSummaryObserved;
  store.GetAppSummaryObserved = function (appId) {
    if (fail) throw new Error('Steam context unloaded');
    return read.call(this, appId);
  };
  const end = store.EndAppSummaryUpdates;
  store.EndAppSummaryUpdates = function (appId) {
    end.call(this, appId);
    throw new Error('Steam cleanup failed');
  };
  const ping = new SteamPing();
  ping.start(730);
  values.set(730, summary(730, 25));
  assert.deepEqual(ping.read(1_000), { status: 'live', value: 25 });
  // A captured cleanup method still releases our reference if Steam changes
  // the prototype or property while the context is being destroyed.
  store.EndAppSummaryUpdates = undefined;
  fail = true;
  assert.deepEqual(ping.read(2_000), { status: 'unavailable' });
  ping.stop();
  ping.stop();
  assert.deepEqual(calls, [['begin', 730], ['end', 730]]);

  const next = network();
  next.store.BeginAppSummaryUpdates = () => { throw new Error('Register unavailable'); };
  ping.start(570);
  assert.deepEqual(ping.read(), { status: 'unavailable' });
  ping.stop();
  assert.deepEqual(next.calls, [], 'failed Begin does not own a reference to release');
});
