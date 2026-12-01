import { chromium } from 'playwright-core';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates = [process.env.FPS_TEST_BROWSER, path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe')].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch {} }
if (!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable');
await mkdir('artifacts/hud-layout', { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 860 } });
  const external = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4173/')) external.push(request.url());
  });
  await page.goto('http://127.0.0.1:4173/preview/');
  const results = await page.evaluate(async () => {
    const { SteamHud } = await import('/frontend/runtime/hud.ts');
    const { defaults } = await import('/frontend/config.ts');
    const { fontChoices } = await import('/frontend/fonts.ts');
    const { loadFont, fontReady } = await import('/frontend/runtime/fonts.ts');
    const results = [];
    const resolutions = [[320, 240], [640, 480], [1280, 720], [1280, 1024], [1440, 1080], [1920, 1080], [1920, 1200], [2560, 1440], [3440, 1440], [3840, 2160]];
    const rect = (element) => {
      const bounds = element.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, height: bounds.height, width: bounds.width };
    };
    for (const standards of [false, true]) for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) for (const [screenWidth, screenHeight] of resolutions) {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;left:0;top:0;width:109px;height:12px;border:0';
      document.body.append(iframe);
      const popup = iframe.contentWindow, doc = popup.document;
      doc.open(); doc.write(`${standards ? '<!doctype html>' : ''}<html><head></head><body></body></html>`); doc.close();
      const calls = [];
      popup.SteamClient = { Overlay: { SetWindowPinned() {}, SetWindowAlpha() {} }, Window: {
        SetMinSize() {}, SetKeyFocus(value) { calls.push(['focus', value]); },
        ResizeTo(width, height, scale) { iframe.style.width = `${width}px`; iframe.style.height = `${height}px`; calls.push(['resize', width, height, scale]); },
        MoveTo(x, y, scale) { calls.push(['move', x, y, scale]); },
      } };
      popup.close = () => iframe.remove();
      const originalOpen = window.open; window.open = () => popup;
      const hud = new SteamHud();
      const info = { appID: 730, unPID: 456, nBrowserID: 42, eBrowserType: 0, nScreenWidth: screenWidth, nScreenHeight: screenHeight };
      const check = (settings, kind) => {
        hud.apply(info, settings); hud.render(44444, settings, settings.pingEnabled ? 44444 : null);
        const content = doc.querySelector('[data-hud-content]');
        const metrics = [...doc.querySelectorAll('[data-metric]')].map((element) => ({
          metric: element.dataset.metric, text: element.textContent, visible: getComputedStyle(element).display !== 'none', rect: rect(element),
          scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
        }));
        const beforeRender = calls.filter((call) => call[0] === 'resize').length;
        hud.render(99999, settings, settings.pingEnabled ? 99999 : null);
        results.push({ kind, standards, corner, fontSize: settings.fontSize, showUnit: settings.showUnit, screenWidth, screenHeight,
          language: settings.language, fontFamily: settings.fontFamily, showFps: settings.showFps, pingEnabled: settings.pingEnabled, pingLayout: settings.pingLayout,
          compat: doc.compatMode, viewport: { width: popup.innerWidth, height: popup.innerHeight }, rect: rect(content), metrics,
          fontReady: fontReady(doc, settings.fontFamily), pingFontReady: fontReady(doc, settings.pingFontFamily),
          minimumHeight: content.style.transform === 'none' ? Math.ceil(settings.fontSize * 1.2 + 40) + 4 : 1,
          resizedDuringRender: calls.filter((call) => call[0] === 'resize').length !== beforeRender,
          move: calls.filter((call) => call[0] === 'move').at(-1), takesFocus: calls.some((call) => call[0] === 'focus' && call[1]),
        });
      };
      try {
        await hud.open(info, { ...defaults, corner });
        // Keep the original 480 single-FPS regressions, including the tiny initial
        // about:blank viewport that previously clipped the HUD to a red strip.
        for (const fontSize of [12, 22, 64]) for (const showUnit of [true, false]) {
          check({ ...defaults, corner, fontSize, showUnit, paddingX: 24, paddingY: 20, letterSpacing: 5, offsetX: 300, offsetY: 300 }, 'fps');
        }
        // Exercise every font with real bundled font bytes, both languages and
        // all layouts at the largest size, on a tiny and a normal game screen.
        if ((screenWidth === 320 && screenHeight === 240) || (screenWidth === 1920 && screenHeight === 1080)) {
          for (const font of fontChoices) {
            const loaded = await loadFont(doc, font.value);
            if (!loaded) throw new Error(`Bundled font failed to load: ${font.value}`);
            for (const language of ['en', 'ru']) for (const pingLayout of ['below', 'above', 'inline']) for (const showFps of [true, false]) {
              check({ ...defaults, corner, language, showFps, pingEnabled: true, pingLayout, fontFamily: font.value, pingFontFamily: font.value,
                fontSize: 64, pingFontSize: 64, pingShowUnit: true, pingShowLabel: true, pingGap: 32,
                paddingX: 24, paddingY: 20, letterSpacing: 5, offsetX: 300, offsetY: 300 }, 'ping');
            }
          }
        }
      } finally { hud.close(); window.open = originalOpen; iframe.remove(); }
    }
    return results;
  });
  assert.equal(results.filter((result) => result.kind === 'fps').length, 480);
  assert.equal(results.filter((result) => result.kind === 'ping').length, 1536);
  for (const result of results) {
    const details = JSON.stringify(result);
    const inside = (rect) => rect.left >= -0.5 && rect.top >= -0.5 && rect.right <= result.viewport.width + 0.5 && rect.bottom <= result.viewport.height + 0.5;
    assert.ok(result.viewport.height >= result.minimumHeight, details);
    assert.ok(inside(result.rect), details);
    for (const metric of result.metrics.filter((item) => item.visible && item.text)) {
      assert.ok(inside(metric.rect), details);
      assert.ok(metric.scrollWidth <= metric.clientWidth + 1, details);
      assert.ok(metric.rect.width > 0 && metric.rect.height > 0, details);
    }
    const fps = result.metrics.find((metric) => metric.metric === 'fps');
    const ping = result.metrics.find((metric) => metric.metric === 'ping');
    assert.equal(Boolean(fps.visible && fps.text), result.showFps, details);
    assert.equal(Boolean(ping.visible && ping.text), result.pingEnabled, details);
    if (result.kind === 'ping') {
      assert.match(ping.text, result.language === 'ru' ? /^Пинг 44444 мс$/ : /^Ping 44444 ms$/, details);
      if (result.showFps) {
        if (result.pingLayout === 'below') assert.ok(ping.rect.top >= fps.rect.bottom - 0.5, details);
        if (result.pingLayout === 'above') assert.ok(ping.rect.bottom <= fps.rect.top + 0.5, details);
        if (result.pingLayout === 'inline') assert.ok(ping.rect.left >= fps.rect.right - 0.5, details);
      }
    }
    assert.equal(result.fontReady, true, details);
    assert.equal(result.pingFontReady, true, details);
    assert.equal(result.resizedDuringRender, false, details);
    assert.equal(result.takesFocus, false, details);
    assert.equal(result.move[1], Math.max(0, Math.min(result.screenWidth - result.viewport.width, result.corner.endsWith('right') ? result.screenWidth - 300 - result.viewport.width : 300)), details);
    assert.equal(result.move[2], Math.max(0, Math.min(result.screenHeight - result.viewport.height, result.corner.startsWith('bottom') ? result.screenHeight - 300 - result.viewport.height : 300)), details);
  }
  assert.deepEqual(external, [], 'HUD font loading must stay local');
  console.log(`HUD layout passed ${results.length} cases: 480 FPS regressions plus 1536 bilingual ping/font/layout cases; real font bytes, all corners, 320×240 to 4K, no clipping or per-sample resize.`);
} finally { await browser.close(); }
