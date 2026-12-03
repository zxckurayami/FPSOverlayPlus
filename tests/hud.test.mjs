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

function createPopup(calls, {animated = false, reducedMotion = false} = {}) {
  const animations = [];
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.style = {}; this.dataset = {}; this.children = []; this.attributes = {}; this._textContent = ''; }
    get textContent() {return this._textContent+this.children.map((child) => child.textContent).join('');}
    set textContent(value) {this._textContent=String(value);this.children=[];}
    get firstElementChild() {return this.children[0]??null;}
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) {return this.attributes[name]??null;}
    hasAttribute(name) {return name in this.attributes;}
    replaceChildren(...children) {this._textContent='';this.children=[];this.append(...children);}
    append(...children) {for(const child of children){child.parentElement=this;this.children.push(child);}}
    appendChild(child) {this.append(child);return child;}
    remove() {if(this.parentElement)this.parentElement.children=this.parentElement.children.filter((child) => child!==this);this.parentElement=undefined;}
    getBoundingClientRect() { return { width: this.tagName === 'DIV' ? 240 : 120, height: 32, left: 0, top: 0, right: 240, bottom: 32 }; }
  }
  const document = { title: '', documentElement: new Element('html'), head:new Element('head'), body: new Element('body'), createElement: (tag) => new Element(tag) };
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
  popup.animations = animations;
  popup.matchMedia = () => ({matches:reducedMotion});
  popup.getComputedStyle = (element) => ({...element.style,gridTemplateColumns:element.animatedColumns??element.style.gridTemplateColumns,
    opacity:String(element.animatedOpacity ?? element.style.opacity ?? 1)});
  if (animated) Element.prototype.animate = function(keyframes, options) {
    let resolve, reject;
    const element = this;
    const animation = {
      keyframes, options, element, cancelled:false,
      finished:new Promise((yes,no) => {resolve=yes;reject=no;}),
      cancel() {this.cancelled=true;element.animatedOpacity=undefined;element.animatedColumns=undefined;reject(new Error('Animation cancelled'));},
      complete() {element.animatedOpacity=Number(keyframes.at(-1).opacity);element.animatedColumns=keyframes.at(-1).gridTemplateColumns;resolve();},
    };
    element.animatedOpacity=Number(keyframes[0].opacity);
    element.animatedColumns=keyframes[0].gridTemplateColumns;
    animations.push(animation);return animation;
  };
  popup.addEventListener = (type, listener) => { let current = listeners.get(type); if (!current) listeners.set(type, current = new Set()); current.add(listener); };
  popup.removeEventListener = (type, listener) => listeners.get(type)?.delete(listener);
  document.defaultView = popup;
  return popup;
}

const overlay = { appID: 730, unPID: 456, nBrowserID: 42, eBrowserType: 0, nScreenWidth: 1440, nScreenHeight: 1080 };
function metric(popup, name) { return popup.document.body.children[0].children.find((item) => item.dataset.metric === name || item.attributes['data-metric'] === name); }
function descendant(element,attribute,value) {
  if(element.attributes[attribute]===value) return element;
  for(const child of element.children) {const found=descendant(child,attribute,value);if(found)return found;}
}
function label(popup,name) {return descendant(popup.document.body,'data-label',name);}
function value(popup,name) {return descendant(popup.document.body,'data-value',name);}
function visibleText(element) {
  if(element.attributes['data-label']&&element.attributes['aria-hidden']==='true') return '';
  return element._textContent+element.children.map(visibleText).join('');
}
const settle=async () => {for(let i=0;i<8;i++)await Promise.resolve();};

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
  assert.equal(calls.some((call) => call[0] === 'pin' && call[1]), false, 'The pinned URL already establishes pinning; repeating it can trigger native movement');
  assert.deepEqual(calls.filter((call) => call[0] === 'alpha'), [['alpha', 0], ['alpha', 1]]);
  assert.deepEqual(calls.find((call) => call[0] === 'move'), ['move', 1440 - defaults.offsetX - width, 1080 - defaults.offsetY - height, false]);
  hud.render(150, defaults);
  assert.equal(visibleText(metric(popup, 'fps')), '150 FPS');
  hud.apply(overlay, defaults);
  assert.equal(visibleText(metric(popup, 'fps')), '150 FPS', 'Appearance changes preserve the last real sample');
  hud.close();
  await Promise.resolve();await Promise.resolve();
  assert.equal(popup.listeners.get('resize').size, 0, 'Closing removes persistent layout listeners');
  assert.equal(popup.closed, true);
  assert.deepEqual(calls.at(-1), ['pin', false]);
});

