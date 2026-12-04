// Keep the established UI verification entry point on the complete bilingual suite.
import './i18n-ui.mjs';
import { chromium } from 'playwright-core';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates = [process.env.FPS_TEST_BROWSER,
  path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe'),
].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch { /* next */ } }
if (!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable for UI checks');
const artifacts = process.env.FPS_METRIC_UI_ARTIFACT_DIR || 'artifacts/metric-status-ui';
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const metricPage = await browser.newPage({ viewport: { width: 1180, height: 860 } });
const errors = [], external = [];
metricPage.on('pageerror', (error) => errors.push(error.message));
metricPage.on('request', (request) => {
  if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4173/')) external.push(request.url());
});

// Supply controller snapshots only by intercepting the development preview's
// entry module. Production files expose no test globals, routes or QA methods.
async function showMetricState(language, fpsStatus, settings = {}, snapshotPatch = {}) {
  const unavailable = fpsStatus === 'error';
  const initial = {
    settings: { language, enabled: true, showFps: true, pingEnabled: true, ...settings },
    phase: unavailable ? 'error' : fpsStatus === 'waiting' ? 'collecting' : 'live',
    message: '', messageKey: unavailable ? 'status.permissionDenied' : fpsStatus === 'waiting' ? 'status.collecting' : 'status.live',
    fps: { status: fpsStatus, ...(unavailable ? { messageKey: 'status.permissionDenied' } : fpsStatus === 'live' ? { value: 144 } : {}) },
    ping: { status: 'live', value: 35.4 }, saving: false,
    game: { appId: 730, name: 'Counter-Strike 2', pid: 1234 },
    ...snapshotPatch,
  };
  await metricPage.unroute('**/preview/main.tsx*');
  await metricPage.route('**/preview/main.tsx*', (route) => route.fulfill({ contentType: 'application/javascript', body: `
    import ReactDOMClient from '/node_modules/.vite/deps/react-dom_client.js';
    import React from '/node_modules/.vite/deps/react.js';
    import { SettingsPage } from '/frontend/settings/SettingsPage.tsx';
    import { defaults, normalize } from '/frontend/config.ts';
    let snapshot = ${JSON.stringify(initial)};
    snapshot.settings = normalize({ ...defaults, ...snapshot.settings });
    document.documentElement.lang = snapshot.settings.language;
    const listeners = new Set();
    const controller = {
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      getSnapshot: () => snapshot,
      update(patch) {
        snapshot = { ...snapshot, settings: normalize({ ...snapshot.settings, ...patch }) };
        document.documentElement.lang = snapshot.settings.language;
        for (const listener of listeners) listener();
      },
      retry() {},
      setupAccess() {
        snapshot = { ...snapshot, access: { ...snapshot.access, busy: true, setupState: 'prompting' }, messageKey: 'status.permissionSetupRunning' };
        for (const listener of listeners) listener();
      },
    };
    ReactDOMClient.createRoot(document.getElementById('root')).render(React.createElement(SettingsPage, { controller }));
  ` }));
  await metricPage.goto('http://127.0.0.1:4173/preview/');
  await metricPage.locator('.fps-metric-status').waitFor();
}

async function verifyPermissionStatus(language, scenario) {
  const native = { state:'setupRequired', tokenHasGroup:false, isGroupMember:false, elevated:false,
    error:0, setupError:0, autoAttempted:true, setupState:'idle', busy:false, applicable:true };
  const cases = {
    required: {key:'status.permissionSetupRequired', access:native, button:true},
    prompting: {key:'status.permissionSetupRunning', access:{...native,busy:true,setupState:'prompting'}, button:true, disabled:true},
    cancelled: {key:'status.permissionSetupCancelled', access:{...native,setupState:'cancelled',setupError:1223}, button:true},
    failed: {key:'status.permissionSetupFailed', access:{...native,setupState:'failed',setupError:5}, button:true},
    restart: {key:'status.permissionRestartRequired', access:{...native,state:'restartRequired',isGroupMember:true,setupState:'complete'}},
    ready: {key:'status.permissionDenied', access:{...native,state:'ready',isGroupMember:true,tokenHasGroup:true}},
    unknown: {key:'status.permissionCheckFailed', access:{...native,state:'unknown'}},
    process: {key:'status.processDenied', access:{...native,applicable:false}, stage:'process'},
    loader: {key:'status.nativeLoadFailed', detail:'LoadLibraryW failed: Windows 126. Component path: C:\\FPS Overlay+\\native\\fps_overlay.dll'},
  };
  const fixture = cases[scenario];
  const args = {code:5,stage:fixture.stage ?? 'etw',...(fixture.detail ? {detail:fixture.detail} : {})};
  await showMetricState(language, 'error', {}, {messageKey:fixture.key,messageArgs:args,
    fps:{status:'error',messageKey:fixture.key,messageArgs:args},access:fixture.access});
  const panel = metricPage.locator('.fps-controls > .fps-runtime');
  const primary = await panel.locator('p').innerText();
  assert.doesNotMatch(primary, /\b(?:code|код|Windows 5|ETW|Performance Log Users|S-1-5-21|LoadLibraryW)\b/i,
    `${language} ${scenario}: technical diagnostics belong in collapsed details`);
  assert.equal(await panel.locator('.fps-metric-status > div').nth(1).locator('dd').innerText(), language === 'ru' ? 'Задержка из игры доступна · 35 мс' : 'Game latency is available · 35 ms');
  const setup = panel.getByRole('button', {name:language === 'ru' ? (fixture.disabled ? 'Настройка…' : 'Настроить доступ') : (fixture.disabled ? 'Setting up…' : 'Set up access'),exact:true});
  assert.equal(await setup.count(), fixture.button ? 1 : 0, `${language} ${scenario}: setup action is specific to missing access`);
  if (fixture.button) assert.equal(await setup.isEnabled(), !fixture.disabled);
  if (scenario === 'restart') {
    assert.equal(primary, language === 'ru' ? 'Перезагрузите устройство перед использованием счётчика FPS.' : 'Restart your device before using the FPS counter.');
    assert.equal(await panel.getByRole('button').count(), 0, 'A known old Windows token needs a restart, not another setup prompt');
  } else if (scenario === 'process') assert.doesNotMatch(primary, /перезагруз|restart your device|настроить доступ|set up access/i);
  const details = panel.locator('details');
  assert.equal(await details.getAttribute('open'), null);
  assert.equal(await details.locator('dd').first().isVisible(), false, 'Technical fields start collapsed');
  if (['restart','required'].includes(scenario)) {
    await metricPage.setViewportSize({width:310,height:860});
    await metricPage.screenshot({path:path.join(artifacts,`access-${scenario}-${language}-310-collapsed.png`),fullPage:true});
  }
  await details.locator('summary').focus();
  await metricPage.keyboard.press('Enter');
  assert.equal(await details.getAttribute('open'), '');
  assert.equal(await details.locator('dd').first().innerText(), fixture.access?.setupError ? String(fixture.access.setupError) : '5');
  if (fixture.detail) assert.equal(await details.locator('dd').last().innerText(), fixture.detail);
  for (const width of [310,375,768,1180]) {
    await metricPage.setViewportSize({width,height:860});
    const layout = await panel.evaluate((element) => {
      const bounds=element.getBoundingClientRect();
      return {overflow:document.documentElement.scrollWidth > innerWidth,
        clipped:[...element.querySelectorAll('p,button,summary,dt,dd')].some((child) => {
          const r=child.getBoundingClientRect();
          return child.scrollWidth > child.clientWidth+1 || r.left < bounds.left || r.right > bounds.right+.5;
        })};
    });
    assert.equal(layout.overflow,false,`${language} ${scenario} ${width}px has no page overflow`);
    assert.equal(layout.clipped,false,`${language} ${scenario} ${width}px instructions, actions and expanded details stay readable`);
    if (width === 310 && ['restart','required','process','loader'].includes(scenario)) await metricPage.screenshot({path:path.join(artifacts,`access-${scenario}-${language}-310.png`),fullPage:true});
  }
  if (fixture.button && !fixture.disabled) {
    await setup.click();
    assert.equal(await panel.getByRole('button',{name:language === 'ru' ? 'Настройка…' : 'Setting up…',exact:true}).isDisabled(),true);
    assert.equal(await panel.locator('p').innerText(),language === 'ru' ? 'Настраиваем доступ к FPS… Подтвердите запрос Windows.' : 'Setting up FPS access… Confirm the Windows prompt.');
  }
}

async function verifySettingsMotion(language, reducedMotion) {
  await metricPage.emulateMedia({ reducedMotion });
  await showMetricState(language, 'live');
  const toggle = metricPage.getByRole('switch', { name: language === 'ru' ? 'Включить оверлей' : 'Enable overlay', exact: true });
  const toggleMotion = await toggle.evaluate((element) => {
    const style = getComputedStyle(element), thumb = getComputedStyle(element, '::before');
    return { properties: style.transitionProperty, duration: style.transitionDuration,
      thumbProperties: thumb.transitionProperty, thumbDuration: thumb.transitionDuration, thumbLeft: thumb.left };
  });
  assert.equal(toggleMotion.thumbLeft, '3px', 'Switch motion must keep a fixed layout position');
  if (reducedMotion === 'reduce') {
    assert.equal(toggleMotion.duration, '0s');
    assert.equal(toggleMotion.thumbDuration, '0s', 'Reduced motion must include pseudo-elements');
  } else {
    assert.ok(toggleMotion.duration.split(',').every((value) => value.trim() === '0.12s'));
    assert.ok(toggleMotion.thumbProperties.includes('transform') && !toggleMotion.thumbProperties.includes('left'));
    assert.ok(!toggleMotion.properties.includes('all') && !toggleMotion.properties.includes('transform'));
  }
  await toggle.uncheck();
  assert.equal(await toggle.isChecked(), false, 'Visual transitions must not delay a control change');
  await toggle.focus();
  await metricPage.keyboard.press('Tab');
  await metricPage.keyboard.press('Shift+Tab');
  assert.equal(await toggle.evaluate((element) => getComputedStyle(element).outlineStyle), 'solid', 'Keyboard focus stays immediately visible');
  const refresh = metricPage.getByRole('combobox', { name: language === 'ru' ? 'Обновление цифр' : 'Update interval', exact: true });
  for (const width of [310, 375]) {
    await metricPage.setViewportSize({ width, height: 860 });
    await refresh.click();
    const list = metricPage.getByRole('listbox');
    const motion = await list.evaluate((element) => {
      const style = getComputedStyle(element);
      const animations = element.getAnimations();
      const geometry = () => { const r = element.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
      const samples = [];
      for (const animation of animations) {
        animation.pause();
        for (const time of [0, 60, 120]) { animation.currentTime = time; samples.push(geometry()); }
      }
      return { name: style.animationName, transform: style.transform, placed: element.classList.contains('fps-select-list-placed'),
        keyframeProperties: animations.flatMap((animation) => animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame))), samples };
    });
    assert.equal(motion.placed, true, 'Listbox entry must wait for valid placement');
    assert.equal(motion.transform, 'none', 'Opening a listbox must not slide or scale it');
    if (reducedMotion === 'reduce') assert.equal(motion.name, 'none');
    else {
      assert.equal(motion.name, 'fps-select-appear');
      assert.ok(motion.keyframeProperties.includes('opacity'));
      assert.equal(motion.keyframeProperties.some((property) => ['transform', 'left', 'top', 'height', 'width'].includes(property)), false);
      for (const sample of motion.samples) assert.deepEqual(sample, motion.samples[0], 'Fade progress must leave anchored listbox geometry unchanged');
    }
    await metricPage.keyboard.press('Escape');
    assert.equal(await metricPage.getByRole('listbox').count(), 0, 'Escape closes the menu immediately during a fade');
    assert.equal(await refresh.evaluate((element) => element === document.activeElement), true);
  }
}

