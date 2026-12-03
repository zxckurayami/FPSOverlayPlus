import { chromium } from 'playwright-core';
import { mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const candidates = [process.env.FPS_TEST_BROWSER,
  path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe'),
].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch { /* next */ } }
if (!executablePath) throw new Error('Set FPS_TEST_BROWSER to a Chromium executable for UI checks');
const screenshotDir = process.env.FPS_UI_ARTIFACT_DIR || 'artifacts/bilingual-ui';
await mkdir(screenshotDir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1180, height: 860 }, deviceScaleFactor: 1 });
const errors = [];
const external = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('request', (request) => { if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4173/')) external.push(request.url()); });
const button = (name) => page.getByRole('button', { name, exact: true });
const tab = async (name) => { await button(name).click(); await page.getByRole('heading', { name, exact: true }).waitFor(); };
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('fps-overlay-preview')));
const screenshot = (name) => page.screenshot({ path: path.join(screenshotDir, name), fullPage: true });
async function verifySelectValuesAt310(sectionNames, language) {
  await page.setViewportSize({ width: 310, height: 860 });
  for (const section of sectionNames) {
    await tab(section);
    const controls = page.getByRole('combobox');
    for (let index = 0; index < await controls.count(); index++) {
      const control = controls.nth(index);
      await control.click();
      const values = await page.getByRole('option').allTextContents();
      await page.keyboard.press('Escape');
      for (const value of values) {
        await control.click();
        await page.getByRole('option', { name: value, exact: true }).click();
        const text = await control.locator(':scope > span').evaluate((element) => ({
          text: element.textContent, available: element.clientWidth, needed: element.scrollWidth,
        }));
        assert.equal(text.text, value);
        assert.ok(text.available > 0 && text.needed <= text.available,
          `${language} ${section} selected value “${value}” must be fully visible at 310px (${text.needed}/${text.available}px)`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          `${language} ${section} selecting “${value}” must not overflow at 310px`);
      }
    }
  }
}

