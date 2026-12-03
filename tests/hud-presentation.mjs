import { chromium } from 'playwright-core';
import { access } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates = [process.env.FPS_TEST_BROWSER, path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe')].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch {} }
if (!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable');
const base = process.env.FPS_TEST_URL ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ executablePath, headless: true });
try {
  let scenarios = 0;
  for (const deviceScaleFactor of [1, 1.25, 2]) for (const reducedMotion of ['no-preference', 'reduce']) {
    const context = await browser.newContext({ viewport: { width: 1180, height: 860 }, deviceScaleFactor, reducedMotion });
    const page = await context.newPage();
    await page.goto(`${base}/preview/`);
    await page.route('**/assets/fonts/*.woff2', (route) => route.abort());
    const results = await page.evaluate(async () => {
      const { SteamHud } = await import('/frontend/runtime/hud.ts');
      const { defaults } = await import('/frontend/config.ts');
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const results = [];
      for (const pausedFrames of [false, true]) {
        const iframe = document.createElement('iframe');
        iframe.style.cssText = 'position:fixed;left:0;top:0;width:109px;height:12px;border:0';
        document.body.append(iframe);
        const popup = iframe.contentWindow, doc = popup.document;
        const calls = [];
        const record = (type, value) => calls.push({ type, value, width: popup.innerWidth, height: popup.innerHeight,
          fps: doc.querySelector('[data-metric="fps"]')?.textContent, time: performance.now() });
        popup.SteamClient = { Overlay: {
          SetWindowPinned(value) { record('pin', value); }, SetWindowAlpha(value) { record('alpha', value); },
        } };
        // A real compositor callback may pause before Steam shows the surface.
        if (pausedFrames) { popup.requestAnimationFrame = () => 0; popup.cancelAnimationFrame = () => {}; }
        popup.close = () => { record('close', true); };
        const originalOpen = window.open; window.open = () => popup;
        const hud = new SteamHud();
        const info = { appID: 730, unPID: 456, nBrowserID: 42, eBrowserType: 0, nScreenWidth: 1280, nScreenHeight: 720 };
        const settings = { ...defaults, showFps: true, pingEnabled: true, fontFamily: 'JetBrains Mono', pingFontFamily: 'Roboto Mono' };
        const opening = hud.open(info, settings);
        await frame(); await frame();
        popup.SteamClient.Window = {
          SetMinSize() {}, SetKeyFocus() {},
          ResizeTo(width, height) {
            record('resize', true);
            // Steam receives game/physical pixels, but CEF can expose a CSS
            // viewport scaled by DPI. Native delivery is asynchronous too.
            setTimeout(() => {
              iframe.style.width = `${width / devicePixelRatio}px`;
              iframe.style.height = `${height / devicePixelRatio}px`;
              record('delivered', true);
            }, 90);
          },
          MoveTo() { record('move', true); },
        };
        try {
          await opening;
          const firstReveal = calls.find((call) => call.type === 'alpha' && call.value === 1);
          const firstDelivery = calls.find((call) => call.type === 'delivered');
          const hiddenIndex = calls.findIndex((call) => call.type === 'alpha' && call.value === 0);
          const resizeIndex = calls.findIndex((call) => call.type === 'resize');
          const pinIndex = calls.findIndex((call) => call.type === 'pin' && call.value);
          const revealIndex = calls.indexOf(firstReveal);
          const checkGeometry = () => [...doc.querySelectorAll('[data-metric]')].every((element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.top >= 0 && bounds.right <= popup.innerWidth + 0.5 && bounds.bottom <= popup.innerHeight + 0.5;
          });
          const waitingVisible = doc.querySelector('[data-metric="fps"]').textContent === '— FPS';
          hud.render(144, settings, 25);
          const renderedWithFallback = doc.querySelector('[data-metric="fps"]').textContent === '144 FPS' && checkGeometry();
          const resizeCalls = calls.filter((call) => call.type === 'resize').length;
          iframe.style.width = `${popup.innerWidth * 0.7}px`;
          iframe.style.height = `${popup.innerHeight * 0.7}px`;
          await frame(); await frame();
          const laterViewportFit = checkGeometry() && calls.filter((call) => call.type === 'resize').length === resizeCalls;
          // Closing then reopening must establish a new hidden/layout/pin/reveal
          // sequence; a queued reveal from the previous instance cannot win.
          hud.close();
          calls.length = 0;
          await hud.open(info, settings); hud.render(120, settings, 30);
          const reopened = calls.findIndex((call) => call.type === 'resize') < calls.findIndex((call) => call.type === 'alpha' && call.value === 1) && checkGeometry();
          results.push({ pausedFrames, hiddenIndex, resizeIndex, pinIndex, revealIndex, firstReveal, firstDelivery, waitingVisible, renderedWithFallback, laterViewportFit, reopened, compat: doc.compatMode });
        } finally { hud.close(); window.open = originalOpen; iframe.remove(); }
      }
      return results;
    });
    for (const result of results) {
      const detail = JSON.stringify({ deviceScaleFactor, reducedMotion, ...result });
      assert.equal(result.compat, 'CSS1Compat', detail);
      assert.ok(result.hiddenIndex >= 0 && result.hiddenIndex < result.resizeIndex, detail);
      assert.ok(result.resizeIndex < result.pinIndex && result.pinIndex < result.revealIndex, detail);
      assert.ok(result.firstDelivery && result.firstReveal.time >= result.firstDelivery.time, 'Reveal must wait for the asynchronously delivered native geometry: ' + detail);
      assert.ok(result.firstReveal.height > 12 && result.firstReveal.width > 16, detail);
      assert.equal(result.waitingVisible, true, detail);
      assert.equal(result.renderedWithFallback, true, detail);
      assert.equal(result.laterViewportFit, true, detail);
      assert.equal(result.reopened, true, detail);
      scenarios++;
    }
    await context.close();
  }
  console.log(`HUD presentation passed ${scenarios} real Chromium cases: late SDK, font failure fallback, native layout-before-reveal, paused compositor recovery, reopen, 100/125/200% display scales and reduced motion.`);
} finally { await browser.close(); }