async function verifyPreviewLabelParts(language, pingLayout, reducedMotion) {
  await metricPage.emulateMedia({ reducedMotion });
  await metricPage.setViewportSize({ width: 375, height: 860 });
  await showMetricState(language, 'live', { pingLayout, pingShowLabel: true, pingShowUnit: true, showUnit: true, backgroundEnabled: true });
  const parts = [
    { part: 'fps-unit', section: language === 'ru' ? 'Основные' : 'General', label: language === 'ru' ? 'Показывать подпись FPS' : 'Show FPS label', text: ' FPS' },
    { part: 'ping-prefix', section: language === 'ru' ? 'Пинг' : 'Ping', label: language === 'ru' ? 'Показывать подпись «Пинг»' : 'Show Ping label', text: language === 'ru' ? 'Пинг ' : 'Ping ' },
    { part: 'ping-unit', section: language === 'ru' ? 'Пинг' : 'Ping', label: language === 'ru' ? 'Показывать единицу задержки' : 'Show latency unit', text: language === 'ru' ? ' мс' : ' ms' },
  ];
  const openSection = async (name) => {
    await metricPage.getByRole('button', { name, exact: true }).click();
    await metricPage.getByRole('heading', { name, exact: true }).waitFor();
  };
  for (const { part, section, label, text } of parts) {
    await openSection(section);
    const input = metricPage.getByRole('switch', { name: label, exact: true });
    const result = await metricPage.evaluate(async ({ partName, inputId }) => {
      const element = document.querySelector(`.fps-preview-counter [data-label="${partName}"]`);
      const input = document.getElementById(inputId);
      const group = document.querySelector('.fps-preview-counter');
      const metric = element.parentElement;
      const values = [...group.querySelectorAll('[data-value]')];
      const valueText = values.map((value) => value.textContent);
      const initialWidth = element.getBoundingClientRect().width;
      const metricStyle = getComputedStyle(metric);
      const background = { color: metricStyle.backgroundColor, opacity: metricStyle.opacity };
      const textBounds = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
      const labelBounds = textBounds(element.firstElementChild);
      const numberBounds = textBounds(metric.querySelector('[data-value]'));
      getComputedStyle(element).gridTemplateColumns;
      input.click();
      const animations = await new Promise((resolve) => requestAnimationFrame(() => {
        const active = element.getAnimations(); for (const animation of active) animation.pause(); resolve(active);
      }));
      const immediate = { checked: input.checked, visible: element.dataset.visible, hidden: element.getAttribute('aria-hidden') };
      const samples = [];
      for (const time of [0, 35, 70, 105, 140]) {
        for (const animation of animations) animation.currentTime = time;
        const style = getComputedStyle(element);
        samples.push({ time, width: element.getBoundingClientRect().width, opacity: Number(style.opacity), transform: style.transform });
      }
      const timings = animations.map((animation) => ({ property: animation.transitionProperty,
        duration: animation.effect.getTiming().duration, easing: animation.effect.getTiming().easing }));
      for (const animation of animations) animation.finish();
      // Reverse direction before a transition can finish, then let the final
      // requested state settle. No detached/recreated label nodes are allowed.
      for (const wait of [30, 30, 180]) { input.click(); await new Promise((resolve) => setTimeout(resolve, wait)); }
      const finalStyle = getComputedStyle(element), finalMetricStyle = getComputedStyle(metric);
      return { initialWidth, childText: element.textContent, baselineDifference: Math.abs(labelBounds.top - numberBounds.top),
        immediate, samples, timings, valuesBefore: valueText, valuesAfter: values.map((value) => value.textContent),
        numericAnimations: values.flatMap((value) => value.getAnimations()).length,
        final: { checked: input.checked, visible: element.dataset.visible, hidden: element.getAttribute('aria-hidden'),
          width: element.getBoundingClientRect().width, opacity: Number(finalStyle.opacity),
          sameNode: document.querySelector(`.fps-preview-counter [data-label="${partName}"]`) === element },
        groupTransform: getComputedStyle(group).transform, groupOpacity: getComputedStyle(group).opacity,
        backgroundBefore: background, backgroundAfter: { color: finalMetricStyle.backgroundColor, opacity: finalMetricStyle.opacity },
      };
    }, { partName: part, inputId: await input.getAttribute('id') });
    const detail = `${language} ${pingLayout} ${reducedMotion} ${part}`;
    assert.equal(result.childText, text, `${detail} owns its separating space`);
    assert.ok(result.baselineDifference < 2, `${detail} stays on the number's baseline`);
    assert.deepEqual(result.immediate, { checked: false, visible: 'false', hidden: 'true' }, `${detail} changes logical state immediately`);
    if (reducedMotion === 'reduce') {
      assert.deepEqual(result.timings, [], `${detail} skips animation`);
      assert.ok(result.samples.every((sample) => sample.width < 0.5 && sample.opacity === 0));
    } else {
      assert.equal(result.timings.length, 2, `${detail} animates only label width and opacity`);
      assert.deepEqual(result.timings.map((timing) => timing.property).sort(), ['grid-template-columns', 'opacity']);
      assert.ok(result.timings.every((timing) => timing.duration === 140 && timing.easing === 'ease-in-out'));
      assert.ok(result.samples[2].width > 0 && result.samples[2].width < result.initialWidth, `${detail} collapses through an intermediate width`);
      assert.ok(result.samples[2].opacity > 0 && result.samples[2].opacity < 1);
      for (let index = 1; index < result.samples.length; index++) {
        assert.ok(result.samples[index].width <= result.samples[index - 1].width + 0.1, `${detail} width decreases smoothly`);
        assert.ok(result.samples[index].opacity <= result.samples[index - 1].opacity, `${detail} fades smoothly`);
      }
      assert.ok(result.samples.at(-1).width < 0.5 && result.samples.at(-1).opacity === 0, `${detail} fully collapses`);
    }
    assert.ok(result.samples.every((sample) => sample.transform === 'none'));
    assert.deepEqual(result.valuesAfter, result.valuesBefore, `${detail} does not change the numbers`);
    assert.equal(result.numericAnimations, 0);
    assert.equal(result.groupTransform, 'none');
    assert.equal(result.groupOpacity, '1');
    assert.deepEqual(result.backgroundAfter, result.backgroundBefore);
    assert.deepEqual({ ...result.final, width: undefined }, { checked: true, visible: 'true', hidden: 'false', width: undefined, opacity: 1, sameNode: true }, `${detail} rapid reversals preserve the final state and node`);
    assert.ok(Math.abs(result.final.width - result.initialWidth) < 0.5);
  }
  const screenshotLabels = pingLayout === 'inline' && reducedMotion === 'no-preference';
  if (screenshotLabels) await metricPage.locator('.fps-preview-screen').screenshot({ path: path.join(artifacts, `preview-labels-${language}-inline-shown-375.png`) });
  for (const { section, label } of parts) {
    await openSection(section);
    await metricPage.getByRole('switch', { name: label, exact: true }).uncheck();
  }
  await metricPage.waitForTimeout(180);
  const hidden = await metricPage.locator('.fps-preview-counter').evaluate((group) => [...group.querySelectorAll('[data-label]')].map((part) => ({
    width: part.getBoundingClientRect().width, opacity: getComputedStyle(part).opacity, hidden: part.getAttribute('aria-hidden'),
  })));
  assert.ok(hidden.every((part) => part.width < 0.5 && part.opacity === '0' && part.hidden === 'true'), 'Hidden parts leave no extra width or spacing');
  if (screenshotLabels) await metricPage.locator('.fps-preview-screen').screenshot({ path: path.join(artifacts, `preview-labels-${language}-inline-hidden-375.png`) });
}