test('show and hide animate opacity symmetrically without native calls per frame', async () => {
  const calls=[],popup=createPopup(calls,{animated:true});
  globalThis.window={setTimeout,clearTimeout,open:() => popup};
  const hud=new SteamHud();
  await hud.open(overlay,defaults);
  const content=popup.document.body.children[0],show=popup.animations[0];
  assert.deepEqual(show.keyframes,[{opacity:0},{opacity:1}]);
  assert.equal(show.options.duration,140);
  content.animatedOpacity=0.4;
  const nativeCalls=calls.length;
  hud.close();
  assert.equal(hud.matches(overlay),false,'Closing releases current bindings immediately');
  const hide=popup.animations[1];
  assert.deepEqual(hide.keyframes,[{opacity:0.4},{opacity:0}]);
  assert.deepEqual(hide.options,show.options);
  assert.equal(popup.closed,false,'The retired surface remains present until its fade finishes');
  assert.equal(calls.length,nativeCalls,'Starting a fade must not move, resize, pin or change native alpha');
  hide.complete();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.equal(popup.closed,true);
  assert.deepEqual(calls.filter((call) => call[0]==='alpha'),[['alpha',0],['alpha',1]]);
  assert.deepEqual(calls.filter((call) => call[0]==='pin'),[['pin',false]]);
});

test('rapid reopen cancels old fades and their callbacks cannot close the replacement', async () => {
  const popups=[createPopup([],{animated:true}),createPopup([],{animated:true})];
  const names=[];
  globalThis.window={setTimeout,clearTimeout,open(_url,name) {names.push(name);return popups[names.length-1];}};
  const hud=new SteamHud();
  await hud.open(overlay,defaults);
  popups[0].document.body.children[0].animatedOpacity=0.3;
  hud.close();
  await hud.open(overlay,defaults);
  assert.notEqual(names[0],names[1]);
  assert.equal(popups[0].closed,true,'New open flushes any retired native surface');
  for(const animation of popups[0].animations) animation.complete();
  await Promise.resolve();await Promise.resolve();
  assert.equal(popups[1].closed,false);assert.equal(hud.matches(overlay),true);
  popups[1].document.body.children[0].animatedOpacity=1;
  hud.close();popups[1].animations.at(-1).complete();
  await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.equal(popups[1].closed,true);
});

test('reduced motion skips both fades and does not leave a retired surface', async () => {
  const calls=[],popup=createPopup(calls,{animated:true,reducedMotion:true});
  globalThis.window={setTimeout,clearTimeout,open:() => popup};
  const hud=new SteamHud();await hud.open(overlay,defaults);
  assert.equal(popup.animations.length,0);
  hud.close();await Promise.resolve();await Promise.resolve();
  assert.equal(popup.closed,true);assert.equal(popup.animations.length,0);
});

test('suspended compositor animations still release the native surface within a bounded time', async () => {
  const calls=[],popup=createPopup(calls,{animated:true});
  const timers=new Map();let timerId=0;
  globalThis.window={setTimeout(callback,delay) {const id=++timerId;timers.set(id,{callback,delay});return id;},clearTimeout(id) {timers.delete(id);},open:() => popup};
  const hud=new SteamHud();await hud.open(overlay,defaults);
  popup.document.body.children[0].animatedOpacity=0.7;
  hud.close();
  const cleanup=[...timers.values()].sort((a,b) => a.delay-b.delay)[0];
  assert.ok(cleanup && cleanup.delay<=220,'Suspended animations require a bounded independent cleanup timer');
  cleanup.callback();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.equal(popup.closed,true,'A never-finishing Web Animation cannot keep a pinned window alive');
  assert.deepEqual(calls.filter((call) => call[0]==='pin'),[['pin',false]]);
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
    assert.equal(visibleText(metric(popup, 'fps')), '150 FPS');
    assert.equal(visibleText(metric(popup, 'ping')), language === 'ru' ? 'Пинг 35 мс' : 'Ping 35 ms');
    hud.render(null, settings, 40);
    assert.equal(visibleText(metric(popup, 'fps')), '— FPS');
    assert.equal(visibleText(metric(popup, 'ping')), language === 'ru' ? 'Пинг 40 мс' : 'Ping 40 ms');
    hud.render(144, settings, null);
    assert.equal(visibleText(metric(popup, 'fps')), '144 FPS');
    assert.equal(visibleText(metric(popup, 'ping')), language === 'ru' ? 'Пинг — мс' : 'Ping — ms', 'Unavailable ping uses a dash, never a made-up numeric value');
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
  assert.equal(visibleText(metric(popup, 'fps')), '— FPS');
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
  for(let i=0;i<40&&!calls.some((call) => call[0]==='alpha');i++) await Promise.resolve();
  hud.close();
  await assert.rejects(opening, /closed/i);
  assert.equal(calls.some((call) => call[0] === 'alpha' && call[1] === 1),false,'A closed surface must never reveal again');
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
  assert.equal(visibleText(metric(popup, 'ping')), '37');
  hud.apply(overlay, settings);
  assert.equal(metric(popup, 'fps').style.display, 'none');
  assert.equal(visibleText(metric(popup, 'ping')), '37');
  hud.apply(overlay, { ...settings, pingEnabled: false });
  hud.render(144, { ...settings, pingEnabled: false }, 37);
  assert.equal(metric(popup, 'ping').style.display, 'none');
  hud.close();
});

