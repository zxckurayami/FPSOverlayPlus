import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const uri = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const sdk = uri(`
export const manager = { CreateContextMenuInstance(...args) { return args; } };
export const lookup = {
  GetContextMenuManagerFromWindow() { return manager; },
  GetContextMenuManager() { return manager; }
};
export const findModuleExport = predicate => predicate(lookup) ? lookup : undefined;
function patch(object, key, callback, after) {
  const original = object[key];
  const result = { hasUnpatched: false, unpatch() { object[key] = original; this.hasUnpatched = true; } };
  object[key] = function(...args) {
    if (!after) callback(args);
    const value = original.apply(this, args);
    return after ? callback(args, value) : value;
  };
  return result;
}
export const beforePatch = (o,k,c) => patch(o,k,c,false);
export const afterPatch = (o,k,c) => patch(o,k,c,true);
`);
const source = await readFile(new URL('../frontend/runtime/context-menu.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const { installContextMenuAnchorFix } = await import(uri(compiled.replace("'millennium'", JSON.stringify(sdk))));
const { lookup, manager } = await import(sdk);

test('menu keeps a full native anchor through button replacement and restores patches', () => {
  const original = manager.CreateContextMenuInstance;
  const remove = installContextMenuAnchorFix();
  const rect = {left:1269,right:1301,top:323,bottom:355,width:32,height:32};
  let current;
  const document = {
    createElement: tag => ({tagName:tag}),
    querySelector: () => ({querySelector: () => current}),
  };
  const button = {
    ownerDocument:document,isConnected:true,
    matches: selector => selector === ':dir(rtl)' ? false : true,
    closest: () => ({}),getBoundingClientRect: () => rect,
  };
  current = button;
  const options = {bFitToWindow:true};
  const args = lookup.GetContextMenuManagerFromWindow(button).CreateContextMenuInstance('menu',button,undefined,undefined,options);
  const anchor = args[1];
  assert.notEqual(anchor,button);
  assert.equal(anchor.tagName,'span');
  assert.equal(anchor.dir,'ltr');
  assert.equal(args[2],undefined);
  assert.equal(args[3],undefined);
  assert.equal(args[4],options);
  assert.deepEqual(anchor.getBoundingClientRect(),rect);
  button.isConnected = false;
  current = undefined;
  assert.deepEqual(anchor.getBoundingClientRect(),rect,'detached trigger keeps its original rectangle');
  const moved = {...rect,top:423,bottom:455};
  current = {isConnected:true,getBoundingClientRect:()=>moved};
  assert.deepEqual(anchor.getBoundingClientRect(),moved,'replacement trigger follows the current row');
  current = {isConnected:true,getBoundingClientRect:()=>({...rect,width:0})};
  assert.deepEqual(anchor.getBoundingClientRect(),rect,'invalid replacement cannot move menu to zero');
  remove(); remove();
  assert.equal(manager.CreateContextMenuInstance,original);
});

test('other plugins and explicit pointer positions keep native arguments', () => {
  const remove = installContextMenuAnchorFix();
  const foreign = {matches:()=>true,closest:()=>null,isConnected:true,getBoundingClientRect:()=>({width:32,height:32})};
  const patched = lookup.GetContextMenuManagerFromWindow(foreign);
  assert.equal(patched.CreateContextMenuInstance('menu',foreign)[1],foreign);
  const explicit = patched.CreateContextMenuInstance('menu',foreign,40,60);
  assert.equal(explicit[1],foreign);
  assert.deepEqual(explicit.slice(2),[40,60]);
  remove();
});