try {
  for (const language of ['en', 'ru']) for (const fpsStatus of ['error', 'waiting', 'live']) {
    await showMetricState(language, fpsStatus);
    const expectedFps = language === 'ru'
      ? { error: 'Измерение недоступно', waiting: 'Ожидание кадров', live: 'Кадры поступают' }[fpsStatus]
      : { error: 'Measurement unavailable', waiting: 'Waiting for frames', live: 'Receiving frames' }[fpsStatus];
    const expectedPing = language === 'ru' ? 'Задержка из игры доступна · 35 мс' : 'Game latency is available · 35 ms';
    const metricRows = metricPage.locator('.fps-metric-status > div');
    assert.equal(await metricRows.count(), 2);
    assert.equal(await metricRows.nth(0).locator('dt').innerText(), 'FPS');
    assert.equal(await metricRows.nth(0).locator('dd').innerText(), expectedFps);
    assert.equal(await metricRows.nth(1).locator('dt').innerText(), language === 'ru' ? 'Пинг' : 'Ping');
    assert.equal(await metricRows.nth(1).locator('dd').innerText(), expectedPing,
      'A failed or waiting FPS metric must leave live ping clearly visible');
    const runtime = metricPage.locator('.fps-controls > .fps-runtime');
    if (fpsStatus === 'error') {
      assert.ok((await runtime.locator('p').innerText()).startsWith(language === 'ru' ? 'Windows заблокировала' : 'Windows blocked'));
      assert.equal(await metricPage.getByRole('button', { name: language === 'ru' ? 'Повторить проверку' : 'Retry', exact: true }).isEnabled(), true);
    } else assert.equal(await runtime.getByRole('button').count(), 0);
    for (const width of [310, 375, 768, 1180]) {
      await metricPage.setViewportSize({ width, height: 860 });
      const layout = await runtime.evaluate((element) => {
        const parent = element.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          cells: [...element.querySelectorAll('.fps-metric-status dt,.fps-metric-status dd')].map((cell) => {
            const bounds = cell.getBoundingClientRect();
            return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, scrollWidth: cell.scrollWidth, clientWidth: cell.clientWidth };
          }),
          parent: { left: parent.left, right: parent.right, top: parent.top, bottom: parent.bottom },
        };
      });
      assert.equal(layout.overflow, false, `${language} ${fpsStatus} status must fit ${width}px`);
      for (const cell of layout.cells) {
        assert.ok(cell.left >= layout.parent.left && cell.right <= layout.parent.right + 0.5
          && cell.top >= layout.parent.top && cell.bottom <= layout.parent.bottom,
        `${language} ${fpsStatus} status cell must remain inside its panel at ${width}px`);
        assert.ok(cell.scrollWidth <= cell.clientWidth + 1, `${language} ${fpsStatus} text must wrap without clipping at ${width}px`);
      }
      if (fpsStatus === 'error' && [310, 1180].includes(width)) await metricPage.screenshot({
        path: path.join(artifacts, `fps-error-ping-live-${language}-${width}.png`), fullPage: true,
      });
    }
    await metricPage.getByRole('button', { name: language === 'ru' ? 'Пинг' : 'Ping', exact: true }).click();
    assert.equal(await metricPage.locator('.fps-controls > .fps-runtime p').innerText(), expectedPing,
      'The dedicated ping tab must also retain the live value after an FPS failure');
  }
  for (const language of ['en','ru']) for (const scenario of ['required','prompting','cancelled','failed','restart','ready','unknown','process','loader']) await verifyPermissionStatus(language,scenario);
  for (const language of ['en', 'ru']) for (const reducedMotion of ['no-preference', 'reduce']) await verifySettingsMotion(language, reducedMotion);
  for (const language of ['en', 'ru']) for (const pingLayout of ['above', 'below', 'inline']) for (const reducedMotion of ['no-preference', 'reduce']) await verifyPreviewLabelParts(language, pingLayout, reducedMotion);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Metric status UI verified: independent FPS error/waiting/live with live ping in both languages at 310/375/768/1180px, localized error and retry action, no clipped status cells, no external requests or page errors.');
  console.log('Settings motion verified: immediate keyboard/control feedback, fixed switch layout, opacity-only placed dropdowns with stable geometry at 310/375px in both languages, immediate Escape dismissal, reduced motion including pseudo-elements.');
  console.log('Preview label motion verified: FPS unit and ping prefix/unit collapse and fade in 140 ms, preserved baseline/background/numeric nodes, all layouts and both languages, rapid reversals, gap-free hidden states, reduced motion.');
  console.log('Access status UI verified: nine permission/loader scenarios in both languages at 310/375/768/1180px, explicit fallback click, pending action disabled, restart-only instruction, independent ping, keyboard-accessible collapsed technical details.');
} finally { await browser.close(); }
