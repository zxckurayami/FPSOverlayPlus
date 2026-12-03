import { chromium } from 'playwright-core';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates = [process.env.FPS_TEST_BROWSER, path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe')].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch {} }
if (!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable');
const base = process.env.FPS_TEST_URL ?? 'http://127.0.0.1:4173';
const artifactDirectory = process.env.FPS_HUD_PRESENTATION_ARTIFACT_DIR ?? 'artifacts/hud-presentation';
await mkdir(artifactDirectory, {recursive:true});
const browser = await chromium.launch({ executablePath, headless: true });
const allResults = [];
try {
  for (const deviceScaleFactor of [1, 1.25, 2]) for (const reducedMotion of ['no-preference', 'reduce']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor, reducedMotion });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/preview/`);
    await page.route('**/assets/fonts/*.woff2', (route) => route.abort());
    const results = await page.evaluate(async () => {
      const { SteamHud } = await import('/frontend/runtime/hud.ts');
      const { defaults } = await import('/frontend/config.ts');
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const rect = (element) => { const r = element.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const results = [];
      for (const pausedFrames of [false, true]) {
        const surfaces = [];
        const originalOpen = window.open;
        let nativeSequence = 0;
        window.open = (_url, name, featureString) => {
          const features = Object.fromEntries(featureString.split(',').map((part) => part.split('=')));
          const iframe = document.createElement('iframe');
          const dpi = devicePixelRatio;
          iframe.style.cssText = `position:fixed;border:0;left:${Number(features.left)/dpi}px;top:${Number(features.top)/dpi}px;width:${Number(features.width)/dpi}px;height:${Number(features.height)/dpi}px`;
          document.body.append(iframe);
          const popup = iframe.contentWindow;
          const surface = {iframe,popup,name,features,calls:[],samples:[],nativeAlpha:1,closed:false,pinned:true,id:++nativeSequence};
          surfaces.push(surface);
          const record = (type, value) => surface.calls.push({type,value,time:performance.now(),bounds:rect(iframe)});
          surface.record = record;
          popup.SteamClient = {Overlay:{
            SetWindowPinned(value) {surface.pinned=value;record('pin',value);},
            SetWindowAlpha(value) {surface.nativeAlpha=value;record('alpha',value);},
          }};
          if (pausedFrames) {popup.requestAnimationFrame=() => 0;popup.cancelAnimationFrame=() => {};}
          popup.close = () => {surface.closed=true;record('close',true);iframe.style.visibility='hidden';};
          // Native delivery is deliberately late. If initial popup geometry is
          // wrong, MoveTo visibly slides the window for 160 ms after 90 ms.
          // A DOM opacity fade must never expose that native movement.
          void (async () => {
            await frame();await frame();
            popup.SteamClient.Window = {
              SetMinSize() {},SetKeyFocus(value) {record('focus',value);},
              GetWindowDimensions() {record('dimensions',true);const r=rect(iframe);return {x:r.x*dpi,y:r.y*dpi,width:r.width*dpi,height:r.height*dpi};},
              ResizeTo(width,height) {
                record('resize',{width,height});
                setTimeout(() => {
                  if (surface.closed) return;
                  iframe.style.width=`${width/dpi}px`;iframe.style.height=`${height/dpi}px`;
                  record('resize-delivered',true);
                },90);
              },
              MoveTo(x,y) {
                record('move',{x,y});
                const before=rect(iframe),left=x/dpi,top=y/dpi;
                if (Math.abs(before.x-left)<0.1 && Math.abs(before.y-top)<0.1) {record('move-delivered',true);return;}
                setTimeout(() => {
                  if (surface.closed) return;
                  const motion=iframe.animate([{left:`${before.x}px`,top:`${before.y}px`},{left:`${left}px`,top:`${top}px`}],{duration:160,fill:'forwards',easing:'linear'});
                  void motion.finished.then(() => {iframe.style.left=`${left}px`;iframe.style.top=`${top}px`;motion.cancel();record('move-delivered',true);});
                },90);
              },
            };
          })();
          return popup;
        };
        const sample = (surface,stage) => {
          const doc=surface.popup.document,content=doc.querySelector('[data-hud-content]');
          const css=(element) => element ? surface.popup.getComputedStyle(element) : undefined;
          const opacity=surface.closed?0:surface.nativeAlpha * Number(css(doc.documentElement)?.opacity??1) * Number(css(doc.body)?.opacity??1) * Number(css(content)?.opacity??1);
          const animationProperties = doc.getAnimations().flatMap((animation) => animation.effect?.getKeyframes?.()??[])
            .flatMap((keyframe) => Object.keys(keyframe)).filter((key) => !['offset','computedOffset','easing','composite'].includes(key));
          const value={stage,time:performance.now(),opacity,closed:surface.closed,bounds:rect(surface.iframe),content:content?rect(content):undefined,
            transform:css(content)?.transform,animationProperties:[...new Set(animationProperties)],fps:doc.querySelector('[data-metric="fps"]')?.textContent};
          surface.samples.push(value);return value;
        };
        const sampleAnimation = (surface,stage) => {
          const animation=surface.popup.document.getAnimations().find((candidate) => candidate.effect?.target?.hasAttribute('data-hud-content'));
          if(!animation) return;
          // Use the real compositor animation and computed styles, while
          // choosing its timeline positions deterministically. Busy machines
          // can skip an entire 140 ms fade between two requestAnimationFrames.
          animation.pause();
          const duration=Number(animation.effect.getTiming().duration);
          for(const progress of [0,0.25,0.5,0.75,1]) {animation.currentTime=duration*progress;sample(surface,stage);}
          animation.currentTime=0;animation.play();
        };
        const observe = async (stage,duration) => {
          const until=performance.now()+duration;
          do {for(const surface of surfaces) sample(surface,stage);await frame();} while(performance.now()<until);
          for(const surface of surfaces) sample(surface,stage);
        };
        const waitFor = async (predicate,stage,timeout=1000) => {
          const deadline=performance.now()+timeout;
          while(!predicate() && performance.now()<deadline) await observe(stage,16);
          if(!predicate()) throw new Error(`Timed out: ${stage}`);
        };
        const hud=new SteamHud();
        const info={appID:730,unPID:456,nBrowserID:42,eBrowserType:0,nScreenWidth:1280,nScreenHeight:720};
        const settings={...defaults,corner:'bottom-right',showFps:true,pingEnabled:true,fontFamily:'JetBrains Mono',pingFontFamily:'Roboto Mono'};
        try {
          let opened=false,openError;
          const opening=hud.open(info,settings).then(() => {opened=true;sampleAnimation(surfaces[0],'controlled-show');},(error) => {openError=error.message;});
          await waitFor(() => opened&&surfaces[0]&&sample(surfaces[0],'show').opacity>=0.99,'show',1500);
          await observe('show',200);await opening;
          if(openError) throw new Error(openError);
          const first=surfaces[0];
          const waitingVisible=first.popup.document.querySelector('[data-metric="fps"]')?.textContent==='— FPS';
          const checkGeometry = (surface) => [...surface.popup.document.querySelectorAll('[data-metric]')].every((element) => {
            const r=element.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=-0.5&&r.top>=-0.5&&r.right<=surface.popup.innerWidth+0.5&&r.bottom<=surface.popup.innerHeight+0.5;
          });
          const geometryFit=checkGeometry(first);
          const beforeSamples=first.calls.filter((call) => ['resize','move'].includes(call.type)).length;
          hud.render(144,settings,25);hud.render(120,settings,30);
          const noGeometryForSamples=first.calls.filter((call) => ['resize','move'].includes(call.type)).length===beforeSamples;
          const closeAt=performance.now();hud.close();sampleAnimation(first,'controlled-hide');await observe('hide',320);
          const hideClosed=first.closed;
          const closeDelay=(first.calls.find((call) => call.type==='close')?.time??Infinity)-closeAt;

          // Interrupt a reveal with a hide, then open another surface while
          // the old fade owns its cleanup. Its callbacks must not flash, close
          // or unpin the replacement surface.
          const previousCount=surfaces.length;
          const interrupted=hud.open(info,settings).catch(() => undefined);
          await waitFor(() => surfaces.length>previousCount,'rapid-preparing');
          const old=surfaces.at(-1);
          await waitFor(() => sample(old,'rapid-show').opacity>0.04,'rapid-show');
          const beforeCancel=sample(old,'rapid-before-close').opacity;
          hud.close();
          const replacementCount=surfaces.length;
          const replacementOpening=hud.open(info,settings);
          await waitFor(() => surfaces.length>replacementCount,'rapid-replacement');
          const replacement=surfaces.at(-1);
          await replacementOpening;
          await waitFor(() => sample(replacement,'rapid-replacement').opacity>=0.99,'rapid-replacement',1500);
          await observe('rapid-replacement',100);await interrupted;
          const rapidSafe=old.closed&&!replacement.closed&&replacement.pinned&&sample(replacement,'rapid-complete').opacity>0.99;
          const cancelledNoFlash=old.samples.filter((value) => value.stage==='rapid-replacement').every((value) => value.opacity<=beforeCancel+0.03);
          const uniqueNames=new Set(surfaces.map((surface) => surface.name)).size===surfaces.length;
          hud.close();await observe('final-hide',320);
          results.push({pausedFrames,reduced,opened,waitingVisible,geometryFit,noGeometryForSamples,hideClosed,closeDelay,rapidSafe,cancelledNoFlash,uniqueNames,
            surfaces:surfaces.map(({id,name,features,calls,samples,closed}) => ({id,name,features,calls,samples,closed})),compat:first.popup.document.compatMode});
        } finally {hud.close();window.open=originalOpen;for(const surface of surfaces)surface.iframe.remove();}
      }
      return results;
    });
    assert.deepEqual(errors, [], 'Presentation must not produce unhandled browser errors');
    allResults.push(...results.map((result) => ({deviceScaleFactor,reducedMotion,...result})));
    for(const result of results) {
      const detail=JSON.stringify({deviceScaleFactor,reducedMotion,pausedFrames:result.pausedFrames});
      const first=result.surfaces[0];
      const show=first.samples.filter((value) => value.stage==='show');
      const hide=first.samples.filter((value) => value.stage==='hide');
      const controlledShow=first.samples.filter((value) => value.stage==='controlled-show');
      const controlledHide=first.samples.filter((value) => value.stage==='controlled-hide');
      const intermediate=(samples) => samples.filter((value) => value.opacity>0.02&&value.opacity<0.98);
      assert.equal(result.compat,'CSS1Compat',detail);
      assert.ok(show.some((value) => value.opacity<=0.001),'Reveal must start transparent: '+detail);
      assert.ok(show.some((value) => value.opacity>=0.99),'Reveal must finish fully visible: '+detail);
      assert.equal(result.waitingVisible,true,detail);assert.equal(result.geometryFit,true,detail);
      assert.equal(result.noGeometryForSamples,true,detail);
      assert.equal(result.hideClosed,true,detail);assert.ok(result.closeDelay<400,'Retired surfaces require bounded cleanup: '+detail);
      assert.equal(result.rapidSafe,true,detail);assert.equal(result.cancelledNoFlash,true,detail);assert.equal(result.uniqueNames,true,detail);
      if(reducedMotion==='reduce') {
        assert.equal(intermediate(show).length,0,'Reduced motion must reveal without animation: '+detail);
        assert.equal(intermediate(hide).length,0,'Reduced motion must close without animation: '+detail);
      } else {
        assert.ok(new Set(intermediate(controlledShow).map((value) => value.opacity)).size>=2,'Reveal needs distinct engine-computed intermediate opacity values: '+detail);
        assert.ok(new Set(intermediate(controlledHide).map((value) => value.opacity)).size>=2,'Hide needs distinct engine-computed intermediate opacity values: '+detail);
        assert.ok(controlledShow[0].opacity<=0.001&&controlledShow.at(-1).opacity>=0.99,'Reveal must interpolate from transparent to visible: '+detail);
        assert.ok(controlledHide[0].opacity>=0.99&&controlledHide.at(-1).opacity<=0.001,'Hide must interpolate from visible to transparent: '+detail);
      }
      for(const surface of result.surfaces) {
        const visible=surface.samples.filter((value) => !value.closed&&value.opacity>0.001);
        if(!visible.length) continue;
        const initial=visible[0];
        for(const value of visible) {
          for(const key of ['x','y','width','height']) assert.ok(Math.abs(value.bounds[key]-initial.bounds[key])<=0.51,`Visible native bounds changed (${key}); a fade must not slide: ${detail}`);
          assert.ok(value.animationProperties.every((key) => key==='opacity'),'HUD animation may change opacity only: '+detail);
        }
        for(const stage of new Set(visible.map((value) => value.stage))) {
          const stageSamples=visible.filter((value) => value.stage===stage&&value.content);
          const before=stageSamples[0];
          for(const value of stageSamples) for(const key of ['x','y','width','height']) {
            assert.ok(Math.abs(value.content[key]-before.content[key])<=0.51,`Visible content bounds changed during ${stage} (${key}): ${detail}`);
          }
        }
        const nativeAlphaCalls=surface.calls.filter((call) => call.type==='alpha');
        assert.ok(nativeAlphaCalls.length<=4,'Opacity animation must not send native IPC each frame: '+detail);
        assert.ok(surface.calls.filter((call) => call.type==='dimensions').length<=8,'Native position checks must stay bounded to initial layout: '+detail);
        assert.equal(surface.calls.filter((call) => ['resize','move'].includes(call.type)&&call.time>=initial.time).length,0,'Visible fades must not request native geometry changes: '+detail);
        assert.ok(surface.calls.filter((call) => call.type==='pin'&&call.value===false).length<=1,'Retired popup cleanup must run once: '+detail);
        assert.ok(!surface.calls.some((call) => call.type==='focus'&&call.value),'HUD must never take game focus: '+detail);
      }
    }
    await context.close();
  }
  console.log(`HUD presentation passed ${allResults.length} real Chromium cases: sampled opacity-only show/hide, constant native bounds under delayed sliding MoveTo, rapid cancellation/reopen, late SDK, font fallback, paused frames, 100/125/200% DPI and reduced motion.`);
} finally {
  await writeFile(path.join(artifactDirectory,'samples.json'),JSON.stringify(allResults,null,2));
  await browser.close();
}
