import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { encode, decode } from '@msgpack/msgpack';

// Development tool only. All mutations are restricted to this project's plugin.
const [method = 'plugin.get', name = 'com.fps-overlay-plus', encodedParams] = process.argv.slice(2);
const readOnly = ['millennium.version', 'plugin.list', 'plugin.get', 'plugin.status', 'plugin.memory', 'plugin.logs', 'plugin.config.get', 'plugin.config.get_all'];
const ownMutations = ['plugin.enable', 'plugin.disable', 'plugin.restart', 'plugin.config.set', 'plugin.config.delete'];
if (!readOnly.includes(method) && !ownMutations.includes(method)) throw new Error('Unsupported development method');
if (ownMutations.includes(method) && name !== 'com.fps-overlay-plus') throw new Error('Only this plugin can be changed');
const params = { name, ...(encodedParams ? JSON.parse(encodedParams) : {}) };
if (ownMutations.includes(method)) params.name = name;
const request = encode({ id: 'fps-overlay-qa', method, params });
const response = spawnSync(path.resolve('build/native/tools/mep-transport.exe'), [path.join(process.env.TEMP, 'millennium-mep.sock')], { input: request, timeout: 15000 });
if (response.status !== 0) throw new Error(response.stderr?.toString() || `MEP transport exited ${response.status}`);
console.log(JSON.stringify(decode(response.stdout), null, 2));
