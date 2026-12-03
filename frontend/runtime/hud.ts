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
      GetWindowDimensions?(): Promise<{ x: number; y: number; width: number; height: number }>;
    };
  };
}
type Motion = { done: Promise<void>; cancel(): number };
type Placement = { width: number; height: number; x: number; y: number };
type HudContent = {
  content: HTMLDivElement; fps: HTMLSpanElement; ping: HTMLSpanElement;
  fpsValue: HTMLSpanElement; pingValue: HTMLSpanElement;
  fpsUnit: HTMLSpanElement; pingPrefix: HTMLSpanElement; pingUnit: HTMLSpanElement;
};

export class SteamHud {
  private popup: HudWindow | null = null;
  private content: HTMLDivElement | null = null;
  private fpsLabel: HTMLSpanElement | null = null;
  private pingLabel: HTMLSpanElement | null = null;
  private parts: HudContent | null = null;
  private partsKey = '';
  private lastFps: number | null = null;
  private lastPing: number | null = null;
  private key = '';
  private fontGeneration = 0;
  private cancelReveal: (() => void) | null = null;
  private removeResize: (() => void) | null = null;
  private motion: Motion | null = null;
  private retired = new Set<() => void>();
  private serial = 0;
  private openGeneration = 0;
  private placement: Placement | null = null;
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
    // Opacity is an optional native presentation enhancement. A missing bridge
    // must never prevent an otherwise usable HUD from appearing.
    try {
      const overlay = popup.SteamClient?.Overlay;
      if (overlay?.SetWindowAlpha) { overlay.SetWindowAlpha(value); return true; }
    } catch { /* Default opacity is usable. */ }
    return false;
  }
  private opacity(popup: HudWindow, content: HTMLElement) {
    try {
      const value = Number.parseFloat(popup.getComputedStyle(content).opacity);
      if (Number.isFinite(value)) return Math.max(0, Math.min(1, value));
    } catch { /* A destroyed popup no longer has computed styles. */ }
    const value = Number.parseFloat(content.style.opacity);
    return Number.isFinite(value) ? value : 1;
  }
  private fade(popup: HudWindow, content: HTMLElement, from: number, to: number): Motion {
    let animation: Animation | undefined, timer = 0, completed = false;
    let resolve!: () => void;
    const done = new Promise<void>((finish) => { resolve = finish; });
    const complete = (value = to) => {
      if (completed) return;
      completed = true;
      content.style.opacity = String(value);
      window.clearTimeout(timer);
      try { animation?.cancel(); } catch { /* CEF may have destroyed its surface. */ }
      resolve();
    };
    const reduced = popup.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    content.style.opacity = String(to);
    if (!reduced && Math.abs(from - to) > 0.001 && typeof content.animate === 'function') {
      try {
        animation = content.animate([{ opacity: from }, { opacity: to }], { duration: 140, easing: 'ease-in-out' });
        // Only the compositor changes opacity. No native calls or JS callbacks
        // run for individual animation frames. Suspended CEF still cleans up.
        timer = window.setTimeout(() => complete(), 220);
        void animation.finished.then(() => complete(), () => complete());
      } catch { complete(); }
    } else complete();
    return { done, cancel: () => { const value = this.opacity(popup, content); complete(value); return value; } };
  }
  private styleContent(content: HTMLElement, fps: HTMLElement, ping: HTMLElement, s: Settings) {
    Object.assign(fps.style, appearance(s)); Object.assign(ping.style, pingAppearance(s));
    fps.style.display = s.showFps ? 'block' : 'none';
    ping.style.display = s.pingEnabled ? 'block' : 'none';
    content.style.flexDirection = s.pingLayout === 'inline' ? 'row' : s.pingLayout === 'above' ? 'column-reverse' : 'column';
    content.style.alignItems = s.pingLayout === 'inline' ? 'center' : s.corner.endsWith('right') ? 'flex-end' : 'flex-start';
    content.style.gap = `${s.showFps && s.pingEnabled ? s.pingGap : 0}px`;
  }
  private setPart(part: HTMLElement, text: string, visible: boolean) {
    const inner = part.firstElementChild as HTMLElement;
    if (inner.textContent !== text) inner.textContent = text;
    part.setAttribute('aria-hidden', String(!visible));
    part.style.gridTemplateColumns = visible ? '1fr' : '0fr';
    part.style.opacity = visible ? '1' : '0';
  }
  private syncParts(s: Settings) {
    const parts = this.parts;
    if (!parts) return;
    const key = `${s.language}:${s.showUnit}:${s.pingShowLabel}:${s.pingShowUnit}`;
    if (key === this.partsKey) return;
    this.partsKey = key;
    this.setPart(parts.fpsUnit, ' FPS', s.showUnit);
    this.setPart(parts.pingPrefix, `${translate(s.language, 'ping.label')} `, s.pingShowLabel);
    this.setPart(parts.pingUnit, ` ${translate(s.language, 'common.ms')}`, s.pingShowUnit);
  }
  private createContent(doc: Document, s: Settings): HudContent {
    const content = doc.createElement('div'); content.setAttribute('data-hud-content', '');
    Object.assign(content.style, {
      all: 'initial', display: 'inline-flex', position: 'absolute', top: '2px', width: 'max-content', height: 'max-content', pointerEvents: 'none',
      maxWidth: 'none', maxHeight: 'none', boxSizing: 'border-box', flex: 'none', margin: '0', padding: '0', opacity: '0',
    });
    const fps = doc.createElement('span'), ping = doc.createElement('span');
    fps.setAttribute('data-metric', 'fps'); ping.setAttribute('data-metric', 'ping');
    for (const label of [fps, ping]) Object.assign(label.style, {
      all: 'initial', display: 'block', width: 'max-content', height: 'max-content', maxWidth: 'none', maxHeight: 'none', boxSizing: 'border-box', flex: 'none', margin: '0', pointerEvents: 'none',
    });
    const value = (metric: string) => {
      const span = doc.createElement('span'); span.setAttribute('data-value', metric);
      span.textContent = '—'; Object.assign(span.style, { all: 'unset', whiteSpace: 'pre' }); return span;
    };
    const part = (name: string, text: string, visible: boolean) => {
      const outer = doc.createElement('span'), inner = doc.createElement('span'); outer.setAttribute('data-label', name);
      Object.assign(outer.style, { all: 'unset', display: 'inline-grid', verticalAlign: 'baseline', minWidth: '0', overflow: 'hidden',
        transition: 'grid-template-columns 140ms ease-in-out, opacity 140ms ease-in-out' });
      Object.assign(inner.style, { all: 'unset', display: 'block', minWidth: '0', overflow: 'hidden', whiteSpace: 'pre' });
      outer.append(inner); this.setPart(outer, text, visible); return outer;
    };
    const fpsValue = value('fps'), pingValue = value('ping');
    const fpsUnit = part('fps-unit', ' FPS', s.showUnit);
    const pingPrefix = part('ping-prefix', `${translate(s.language, 'ping.label')} `, s.pingShowLabel);
    const pingUnit = part('ping-unit', ` ${translate(s.language, 'common.ms')}`, s.pingShowUnit);
    fps.append(fpsValue, fpsUnit); ping.append(pingPrefix, pingValue, pingUnit); content.append(fps, ping);
    this.styleContent(content, fps, ping, s);
    return { content, fps, ping, fpsValue, pingValue, fpsUnit, pingPrefix, pingUnit };
  }
  private reservedDimensions(doc: Document, s: Settings) {
    // Measure a separate full-label layout. Live token transitions and number
    // nodes stay untouched, while both label states share one native window.
    const parts = this.createContent(doc, { ...s, showUnit: true, pingShowLabel: true, pingShowUnit: true });
    parts.fpsValue.textContent = '99999'; parts.pingValue.textContent = '99999';
    Object.assign(parts.content.style, { position: 'fixed', left: '0', top: '0', right: 'auto', visibility: 'hidden', pointerEvents: 'none' });
    doc.body.append(parts.content);
    try { return this.dimensions(parts.content, s); }
    finally { parts.content.remove(); }
  }
  private dimensions(content: HTMLElement, s: Settings) {
    const bounds = content.getBoundingClientRect();
    const fpsHeight = s.showFps ? s.fontSize * 1.2 + s.paddingY * 2 : 0;
    const pingHeight = s.pingEnabled ? s.pingFontSize * 1.2 + s.paddingY * 2 : 0;
    const floor = s.pingLayout === 'inline' ? Math.max(fpsHeight, pingHeight) : fpsHeight + pingHeight + (s.showFps && s.pingEnabled ? s.pingGap : 0);
    return { width: Math.max(1, Math.ceil(Math.max(content.offsetWidth || bounds.width, content.scrollWidth || 0)) + 4),
      height: Math.max(1, Math.ceil(Math.max(content.offsetHeight || bounds.height, content.scrollHeight || 0, floor)) + 4) };
  }
  private place(info: OverlayInfo, s: Settings, natural: { width: number; height: number }): Placement {
    const scale = Math.min(1, info.nScreenWidth / natural.width, info.nScreenHeight / natural.height);
    const width = Math.min(info.nScreenWidth, Math.ceil(natural.width * scale));
    const height = Math.min(info.nScreenHeight, Math.ceil(natural.height * scale));
    const x = s.corner.endsWith('right') ? info.nScreenWidth - s.offsetX - width : s.offsetX;
    const y = s.corner.startsWith('bottom') ? info.nScreenHeight - s.offsetY - height : s.offsetY;
    return { width, height, x: Math.max(0, Math.min(info.nScreenWidth - width, x)), y: Math.max(0, Math.min(info.nScreenHeight - height, y)) };
  }
  private initialPlacement(info: OverlayInfo, s: Settings): Placement {
    const doc = window.document;
    if (doc?.body) {
      return this.place(info, s, this.reservedDimensions(doc, s));
    }
    // Shared JS contexts without a document still open directly at the target
    // corner. The hidden popup performs the exact intrinsic measurement next.
    return this.place(info, s, { width: 240, height: Math.ceil((s.fontSize + s.pingFontSize) * 1.2 + s.paddingY * 4 + s.pingGap + 4) });
  }
  private async prepareFonts(doc: Document | undefined, s: Settings) {
    if (!doc) return;
    const families = [...new Set([...(s.showFps ? [s.fontFamily] : []), ...(s.pingEnabled ? [s.pingFontFamily] : [])])];
    if (families.every((family) => fontReady(doc, family))) return;
    let timer = 0;
    try {
      await Promise.race([Promise.all(families.map((family) => loadFont(doc, family))),
        new Promise<void>((resolve) => { timer = window.setTimeout(resolve, 250); })]);
    } finally { window.clearTimeout(timer); }
  }
  private async settlePosition(popup: HudWindow) {
    const native = popup.SteamClient?.Window;
    if (!native?.GetWindowDimensions) return;
    // Only initial presentation checks native position. Correctly prepositioned
    // windows need one read; a delayed correction gets a bounded three retries.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.popup !== popup || popup.closed) return;
      let timer = 0;
      let request: ReturnType<NonNullable<typeof native.GetWindowDimensions>>;
      try { request = Promise.resolve(native.GetWindowDimensions()); } catch { return; }
      const actual = await Promise.race([request.catch(() => undefined),
        new Promise<undefined>((resolve) => { timer = window.setTimeout(() => resolve(undefined), 160); })]);
      window.clearTimeout(timer);
      if (!actual) return;
      const expected = this.placement;
      if (expected && Math.abs(actual.x - expected.x) <= 1 && Math.abs(actual.y - expected.y) <= 1 &&
          Math.abs(actual.width - expected.width) <= 1 && Math.abs(actual.height - expected.height) <= 1) return;
      if (attempt < 3) await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
    }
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
    const generation = this.openGeneration;
    for (const finish of [...this.retired]) finish();
    if (![info.nScreenWidth, info.nScreenHeight].every((value) => Number.isFinite(value) && value > 0)) {
      throw this.problem(settings, 'status.windowFailed', 'Steam screen dimensions');
    }
    // Bind a pinned Steam surface to the existing game overlay browser.
    await this.prepareFonts(window.document, settings);
    if (generation !== this.openGeneration) throw this.problem(settings, 'status.windowClosed');
    const initial = this.initialPlacement(info, settings);
    const params = new URLSearchParams({ createflags: '16', pid: String(info.unPID), browser: String(info.nBrowserID), browserType: String(info.eBrowserType), pinned: 'true' });
    const popup = window.open(`about:blank?${params}`, `FPSOverlayPlus_${info.unPID}_${info.nBrowserID}_${++this.serial}`,
      `width=${initial.width},height=${initial.height},left=${initial.x},top=${initial.y},resizable=yes,status=0,toolbar=0,menubar=0,location=0`) as HudWindow | null;
    if (!popup) throw this.problem(settings, 'status.windowFailed', 'Steam');
    this.popup = popup; this.key = `${info.unPID}:${info.nBrowserID}`;
    this.placement = initial;
    let hidden = this.alpha(popup, 0);
    for (let i = 0; i < 20 && !this.ready(popup); i++) {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
      if (!hidden) hidden = this.alpha(popup, 0);
    }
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
    this.parts = this.createContent(doc, settings); this.partsKey = '';
    this.content = this.parts.content; this.fpsLabel = this.parts.fps; this.pingLabel = this.parts.ping;
    doc.body.replaceChildren(this.content);
    const style = doc.createElement('style');
    style.textContent = '@media(prefers-reduced-motion:reduce){[data-label]{transition:none!important}}';
    doc.head?.append(style);
    const resized = () => this.fitViewport();
    popup.addEventListener?.('resize', resized);
    this.removeResize = () => popup.removeEventListener?.('resize', resized);
    popup.SteamClient?.Window?.SetKeyFocus?.(false);
    await this.prepareFonts(doc, settings);
    if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
    this.apply(info, settings);
    await this.settleLayout(popup);
    await this.settlePosition(popup);
    if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
    this.alpha(popup, 1);
    // The URL already pins the popup. Repeating SetWindowPinned(true) here
    // would ask Steam to run another native pin/show transition.
    await this.settleLayout(popup);
    await this.settlePosition(popup);
    if (popup.closed || this.popup !== popup) throw this.problem(settings, 'status.windowClosed');
    this.motion = this.fade(popup, this.content!, 0, 1);
  }
  apply(info: OverlayInfo, s: Settings, fontRefresh = false) {
    const popup = this.popup, content = this.content, fps = this.fpsLabel, ping = this.pingLabel;
    if (!popup || popup.closed || !content || !fps || !ping) return;
    const generation = ++this.fontGeneration;
    const families = [...new Set([...(s.showFps ? [s.fontFamily] : []), ...(s.pingEnabled ? [s.pingFontFamily] : [])])];
    if (families.some((family) => !fontReady(popup.document, family))) {
      void Promise.all(families.map((family) => loadFont(popup.document, family))).then((loaded) => {
        // CSS already supplies a local fallback. A missing/unsupported bundled
        // font must not hide FPS, ping, or delay the first visible sample.
        if (loaded.every(Boolean) && this.popup === popup && generation === this.fontGeneration) this.apply(info,s,true);
      });
    }
    popup.document.documentElement.lang = s.language;
    this.styleContent(content, fps, ping, s);
    this.syncParts(s);
    // Reserve five tabular digits once per appearance change. Number updates
    // only change text; neither IPC resizing nor layout probes run per sample.
    const natural = this.reservedDimensions(popup.document, s);
    // A font that arrives after the bounded preparation may refine glyphs, but
    // must not start a native movement while the counter is fading or visible.
    const { width, height, x, y } = fontRefresh && this.placement && (this.motion || content.style.opacity !== '0')
      ? this.placement : this.place(info, s, natural);
    const naturalWidth = natural.width, naturalHeight = natural.height;
    this.geometry = { width: naturalWidth, height: naturalHeight, requestedWidth: width, requestedHeight: height,
      beforeWidth: popup.innerWidth, beforeHeight: popup.innerHeight, right: s.corner.endsWith('right') };
    popup.SteamClient?.Window?.SetMinSize?.(1, 1);
    if (width !== this.placement?.width || height !== this.placement?.height) popup.SteamClient?.Window?.ResizeTo?.(width, height, false);
    if (x !== this.placement?.x || y !== this.placement?.y) popup.SteamClient?.Window?.MoveTo?.(x, y, false);
    this.placement = { width, height, x, y };
    this.fitViewport();
  }
  render(fps: number | null, s: Settings, ping: number | null = null) {
    if (!this.parts || !this.popup || this.popup.closed) return;
    this.lastFps = fps; this.lastPing = ping;
    this.syncParts(s);
    const fpsText = fps === null ? '—' : String(Math.round(fps)), pingText = ping === null ? '—' : String(Math.round(ping));
    if (this.parts.fpsValue.textContent !== fpsText) this.parts.fpsValue.textContent = fpsText;
    if (this.parts.pingValue.textContent !== pingText) this.parts.pingValue.textContent = pingText;
  }
  close() {
    this.openGeneration++;
    const popup = this.popup, content = this.content;
    const from = popup && content ? (this.motion?.cancel() ?? this.opacity(popup, content)) : 0;
    this.motion = null;
    this.cancelReveal?.(); this.cancelReveal = null;
    this.removeResize?.(); this.removeResize = null; this.geometry = null;
    this.popup = null; this.content = null; this.fpsLabel = null; this.pingLabel = null; this.parts = null; this.partsKey = ''; this.placement = null;
    this.lastFps = null; this.lastPing = null; this.key = ''; this.fontGeneration++;
    if (!popup || popup.closed) return;
    let finished = false, motion: Motion | undefined;
    const finish = () => {
      if (finished) return;
      finished = true; this.retired.delete(finish); motion?.cancel();
      try { if (!popup.closed) { popup.SteamClient?.Overlay?.SetWindowPinned?.(false); popup.close(); } }
      catch { /* Steam may have already destroyed its game browser. */ }
    };
    this.retired.add(finish);
    if (content && from > 0.001) {
      motion = this.fade(popup, content, from, 0);
      void motion.done.then(finish);
    } else finish();
  }
}
