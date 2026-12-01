import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source = await readFile(new URL('../frontend/runtime/games.ts', import.meta.url), 'utf8');
const sdk = `data:text/javascript,${encodeURIComponent('export const Router = globalThis.testRouter;')}`;
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText.replace("'millennium'", JSON.stringify(sdk));
globalThis.testRouter = { RunningApps: [], MainRunningApp: undefined };
const { runningGames, SteamGames } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
test('automatic detection excludes software, tools, remote sessions and shortcuts', () => {
  const entries = [
    { appid: 730, display_name: 'CS2', app_type: 1, local_per_client_data: { display_status: 4 } },
    { appid: 100, app_type: 2, local_per_client_data: { display_status: 4 } },
    { appid: 101, app_type: 4, local_per_client_data: { display_status: 4 } },
    { appid: 102, app_type: 1, local_per_client_data: { display_status: 5 } },
    { appid: 103, app_type: 1073741824, local_per_client_data: { display_status: 4 } },
    { appid: 104, app_type: 1 },
  ];
  testRouter.RunningApps = entries;
  globalThis.window = { appStore: { GetAppOverviewByAppID: (id) => entries.find((app) => app.appid === id) } };
  assert.deepEqual(runningGames(), [{ appId: 730, name: 'CS2' }]);
});
test('a pending detail subscription is removed when capture is cancelled', async () => {
  let unregistered = 0;
  globalThis.window = { setTimeout, clearTimeout, appDetailsStore: { GetAppDetails: () => undefined } };
  globalThis.SteamClient = { Apps: { RegisterForAppDetails: () => ({ unregister() { unregistered++; } }) } };
  const discovery = new SteamGames();
  const pending = discovery.installFolder(730);
  discovery.cancel();
  assert.equal(await pending, undefined); assert.equal(unregistered, 1);
});
