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
async function showMetricState(language, fpsStatus) {
  const unavailable = fpsStatus === 'error';
  const initial = {
    settings: { language, enabled: true, showFps: true, pingEnabled: true },
    phase: unavailable ? 'error' : fpsStatus === 'waiting' ? 'collecting' : 'live',
    message: '', messageKey: unavailable ? 'status.permissionDenied' : fpsStatus === 'waiting' ? 'status.collecting' : 'status.live',
    fps: { status: fpsStatus, ...(unavailable ? { messageKey: 'status.permissionDenied' } : fpsStatus === 'live' ? { value: 144 } : {}) },
    ping: { status: 'live', value: 35.4 }, saving: false,
    game: { appId: 730, name: 'Counter-Strike 2', pid: 1234 },
  };
  await metricPage.unroute('**/preview/main.tsx');
  await metricPage.route('**/preview/main.tsx', (route) => route.fulfill({ contentType: 'application/javascript', body: `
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
    };
    ReactDOMClient.createRoot(document.getElementById('root')).render(React.createElement(SettingsPage, { controller }));
  ` }));
  await metricPage.goto('http://127.0.0.1:4173/preview/');
  await metricPage.locator('.fps-metric-status').waitFor();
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
      assert.ok((await runtime.locator('p').innerText()).startsWith(language === 'ru' ? 'Windows не разрешает' : 'Windows does not allow'));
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
  for (const language of ['en', 'ru']) for (const reducedMotion of ['no-preference', 'reduce']) await verifySettingsMotion(language, reducedMotion);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Metric status UI verified: independent FPS error/waiting/live with live ping in both languages at 310/375/768/1180px, localized error and retry action, no clipped status cells, no external requests or page errors.');
  console.log('Settings motion verified: immediate keyboard/control feedback, fixed switch layout, opacity-only placed dropdowns with stable geometry at 310/375px in both languages, immediate Escape dismissal, reduced motion including pseudo-elements.');
} finally { await browser.close(); }