test('label toggles retain independent numeric nodes and reserve native geometry in both languages and layouts', async () => {
  for(const language of ['en','ru']) for(const pingLayout of ['above','below','inline']) {
    const calls=[],popup=createPopup(calls);
    globalThis.window={setTimeout,clearTimeout,open:() => popup};
    const hud=new SteamHud();
    let settings={...defaults,language,pingLayout,pingEnabled:true,showUnit:true,pingShowLabel:true,pingShowUnit:true};
    try {
      await hud.open(overlay,settings);hud.render(144,settings,25);
      const fpsValue=value(popup,'fps'),pingValue=value(popup,'ping');
      const nativeBefore=calls.length;
      assert.equal(label(popup,'ping-prefix').textContent,language==='ru'?'Пинг ':'Ping ');
      assert.equal(label(popup,'ping-unit').textContent,language==='ru'?' мс':' ms');
      for(const [flag,name] of [['showUnit','fps-unit'],['pingShowLabel','ping-prefix'],['pingShowUnit','ping-unit']]) {
        const part=label(popup,name),otherLabels=['fps-unit','ping-prefix','ping-unit'].filter((other) => other!==name);
        settings={...settings,[flag]:false};hud.apply(overlay,settings);
        assert.equal(part.getAttribute('aria-hidden'),'true');
        assert.equal(part.style.gridTemplateColumns,'0fr');assert.equal(part.style.opacity,'0');
        assert.match(part.style.transition,/grid-template-columns/);assert.match(part.style.transition,/opacity/);
        for(const other of otherLabels) assert.equal(label(popup,other).getAttribute('aria-hidden'),'false');
        const animations=popup.animations.length;
        for(let sample=0;sample<20;sample++) hud.render(145+sample,settings,26+sample);
        assert.equal(value(popup,'fps'),fpsValue);assert.equal(value(popup,'ping'),pingValue);
        assert.equal(fpsValue.textContent,'164');assert.equal(pingValue.textContent,'45');
        assert.equal(popup.animations.length,animations,'Live numeric updates cannot start label or counter animations');
        settings={...settings,[flag]:true};hud.apply(overlay,settings);
        assert.equal(part.getAttribute('aria-hidden'),'false');
        assert.equal(part.style.gridTemplateColumns,'1fr');assert.equal(part.style.opacity,'1');
        assert.equal(calls.length,nativeBefore,'Label toggles and sample updates must not resize, move, pin or change native alpha');
      }
    } finally {hud.close();await settle();}
  }
});

test('rapidly reversing label flags preserves the final request and does not rebuild the counters', async () => {
  const calls=[],popup=createPopup(calls);
  globalThis.window={setTimeout,clearTimeout,open:() => popup};
  const hud=new SteamHud();
  let settings={...defaults,pingEnabled:true,pingShowLabel:true};
  try {
    await hud.open(overlay,settings);hud.render(144,settings,25);
    const fpsValue=value(popup,'fps'),pingValue=value(popup,'ping'),nativeBefore=calls.length;
    for(const enabled of [false,true,false,true,false]) {
      settings={...settings,showUnit:enabled,pingShowLabel:enabled,pingShowUnit:enabled};
      hud.apply(overlay,settings);hud.render(144,settings,25);
    }
    for(const name of ['fps-unit','ping-prefix','ping-unit']) {
      assert.equal(label(popup,name).getAttribute('aria-hidden'),'true');
      assert.equal(label(popup,name).style.gridTemplateColumns,'0fr');
    }
    assert.equal(visibleText(metric(popup,'fps')),'144');assert.equal(visibleText(metric(popup,'ping')),'25');
    assert.equal(value(popup,'fps'),fpsValue);assert.equal(value(popup,'ping'),pingValue);
    assert.equal(calls.length,nativeBefore);
  } finally {hud.close();await settle();}
});
