import { appearance, pingAppearance, type Settings } from '../config';
import { translate, type TranslationKey } from '../i18n';
import { fontReady, loadFont } from './fonts';
import type { OverlayInfo } from './types';

interface HudWindow extends Window {
  SteamClient?: {
    Overlay?: { SetWindowPinned?(pinned: boolean): void; SetWindowAlpha?(alpha: number): void };
    Window?: {
      SetMinSize?(w: number, h: number): void;
      ResizeTo?(w: number, h: number, scale: boolean): void;
      MoveTo?(x: number, y: number, applyBrowserScaleOrDPIValue: boolean | number): void;
      SetKeyFocus?(enabled: boolean): void;
    };
  };
}

export class SteamHud {
  private popup: HudWindow | null = null;
  private content: HTMLDivElement | null = null;
  private fpsLabel: HTMLSpanElement | null = null;
  private pingLabel: HTMLSpanElement | null = null;
  private lastFps: number | null = null;
  private lastPing: number | null = null;
  private key = '';
  private fontGeneration = 0;
  private cancelReveal: (() => void) | null = null;
  private removeResize: (() => void) | null = null;
  private geometry: {
    width: number; height: number; requestedWidth: number; requestedHeight: number;
    beforeWidth: number; beforeHeight: number; right: boolean;
  } | null = null;

