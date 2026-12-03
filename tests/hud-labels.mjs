import {chromium} from 'playwright-core';
import {access,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates=[process.env.FPS_TEST_BROWSER,path.join(process.env.LOCALAPPDATA??'','ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe')].filter(Boolean);
let executablePath;
for(const candidate of candidates) {try {await access(candidate);executablePath=candidate;break;} catch {}}
if(!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable');
const base=process.env.FPS_TEST_URL??'http://127.0.0.1:4173';
const artifactDirectory=process.env.FPS_HUD_LABEL_ARTIFACT_DIR??'artifacts/hud-labels';
await mkdir(artifactDirectory,{recursive:true});
const browser=await chromium.launch({executablePath,headless:true});
const results=[];
const smoke=process.env.FPS_LABEL_SMOKE==='1';
try {
  for(const deviceScaleFactor of smoke?[1]:[1,1.25,2]) for(const reducedMotion of smoke?['no-preference']:['no-preference','reduce']) {
    const context=await browser.newContext({viewport:{width:1600,height:1000},deviceScaleFactor,reducedMotion});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',(error) => errors.push(error.message));
    await page.goto(`${base}/preview/`);
    const cases=await page.evaluate(async ({smoke}) => {
      const {SteamHud}=await import('/frontend/runtime/hud.ts');
      const {defaults}=await import('/frontend/config.ts');
      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      const settle=async () => {for(let i=0;i<6;i++) await Promise.resolve();};
      const frame=() => new Promise((resolve) => requestAnimationFrame(resolve));
      const box=(element) => {const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
      const opacity=(element,popup) => {let value=1;for(let node=element;node?.nodeType===1;node=node.parentElement)value*=Number(popup.getComputedStyle(node).opacity);return value;};
      const cases=[];
      const configurations=[];
      for(const language of ['en','ru']) for(const pingLayout of ['above','below','inline']) for(const corner of ['top-left','top-right','bottom-left','bottom-right']) configurations.push({language,pingLayout,corner,small:false});
      for(const corner of ['top-left','top-right','bottom-left','bottom-right']) configurations.push({language:'ru',pingLayout:'inline',corner,small:true});
      for(const configuration of smoke?configurations.slice(0,1):configurations) {
        const {language,pingLayout,corner,small}=configuration;
        const calls=[],failures=[],transitions=[];
        let iframe,popup;
        const originalOpen=window.open;
        window.open=(_url,_name,featureString) => {
          const features=Object.fromEntries(featureString.split(',').map((part) => part.split('=')));
          iframe=document.createElement('iframe');
          const dpi=devicePixelRatio;
          iframe.style.cssText=`position:fixed;border:0;left:${Number(features.left)/dpi}px;top:${Number(features.top)/dpi}px;width:${Number(features.width)/dpi}px;height:${Number(features.height)/dpi}px`;
          document.body.append(iframe);popup=iframe.contentWindow;
          popup.SteamClient={Overlay:{SetWindowPinned(value){calls.push(['pin',value]);},SetWindowAlpha(value){calls.push(['alpha',value]);}},Window:{
            SetMinSize(){calls.push(['min-size']);},SetKeyFocus(value){calls.push(['focus',value]);},
            ResizeTo(width,height){calls.push(['resize',width,height]);iframe.style.width=`${width/dpi}px`;iframe.style.height=`${height/dpi}px`;},
            MoveTo(x,y){calls.push(['move',x,y]);iframe.style.left=`${x/dpi}px`;iframe.style.top=`${y/dpi}px`;},
            GetWindowDimensions(){calls.push(['dimensions']);const r=box(iframe);return Promise.resolve({x:r.x*dpi,y:r.y*dpi,width:r.width*dpi,height:r.height*dpi});},
          }};
          popup.close=() => {iframe.style.visibility='hidden';};return popup;
        };
        const hud=new SteamHud();
        const info={appID:730,unPID:456,nBrowserID:42,eBrowserType:0,nScreenWidth:small?320:1280,nScreenHeight:small?240:720};
        let settings={...defaults,language,pingLayout,corner,pingEnabled:true,showUnit:true,pingShowLabel:true,pingShowUnit:true,
          backgroundEnabled:true,opacity:0.85,pingOpacity:0.65,...(small?{fontSize:64,pingFontSize:64,paddingX:24,paddingY:20}:{} )};
        const check=(condition,message) => {if(!condition) failures.push(message);};
        const part=(name) => popup.document.querySelector(`[data-label="${name}"]`);
        const animations=() => popup.document.getAnimations().filter((animation) => animation.effect?.target?.hasAttribute('data-label'));
        const snapshot=(name) => {
          const label=part(name),metric=label.closest('[data-metric]'),doc=popup.document;
          const fps=doc.querySelector('[data-value="fps"]'),ping=doc.querySelector('[data-value="ping"]');
          const labels=Object.fromEntries(['fps-unit','ping-prefix','ping-unit'].map((key) => [key,{width:box(part(key)).width,opacity:Number(popup.getComputedStyle(part(key)).opacity),hidden:part(key).getAttribute('aria-hidden')}]));
          const visibleNodes=[...doc.querySelectorAll('[data-metric],[data-value]')];
          check(visibleNodes.every((node) => {const r=box(node);return r.x>=-0.6&&r.y>=-0.6&&r.right<=popup.innerWidth+0.6&&r.bottom<=popup.innerHeight+0.6;}),`clipping at ${name}`);
          return {labels,metricWidth:box(metric).width,bounds:box(iframe),fps:fps.textContent,ping:ping.textContent,fpsOpacity:opacity(fps,popup),pingOpacity:opacity(ping,popup)};
        };
        const finishAll=async () => {
          for(const animation of popup.document.getAnimations()) {try {animation.finish();} catch {} }
          await settle();
          for(const animation of popup.document.getAnimations()) if(animation.playState==='finished') {try {animation.cancel();} catch {} }
        };
        try {
          await hud.open(info,settings);await finishAll();hud.render(144,settings,25);
          const doc=popup.document,fpsNode=doc.querySelector('[data-value="fps"]'),pingNode=doc.querySelector('[data-value="ping"]');
          await frame();
          check(part('ping-prefix').textContent===(language==='ru'?'Пинг ':'Ping '),'localized prefix');
          check(part('ping-unit').textContent===(language==='ru'?' мс':' ms'),'localized unit');
          const boundsBefore=box(iframe),nativeBefore=calls.length;
          for(const [flag,name] of [['showUnit','fps-unit'],['pingShowLabel','ping-prefix'],['pingShowUnit','ping-unit']]) {
            for(const enabled of [false,true]) {
              const before=snapshot(name);
              settings={...settings,[flag]:enabled};hud.apply(info,settings);
              snapshot(name); // Flush the CSS before inspecting real transitions.
              const active=animations(),callsAfterApply=calls.length;
              const targetNames=new Set(active.map((animation) => animation.effect.target.getAttribute('data-label')));
              check(reduced?active.length===0:active.length>=2,`${name}: ${reduced?'unexpected reduced-motion animation':'missing opacity/collapse transitions'}`);
              check([...targetNames].every((target) => target===name),`${name}: unrelated label animated`);
              const samples=[];
              for(const animation of active) animation.pause();
              for(const progress of [0,0.25,0.5,0.75,1]) {
                for(const animation of active) animation.currentTime=Number(animation.effect.getTiming().duration)*progress;
                samples.push(snapshot(name));
              }
              const from=samples[0],to=samples.at(-1),target=to.labels[name];
              check(target.hidden===String(!enabled),`${name}: accessibility state`);
              check(enabled?target.width>0.5:target.width<=0.5,`${name}: label space did not ${enabled?'expand':'collapse'} (${target.width})`);
              check(Math.abs(target.opacity-(enabled?1:0))<0.02,`${name}: final opacity`);
              if(!reduced) {
                const widths=samples.map((sample) => sample.labels[name].width),opacities=samples.map((sample) => sample.labels[name].opacity);
                check(new Set(widths.map((width) => width.toFixed(3))).size>=3,`${name}: collapse jumped rather than interpolated`);
                check(new Set(opacities.map((value) => value.toFixed(3))).size>=3,`${name}: opacity jumped rather than interpolated`);
                check(samples.slice(1,-1).every((sample) => {const width=sample.labels[name].width;return width>Math.min(widths[0],widths.at(-1))+0.01&&width<Math.max(widths[0],widths.at(-1))-0.01;}),`${name}: intermediate width outside endpoints`);
              }
              check(samples.every((sample) => sample.fps==='144'&&sample.ping==='25'),'label animation changed numeric text');
              check(samples.every((sample) => Math.abs(sample.fpsOpacity-before.fpsOpacity)<0.01&&Math.abs(sample.pingOpacity-before.pingOpacity)<0.01),'label toggle faded the numbers');
              check(samples.every((sample) => ['x','y','width','height'].every((key) => Math.abs(sample.bounds[key]-boundsBefore[key])<0.6)),'label toggle moved the native window');
              check(calls.length===callsAfterApply,'native IPC during transition samples');
              for(const other of ['fps-unit','ping-prefix','ping-unit'].filter((key) => key!==name)) check(samples.every((sample) => Math.abs(sample.labels[other].opacity-before.labels[other].opacity)<0.01&&Math.abs(sample.labels[other].width-before.labels[other].width)<0.6),`${name}: changed ${other}`);
              transitions.push({flag,name,enabled,samples});
              await finishAll();
            }
          }
          // Reverse a transition at an actual engine-computed midpoint.
          settings={...settings,showUnit:false,pingShowLabel:false,pingShowUnit:false};hud.apply(info,settings);snapshot('fps-unit');
          const hiding=animations();
          for(const animation of hiding) {animation.pause();animation.currentTime=Number(animation.effect.getTiming().duration)*0.5;}
          const midpoint=snapshot('fps-unit');
          settings={...settings,showUnit:true,pingShowLabel:true,pingShowUnit:true};hud.apply(info,settings);
          const reversing=snapshot('fps-unit');
          if(!reduced) for(const name of ['fps-unit','ping-prefix','ping-unit']) check(Math.abs(reversing.labels[name].width-midpoint.labels[name].width)<0.7&&Math.abs(reversing.labels[name].opacity-midpoint.labels[name].opacity)<0.03,`${name}: rapid reverse flashed/jumped`);
          await finishAll();
          const final=snapshot('fps-unit');
          check(Object.values(final.labels).every((label) => label.width>0.5&&label.opacity>0.99&&label.hidden==='false'),'rapid reverse lost final enabled state');
          const liveCalls=calls.length;
          for(let sample=0;sample<40;sample++) hud.render(200+sample,settings,30+sample);
          snapshot('fps-unit');
          check(animations().filter((animation) => animation.playState!=='finished').length===0,'numeric updates created label animations');
          check(calls.length===liveCalls,'numeric updates sent native IPC');
          check(doc.querySelector('[data-value="fps"]')===fpsNode&&doc.querySelector('[data-value="ping"]')===pingNode,'numeric nodes were replaced');
          check(fpsNode.textContent==='239'&&pingNode.textContent==='69','numeric values did not update');
          check(calls.slice(nativeBefore).every((call) => call[0]==='min-size'),'label toggles sent native position/size/alpha calls');
          cases.push({...configuration,reduced,failures,transitions,midpoint,reversing,final,calls:calls.slice(nativeBefore)});
        } finally {hud.close();if(popup) await finishAll();window.open=originalOpen;iframe?.remove();}
      }
      return cases;
    },{smoke});
    assert.deepEqual(errors,[],'Label transitions must not produce browser errors');
    results.push(...cases.map((result) => ({deviceScaleFactor,reducedMotion,...result})));
    for(const result of cases) assert.deepEqual(result.failures,[],JSON.stringify({deviceScaleFactor,reducedMotion,language:result.language,layout:result.pingLayout,corner:result.corner,small:result.small}));
    await context.close();
  }
  console.log(`HUD label transitions passed ${results.length} real Chromium cases: independent FPS/ping labels, engine-sampled opacity and collapse, rapid reversals, EN/RU, three layouts, all corners, 100/125/200% DPI, small screens, reduced motion and no numeric-update IPC.`);
} finally {await writeFile(path.join(artifactDirectory,'samples.json'),JSON.stringify(results,null,2));await browser.close();}