try {
  await page.goto('http://127.0.0.1:4173/preview/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('heading', { name: 'General', exact: true }).waitFor();
  assert.equal(await page.locator('.fps-shell').getAttribute('lang'), 'en', 'English is the initial language');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.getByLabel('Current game', { exact: true }).innerText(), 'No game running');
  assert.equal(await page.locator('input[type=text]').count(), 0, 'Game detection never needs a process name');
  assert.equal(await page.locator('select').count(), 0, 'Open menus use the settings palette');
  assert.equal(await page.getByText('Settings are open in a browser', { exact: true }).count(), 1);
  await screenshot('general-en.png');

  const refresh = page.getByRole('combobox', { name: 'Update interval', exact: true });
  assert.equal(await refresh.innerText(), '100 ms');
  await refresh.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await refresh.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await refresh.innerText(), '250 ms');
  assert.equal(await page.getByRole('listbox').count(), 0);
  assert.equal(await refresh.evaluate((element) => element === document.activeElement), true);
  await refresh.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Escape');
  assert.equal(await refresh.innerText(), '250 ms', 'Escape cancels pending selection');
  assert.equal(await refresh.evaluate((element) => element === document.activeElement), true);
  await refresh.click();
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('listbox').count(), 0);
  assert.equal(await refresh.evaluate((element) => element === document.activeElement), false);
  await refresh.click();
  await page.getByRole('heading', { name: 'General', exact: true }).click();
  assert.equal(await page.getByRole('listbox').count(), 0, 'Outside pointer dismisses the menu');
  await page.reload();
  assert.equal(await refresh.innerText(), '250 ms');

  await page.goto('http://127.0.0.1:4173/preview/?game');
  assert.equal(await page.getByLabel('Current game', { exact: true }).innerText(), 'Counter-Strike 2');
  await page.getByRole('switch', { name: 'Enable overlay', exact: true }).check();
  await page.reload();
  assert.equal(await page.getByRole('switch', { name: 'Enable overlay', exact: true }).isChecked(), true);

  await tab('Appearance');
  const font = page.getByRole('combobox', { name: 'Font', exact: true });
  await font.click();
  assert.equal(await page.getByRole('option').count(), 8);
  await page.getByRole('option', { name: 'Segoe UI', exact: true }).click();
  await font.focus();
  await page.keyboard.press('c');
  await page.keyboard.press('a');
  await page.keyboard.press('Enter');
  assert.equal(await font.innerText(), 'Cascadia Mono', 'Font typeahead works');
  await font.click();
  assert.equal(await page.getByRole('option', { name: 'Cascadia Mono', exact: true }).getAttribute('aria-selected'), 'true');
  await screenshot('font-menu-en.png');
  await page.keyboard.press('Escape');
  for (const family of ['JetBrains Mono', 'Roboto Mono', 'Roboto Condensed', 'Tektur']) {
    await font.click();
    await page.getByRole('option', { name: family, exact: true }).click();
    await page.waitForFunction((name) => [...document.fonts].some((face) => face.family.replace(/^['"]|['"]$/g, '') === name && face.status === 'loaded'), family);
    assert.ok((await page.locator('.fps-preview-fps').evaluate((element) => getComputedStyle(element).fontFamily)).includes(family));
  }
  await page.getByLabel('Size', { exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByLabel('Size', { exact: true }).inputValue(), '23');
  await page.getByLabel('Text color', { exact: true }).fill('#ffcc00');
  await screenshot('appearance-en.png');

  await tab('Position');
  for (const [label, corner] of [['Top left', 'top-left'], ['Top right', 'top-right'], ['Bottom left', 'bottom-left'], ['Bottom right', 'bottom-right']]) {
    await button(label).click();
    assert.equal(await button(label).getAttribute('aria-pressed'), 'true');
    const style = await page.locator('.fps-preview-counter').evaluate((element) => ({ top: element.style.top, bottom: element.style.bottom, left: element.style.left, right: element.style.right }));
    assert.ok(style[corner.startsWith('bottom') ? 'bottom' : 'top']);
    assert.ok(style[corner.endsWith('right') ? 'right' : 'left']);
  }

  await tab('Ping');
  await page.getByRole('switch', { name: /^Show ping/ }).check();
  await page.getByRole('switch', { name: 'Show Ping label', exact: true }).check();
  assert.equal(await page.locator('.fps-preview-ping').textContent(), 'Ping 42 ms');
  const layout = page.getByRole('combobox', { name: 'Position beside FPS', exact: true });
  for (const [name, value, direction] of [['Above FPS', 'above', 'column-reverse'], ['Below FPS', 'below', 'column'], ['In one row', 'inline', 'row']]) {
    await layout.click();
    await page.getByRole('option', { name, exact: true }).click();
    assert.equal((await saved()).pingLayout, value);
    assert.equal(await page.locator('.fps-preview-counter').evaluate((element) => getComputedStyle(element).flexDirection), direction);
  }
  await page.getByLabel('Ping color', { exact: true }).fill('#44ddff');
  await page.getByLabel('Size', { exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await saved()).pingFontSize, 19);
  await font.click();
  await page.getByRole('option', { name: 'Roboto Mono', exact: true }).click();
  assert.equal((await saved()).pingFontFamily, 'Roboto Mono');
  await screenshot('ping-en.png');

  await tab('General');
  await page.getByRole('switch', { name: 'Show FPS counter', exact: true }).uncheck();
  assert.equal(await page.locator('.fps-preview-fps').count(), 0);
  assert.equal(await page.locator('.fps-preview-ping').count(), 1, 'Ping-only preview is supported');
  await page.getByRole('switch', { name: 'Show FPS counter', exact: true }).check();
  await page.getByRole('switch', { name: /^High contrast/ }).check();
  for (const metric of ['.fps-preview-fps', '.fps-preview-ping']) {
    assert.equal(await page.locator(metric).evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(0, 0, 0)');
    assert.equal(await page.locator(metric).evaluate((element) => getComputedStyle(element).color), 'rgb(255, 255, 255)');
  }
  await page.getByRole('switch', { name: /^Temporarily hide/ }).check();
  assert.equal(await page.locator('.fps-preview-counter').count(), 0);
  await page.getByRole('switch', { name: /^Temporarily hide/ }).uncheck();

  const beforeLanguage = await saved();
  await tab('Language');
  assert.equal(await button('English').getAttribute('aria-pressed'), 'true');
  await button('Русский').click();
  assert.equal(await page.locator('.fps-shell').getAttribute('lang'), 'ru');
  assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
  assert.equal(await button('Русский').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await saved(), { ...beforeLanguage, language: 'ru' }, 'Language changes preserve every other preference');
  await screenshot('language-ru.png');
  await page.reload();
  await page.getByRole('heading', { name: 'Основные', exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Обновление цифр', exact: true }).innerText(), '250 мс');
  assert.equal(await page.getByText('Настройки открыты в браузере', { exact: true }).count(), 1);
  assert.equal(await page.locator('.fps-preview-ping').textContent(), 'Пинг 42 мс');

  const ruSections = ['Основные', 'Оформление', 'Положение', 'Пинг', 'Наборы', 'Язык', 'О плагине'];
  for (const name of ruSections) {
    await tab(name);
    const text = await page.locator('.fps-settings').innerText();
    assert.equal(/\b(?:General|Appearance|Position|Presets|About|Preview|Saving|Saved|Settings|Version)\b/.test(text), false, `Russian section ${name} has no untranslated UI labels`);
    for (const width of [310, 375, 768, 1180]) {
      await page.setViewportSize({ width, height: 860 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Russian ${name} fits ${width}px`);
    }
    await screenshot(`${['general', 'appearance', 'position', 'ping', 'presets', 'language', 'about'][ruSections.indexOf(name)]}-ru.png`);
  }
  const beforePreset = await saved();
  await tab('Наборы');
  await page.getByRole('button', { name: /Крупный/ }).click();
  const afterPreset = await saved();
  for (const key of ['language', 'enabled', 'hidden', 'showFps', 'updateMs', 'corner', 'offsetX', 'offsetY', ...Object.keys(beforePreset).filter((key) => key.startsWith('ping'))]) {
    assert.equal(afterPreset[key], beforePreset[key], `Preset preserves ${key}`);
  }
  assert.equal(afterPreset.fontSize, 32);

  await tab('Основные');
  for (const width of [310, 375, 768, 1180]) {
    await page.setViewportSize({ width, height: 860 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Settings fit ${width}px`);
    if (width === 375) await screenshot('mobile-ru.png');
  }
  await page.setViewportSize({ width: 310, height: 620 });
  await page.evaluate(() => {
    const host = document.getElementById('root');
    Object.assign(host.style, { height: '520px', overflow: 'auto' });
    const control = document.querySelector('[role=combobox]');
    host.scrollTop += control.getBoundingClientRect().bottom - host.getBoundingClientRect().bottom + 12;
  });
  const refreshRu = page.getByRole('combobox', { name: 'Обновление цифр', exact: true });
  await refreshRu.click();
  const bounds = await page.getByRole('listbox').evaluate((element) => {
    const menu = element.getBoundingClientRect();
    const host = document.getElementById('root').getBoundingClientRect();
    const trigger = document.querySelector('[role=combobox]').getBoundingClientRect();
    return { left: menu.left, right: menu.right, top: menu.top, bottom: menu.bottom, hostTop: host.top, hostBottom: host.bottom, triggerTop: trigger.top };
  });
  assert.ok(bounds.left >= 0 && bounds.right <= 310, 'Dropdown fits QAM width');
  assert.ok(bounds.top >= bounds.hostTop && bounds.bottom <= bounds.hostBottom, 'Dropdown fits QAM scroll pane');
  assert.ok(bounds.bottom < bounds.triggerTop, 'Dropdown opens above a low trigger');
  await screenshot('refresh-narrow-ru.png');
  await page.getByRole('option', { name: '500 мс', exact: true }).click();
  assert.equal(await refreshRu.innerText(), '500 мс');

  await page.evaluate(() => {
    const host = document.getElementById('root');
    host.style.transform = 'translateX(400px)';
    document.querySelector('[role=combobox]').click();
  });
  await page.waitForFunction(() => document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true');
  assert.equal(await page.getByRole('listbox', { includeHidden: true }).evaluate((element) => getComputedStyle(element).visibility), 'hidden');
  await page.evaluate(() => { const host = document.getElementById('root'); host.style.transition = 'transform 150ms linear'; host.style.transform = 'translateX(0)'; });
  await page.waitForFunction(() => {
    const menu = document.querySelector('[role=listbox]'); const rect = menu.getBoundingClientRect();
    return getComputedStyle(menu).visibility === 'visible' && rect.width >= 168 && rect.left >= 0 && rect.right <= 310;
  });
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const host = document.getElementById('root'); host.style.transition = 'none'; host.style.transform = 'none'; host.style.width = '0px';
    document.querySelector('[role=combobox]').click();
  });
  await page.waitForFunction(() => document.querySelector('[role=combobox]').getAttribute('aria-expanded') === 'true');
  assert.equal(await page.getByRole('listbox', { includeHidden: true }).evaluate((element) => getComputedStyle(element).visibility), 'hidden');
  await page.evaluate(() => { document.getElementById('root').style.width = '310px'; });
  await page.waitForFunction(() => {
    const menu = document.querySelector('[role=listbox]'); const rect = menu.getBoundingClientRect();
    return getComputedStyle(menu).visibility === 'visible' && rect.width >= 168 && rect.left >= 0 && rect.right <= 310;
  });
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getElementById('root').removeAttribute('style'));
  await page.setViewportSize({ width: 1180, height: 860 });

  await tab('Наборы');
  await button('Сбросить все настройки').click();
  assert.equal((await saved()).language, 'ru', 'Reset preserves language');
  assert.equal((await saved()).enabled, false);
  assert.equal((await saved()).pingEnabled, false);
  await tab('Язык');
  await button('English').click();
  for (const name of ['General', 'Appearance', 'Position', 'Ping', 'Presets', 'Language', 'About']) {
    await tab(name);
    const text = await page.locator('.fps-settings').innerText();
    assert.equal(/[А-Яа-яЁё]/.test(text.replace('Русский', '')), false, `English section ${name} has no Russian copy`);
    for (const width of [310, 375, 768, 1180]) {
      await page.setViewportSize({ width, height: 860 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `English ${name} fits ${width}px`);
    }
  }
  await verifySelectValuesAt310(['General', 'Appearance', 'Ping'], 'English');
  await tab('Language');
  await button('Русский').click();
  await verifySelectValuesAt310(['Основные', 'Оформление', 'Пинг'], 'Russian');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log('Bilingual UI verified: English default, all seven tabs in English/Russian, persistence and language-preserving presets/reset, ping-only and three layouts, independent ping appearance, eight fonts with four bundled faces loaded, keyboard listbox/slider, QAM placement and animated/zero-width mounting, 310/375/768/1180px, all 44 selected list values fully visible at 310px, no external requests or page errors.');
} finally { await browser.close(); }