  matches(info: OverlayInfo) {
    return this.key === `${info.unPID}:${info.nBrowserID}` && !!this.popup && !this.popup.closed;
  }
  private problem(s: Settings, key: TranslationKey, detail = '') {
    return Object.assign(new Error(translate(s.language, key, {detail})), {messageKey:key,messageArgs:{detail}});
  }
  private ready(popup: HudWindow) {
    return !!popup.SteamClient?.Overlay?.SetWindowPinned && !!popup.SteamClient?.Window?.MoveTo && !!popup.SteamClient?.Window?.ResizeTo;
  }
  private alpha(popup: HudWindow, value: number) {
    // Some Steam builds expose this optional bridge before its implementation
    // is ready. It must never prevent an otherwise usable HUD from appearing.
    try {
      const overlay = popup.SteamClient?.Overlay;
      if (overlay?.SetWindowAlpha) { overlay.SetWindowAlpha(value); return true; }
    } catch { /* Default opacity is usable. */ }
    return false;
  }
  private fitViewport() {
    const popup = this.popup, content = this.content, geometry = this.geometry;
    if (!popup || popup.closed || !content || !geometry) return;
    // ResizeTo uses game pixels, while CEF's viewport can use CSS pixels at a
    // different DPI/browser scale. Fit the reserved layout to the delivered
    // viewport, rather than assuming both coordinate systems are identical.
    const width = Number.isFinite(popup.innerWidth) ? Math.max(1, popup.innerWidth) : geometry.requestedWidth;
    const height = Number.isFinite(popup.innerHeight) ? Math.max(1, popup.innerHeight) : geometry.requestedHeight;
    const scale = Math.min(1, width / geometry.width, height / geometry.height);
    content.style.transform = scale < 1 ? `scale(${scale})` : 'none';
    content.style.transformOrigin = geometry.right ? 'top right' : 'top left';
    content.style.top = `${2 * scale}px`;
    content.style.left = geometry.right ? 'auto' : `${2 * scale}px`;
    content.style.right = geometry.right ? `${2 * scale}px` : 'auto';
  }
  private viewportReady(popup: HudWindow, observedResize: boolean) {
    const geometry = this.geometry;
    if (!geometry || !Number.isFinite(popup.innerWidth) || !Number.isFinite(popup.innerHeight)) return true;
    const near = (actual: number, expected: number) => Math.abs(actual - expected) <= 1;
    const dpi = Number.isFinite(popup.devicePixelRatio) && popup.devicePixelRatio > 0 ? popup.devicePixelRatio : 1;
    const expected = [1, dpi].some((factor) => near(popup.innerWidth, geometry.requestedWidth / factor) && near(popup.innerHeight, geometry.requestedHeight / factor));
    const changed = !near(popup.innerWidth, geometry.beforeWidth) || !near(popup.innerHeight, geometry.beforeHeight);
    // A Steam browser scale can differ from devicePixelRatio. Its first actual
    // viewport resize is sufficient; fitViewport handles the delivered ratio.
    return expected || (observedResize && changed && popup.innerWidth > 0 && popup.innerHeight > 0);
  }
  private settleLayout(popup: HudWindow): Promise<void> {
    return new Promise((resolve) => {
      let frame = 0, finished = false, observedResize = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.fitViewport();
        window.clearTimeout(watchdog);
        if (frame) popup.cancelAnimationFrame?.(frame);
        popup.removeEventListener?.('resize', resized);
        if (this.cancelReveal === finish) this.cancelReveal = null;
        resolve();
      };
      const nextFrame = () => {
        if (!this.viewportReady(popup, observedResize)) return;
        if (typeof popup.requestAnimationFrame !== 'function') { finish(); return; }
        frame = popup.requestAnimationFrame(() => { frame = popup.requestAnimationFrame(finish); });
      };
      const resized = () => {
        observedResize = true;
        if (frame) popup.cancelAnimationFrame?.(frame);
        nextFrame();
      };
      // ResizeTo is asynchronous in Steam. Let its viewport and compositor
      // receive the new geometry before showing the pinned surface. Hidden
      // CEF surfaces can suspend frame callbacks, so they need a bounded exit.
      const watchdog = window.setTimeout(finish, 150);
      this.cancelReveal = finish;
      popup.addEventListener?.('resize', resized);
      nextFrame();
    });
  }
  async open(info: OverlayInfo, settings: Settings) {
    this.close();
    if (![info.nScreenWidth, info.nScreenHeight].every((value) => Number.isFinite(value) && value > 0)) {
      throw this.problem(settings, 'status.windowFailed', 'Steam screen dimensions');
    }
    // Bind a pinned Steam surface to the existing game overlay browser.
    const params = new URLSearchParams({ createflags: '16', pid: String(info.unPID), browser: String(info.nBrowserID), browserType: String(info.eBrowserType), pinned: 'true' });
    const popup = window.open(`about:blank?${params}`, `FPSOverlayPlus_${info.unPID}_${info.nBrowserID}`,
      'width=240,height=80,left=24,top=24,resizable=yes,status=0,toolbar=0,menubar=0,location=0') as HudWindow | null;
    if (!popup) throw this.problem(settings, 'status.windowFailed', 'Steam');
    this.popup = popup; this.key = `${info.unPID}:${info.nBrowserID}`;
    let hidden = this.alpha(popup, 0);
    for (let i = 0; i < 20 && !this.ready(popup); i++) {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
      if (!hidden) hidden = this.alpha(popup, 0);
    }
    const overlay = popup.SteamClient?.Overlay;
    if (!this.ready(popup)) {
      this.close(); throw this.problem(settings, 'status.pinUnavailable');
    }
    if (!hidden) this.alpha(popup, 0);
    const doc = popup.document;
    // Steam's own popup factory writes a standards-mode document too. Avoid
    // inherited about:blank quirks-mode sizing and an absent initial body.
    if (doc.open && doc.write && doc.close) {
      doc.open(); doc.write('<!doctype html><html><head></head><body></body></html>'); doc.close();
    }
    doc.title = 'FPS Overlay+';
    doc.documentElement.style.cssText = 'width:100%;height:100%;margin:0!important;padding:0!important;background:transparent!important;overflow:hidden!important;pointer-events:none';
    doc.body.style.cssText = 'width:100%;height:100%;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:hidden!important;pointer-events:none;display:block;position:relative';
    this.content = doc.createElement('div');
    this.content.setAttribute('data-hud-content', '');
    Object.assign(this.content.style, {
      display:'inline-flex', position:'absolute', top:'2px', width:'max-content', height:'max-content',
      maxWidth:'none', maxHeight:'none', boxSizing:'border-box', flex:'none', margin:'0', padding:'0',
    });
    this.fpsLabel = doc.createElement('span'); this.fpsLabel.setAttribute('data-metric','fps');
    this.pingLabel = doc.createElement('span'); this.pingLabel.setAttribute('data-metric','ping');
    for (const label of [this.fpsLabel, this.pingLabel]) Object.assign(label.style, {
      display:'block', width:'max-content', height:'max-content', maxWidth:'none', maxHeight:'none', boxSizing:'border-box', flex:'none', margin:'0',
    });
    this.content.append(this.fpsLabel, this.pingLabel);
    doc.body.replaceChildren(this.content);
    const resized = () => this.fitViewport();
    popup.addEventListener?.('resize', resized);
    this.removeResize = () => popup.removeEventListener?.('resize', resized);
    popup.SteamClient?.Window?.SetKeyFocus?.(false);
    this.apply(info, settings);
    overlay!.SetWindowPinned!(true);
    await this.settleLayout(popup);
    if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
    this.alpha(popup, 1);
  }
  private fpsText(value: number | null, s: Settings) {
    return `${value === null ? '—' : Math.round(value)}${s.showUnit ? ' FPS' : ''}`;
  }
  private pingText(value: number | null, s: Settings) {
    return `${s.pingShowLabel ? `${translate(s.language,'ping.label')} ` : ''}${value === null ? '—' : Math.round(value)}${s.pingShowUnit ? ` ${translate(s.language,'common.ms')}` : ''}`;
  }
  apply(info: OverlayInfo, s: Settings) {
    const popup = this.popup, content = this.content, fps = this.fpsLabel, ping = this.pingLabel;
    if (!popup || popup.closed || !content || !fps || !ping) return;
    const generation = ++this.fontGeneration;
    const families = [...new Set([...(s.showFps ? [s.fontFamily] : []), ...(s.pingEnabled ? [s.pingFontFamily] : [])])];
    if (families.some((family) => !fontReady(popup.document, family))) {
      void Promise.all(families.map((family) => loadFont(popup.document, family))).then((loaded) => {
        // CSS already supplies a local fallback. A missing/unsupported bundled
        // font must not hide FPS, ping, or delay the first visible sample.
        if (loaded.every(Boolean) && this.popup === popup && generation === this.fontGeneration) this.apply(info,s);
      });
    }
    popup.document.documentElement.lang = s.language;
    Object.assign(fps.style, appearance(s)); Object.assign(ping.style, pingAppearance(s));
    fps.style.display = s.showFps ? 'block' : 'none';
    ping.style.display = s.pingEnabled ? 'block' : 'none';
    content.style.flexDirection = s.pingLayout === 'inline' ? 'row' : s.pingLayout === 'above' ? 'column-reverse' : 'column';
    content.style.alignItems = s.pingLayout === 'inline' ? 'center' : s.corner.endsWith('right') ? 'flex-end' : 'flex-start';
    content.style.gap = `${s.showFps && s.pingEnabled ? s.pingGap : 0}px`;
    content.style.transform = 'none';
    // Reserve five tabular digits once per appearance change. Number updates
    // only change text; neither IPC resizing nor layout probes run per sample.
    fps.textContent = this.fpsText(99999,s); ping.textContent = this.pingText(99999,s);
    const bounds = content.getBoundingClientRect();
    const fpsHeight = s.showFps ? s.fontSize * 1.2 + s.paddingY * 2 : 0;
    const pingHeight = s.pingEnabled ? s.pingFontSize * 1.2 + s.paddingY * 2 : 0;
    const floor = s.pingLayout === 'inline' ? Math.max(fpsHeight,pingHeight) : fpsHeight + pingHeight + (s.showFps && s.pingEnabled ? s.pingGap : 0);
    // Intrinsic sizing also works in Steam's about:blank quirks mode when its
    // previous viewport is only 12px high. Include room for text shadows.
    const naturalWidth = Math.max(1, Math.ceil(Math.max(bounds.width, content.scrollWidth || 0)) + 4);
    const naturalHeight = Math.max(1, Math.ceil(Math.max(bounds.height, content.scrollHeight || 0, floor)) + 4);
    const scale = Math.min(1, info.nScreenWidth / naturalWidth, info.nScreenHeight / naturalHeight);
    const width = Math.min(info.nScreenWidth, Math.ceil(naturalWidth * scale));
    const height = Math.min(info.nScreenHeight, Math.ceil(naturalHeight * scale));
    this.geometry = { width: naturalWidth, height: naturalHeight, requestedWidth: width, requestedHeight: height,
      beforeWidth: popup.innerWidth, beforeHeight: popup.innerHeight, right: s.corner.endsWith('right') };
    const x = s.corner.endsWith('right') ? info.nScreenWidth - s.offsetX - width : s.offsetX;
    const y = s.corner.startsWith('bottom') ? info.nScreenHeight - s.offsetY - height : s.offsetY;
    popup.SteamClient?.Window?.SetMinSize?.(1, 1);
    popup.SteamClient?.Window?.ResizeTo?.(width, height, false);
    popup.SteamClient?.Window?.MoveTo?.(Math.max(0, Math.min(info.nScreenWidth - width, x)), Math.max(0, Math.min(info.nScreenHeight - height, y)), false);
    this.fitViewport();
    fps.textContent = this.fpsText(this.lastFps,s); ping.textContent = this.pingText(this.lastPing,s);
  }
  render(fps: number | null, s: Settings, ping: number | null = null) {
    if (!this.fpsLabel || !this.pingLabel || !this.popup || this.popup.closed) return;
    this.lastFps = fps; this.lastPing = ping;
    const fpsText = this.fpsText(fps,s), pingText = this.pingText(ping,s);
    if (this.fpsLabel.textContent !== fpsText) this.fpsLabel.textContent = fpsText;
    if (this.pingLabel.textContent !== pingText) this.pingLabel.textContent = pingText;
  }
  close() {
    const popup = this.popup;
    this.cancelReveal?.(); this.cancelReveal = null;
    this.removeResize?.(); this.removeResize = null; this.geometry = null;
    this.popup = null; this.content = null; this.fpsLabel = null; this.pingLabel = null;
    this.lastFps = null; this.lastPing = null; this.key = ''; this.fontGeneration++;
    try { if (popup && !popup.closed) { popup.SteamClient?.Overlay?.SetWindowPinned?.(false); popup.close(); } }
    catch { /* Steam may have already destroyed its game browser. */ }
  }
}
