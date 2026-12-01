import { defaults, normalize, type Settings } from '../config';
import { SteamHud } from './hud';
import { SteamGames } from './games';
import type { Bridge, OverlayInfo, SettingsController, Snapshot } from './types';
import { payload } from './payload';
import { SteamPing, type PingSample } from './ping';
import { translate, type TranslationKey, type TranslationParams } from '../i18n';
type Resolution = { ok: boolean; pid?: number; waiting?: boolean; error?: number; message?: string; reason?: string; detail?: string };
type Target = { appId: number; name: string; pid: number; folder: string };
export class CounterController implements SettingsController {
  private bridge: Bridge;
  private listeners = new Set<() => void>();
  private snapshot: Snapshot = { settings: { ...defaults }, phase: 'loading', message: translate('en', 'status.loading'), messageKey: 'status.loading', saving: false };
  private timer = 0;
  private saveTimer = 0;
  private generation = 0;
  private disposed = false;
  private busy = false;
  private hud = new SteamHud();
  private ping = new SteamPing();
  private games = new SteamGames();
  private target: Target | undefined;
  private info: OverlayInfo | undefined;
  private captured = false;
  private preferredAppId: number | undefined;
  private lastDiscovery = 0;
  private lastOverlayDiscovery = 0;
  private saveQueue: Promise<unknown> = Promise.resolve();
  private lifecycle: Promise<unknown> = Promise.resolve();
  private events: { unregister(): void }[] = [];
  constructor(bridge?: Bridge) { this.bridge = bridge ?? backend; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.snapshot;
  private publish(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private active(generation: number) {
    const settings = this.snapshot.settings;
    return !this.disposed && generation === this.generation && settings.enabled && !settings.hidden && (settings.showFps || settings.pingEnabled);
  }
  private status(key: TranslationKey, args?: TranslationParams): Pick<Snapshot, 'message' | 'messageKey' | 'messageArgs'> {
    return {messageKey: key, messageArgs: args, message: translate(this.snapshot.settings.language, key, args)};
  }
  private problem(key: TranslationKey, args?: TranslationParams): Error {
    return Object.assign(new Error(translate(this.snapshot.settings.language, key, args)), {messageKey:key,messageArgs:args});
  }
  private resolutionError(result: Resolution): Error {
    const reasons: Record<string, TranslationKey> = {
      invalidGame: 'status.invalidGame', readFolderFailed: 'status.readFolderFailed', nativeMissing: 'status.nativeMissing',
      nativeLoadFailed: 'status.nativeLoadFailed', windowsRequired: 'status.windowsRequired', disabled: 'status.disabled',
    };
    return this.problem(reasons[result.reason ?? ''] ?? 'status.resolveFailed', {detail:result.detail ?? result.message ?? ''});
  }
  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.catch(() => undefined).then(operation);
    this.lifecycle = result.catch(() => undefined);
    return result;
  }
  private stop() { return this.mutate(() => this.bridge.stop_counter()); }
  async initialize() {
    try {
      const settings = normalize(payload(await this.bridge.get_settings()));
      if (this.disposed) return;
      const game = this.games.list()[0];
      this.publish({ settings, game: game ? { ...game, pid: 0 } : undefined, phase: 'disabled',
        message: translate(settings.language, 'status.disabled'), messageKey:'status.disabled', ping:{status:'disabled'} });
      this.events.push(SteamClient.Overlay.RegisterForOverlayActivated((_overlayPid, appId, active) => {
        if (active) this.preferredAppId = appId;
        if (this.snapshot.settings.enabled && this.snapshot.phase !== 'error') { this.lastDiscovery = 0; this.schedule(0); }
      }));
      this.events.push(SteamClient.GameSessions.RegisterForAppLifetimeNotifications((notice) => {
        const game = this.games.list().find((game) => game.appId === notice.unAppID);
        if (!game && this.target?.appId !== notice.unAppID) return;
        if (notice.bRunning && game) this.preferredAppId = notice.unAppID;
        if (!this.snapshot.settings.enabled) {
          const running = this.games.list()[0];
          this.publish({ game: running ? { ...running, pid: 0 } : undefined });
        }
        if (this.snapshot.settings.enabled) this.retry();
      }));
      if (settings.enabled) this.retry();
    } catch (error) { this.fail(error); }
  }
  update = (patch: Partial<Settings>) => {
    const before = this.snapshot.settings;
    const settings = normalize({ ...before, ...patch });
    this.publish({ settings, saving: true, ...(this.snapshot.messageKey ? {
      message: translate(settings.language, this.snapshot.messageKey, this.snapshot.messageArgs),
    } : {}) });
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => { void this.persist(settings).catch(() => undefined); }, 300);
    if (!settings.enabled || settings.hidden || (!settings.showFps && !settings.pingEnabled)) {
      this.generation++; window.clearTimeout(this.timer); this.games.cancel();
      this.hud.close(); this.captured = false; this.info = undefined; this.target = undefined;
      this.ping.stop();
      const generation = this.generation;
      void this.stop().catch((error) => { if (!this.disposed && generation === this.generation) this.fail(error); });
      const game = this.games.list()[0];
      this.publish({ game: game ? { ...game, pid: 0 } : undefined, phase: 'disabled', ping:{status:'disabled'}, ...this.status(settings.hidden ? 'status.hidden' : 'status.disabled') });
    } else if (!before.enabled || before.hidden || settings.showFps !== before.showFps || settings.pingEnabled !== before.pingEnabled) {
      window.clearTimeout(this.saveTimer);
      void this.persist(settings).then(() => this.retry()).catch(() => undefined);
    } else if (this.info) {
      this.hud.apply(this.info, settings);
      if (settings.updateMs !== before.updateMs) this.schedule(0);
    }
  };
  private async persist(settings: Settings) {
    const encoded = JSON.stringify(settings);
    this.saveQueue = this.saveQueue.catch(() => undefined).then(async () => {
      if (!(await this.bridge.save_settings(encoded))) throw this.problem('status.saveFailed');
    });
    try { await this.saveQueue; if (!this.disposed && this.snapshot.settings === settings) this.publish({ saving: false }); }
    catch (error) { this.fail(error); throw error; }
  }
  retry = () => {
    if (!this.active(this.generation)) return;
    const generation = ++this.generation;
    this.games.cancel(); this.hud.close(); this.ping.stop(); this.captured = false; this.info = undefined; this.target = undefined; this.lastDiscovery = 0; this.lastOverlayDiscovery = 0;
    this.publish({ phase: 'waiting', ping:{status:this.snapshot.settings.pingEnabled?'waiting':'disabled'}, ...this.status('status.searchingGame') });
    void this.stop().then(() => this.schedule(0, generation)).catch((error) => { if (this.active(generation)) this.fail(error); });
  };
  private schedule(delay: number, generation = this.generation) {
    if (!this.active(generation)) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { void this.tick(generation); }, delay);
  }
  private async tick(generation: number) {
    const settings = this.snapshot.settings;
    const current = () => this.active(generation);
    if (!current()) return;
    if (this.busy) { this.schedule(100, generation); return; }
    this.busy = true;
    const started = performance.now();
    try {
      if (!this.target || Date.now() - this.lastDiscovery >= 5000) {
        const games = this.games.list();
        const appId = this.preferredAppId ?? this.games.mainAppId();
        const game = games.find((game) => game.appId === appId) ?? games.find((game) => game.appId === this.target?.appId) ?? games[0];
        const folder = game ? (settings.showFps ? await this.games.installFolder(game.appId) : '') : undefined;
        if (!current()) return;
        const resolved = game && folder && settings.showFps ? payload<Resolution>(await this.bridge.resolve_counter(folder, game.appId)) : undefined;
        if (!current()) return;
        if (resolved && !resolved.ok && !resolved.waiting) throw this.resolutionError(resolved);
        if (!game || (settings.showFps && (!folder || !resolved?.pid || !resolved.ok))) {
          if (this.target || this.captured) await this.stop();
          if (!current()) return;
          this.hud.close(); this.ping.stop(); this.info = undefined; this.target = undefined; this.captured = false;
          this.publish({ game: game ? { ...game, pid: 0 } : undefined, phase: 'waiting', ping:{status:settings.pingEnabled?'waiting':'disabled'}, ...this.status(game ? 'status.waitingGame' : 'status.startGame') });
          this.schedule(2000, generation); return;
        }
        const pid = settings.showFps ? resolved!.pid! : 0;
        const changed = this.target?.pid !== pid || this.target?.appId !== game.appId;
        if (changed) {
          await this.stop(); if (!current()) return;
          this.hud.close(); this.ping.stop(); this.info = undefined; this.captured = false;
        }
        this.target = { ...game, pid, folder:folder ?? '' };
        this.publish({ game: { ...game, pid } });
        this.lastDiscovery = Date.now();
      }
      const target = this.target;
      if (settings.pingEnabled) this.ping.start(target.appId);
      if (settings.showFps && !this.captured) {
        const result = payload<Resolution>(await this.mutate(() => current()
          ? this.bridge.start_counter(target.folder, target.appId, target.pid) : Promise.resolve({ ok: false })));
        if (!current()) { await this.stop(); return; }
        if (!result.ok) {
          if (result.waiting) { this.target = undefined; this.schedule(1000, generation); return; }
          throw result.error === 5 ? this.problem('status.permissionDenied')
            : result.reason ? this.resolutionError(result) : this.problem('status.startFailed', {code:result.error ?? 0});
        }
        this.captured = true;
      }
      // Overlay and game PIDs belong to different processes. Bind the surface by AppID.
      if (!this.info || !this.hud.matches(this.info) || Date.now() - this.lastOverlayDiscovery >= 5000) {
        const browsers = await SteamClient.Overlay.GetOverlayBrowserInfo() as OverlayInfo[];
        if (!current()) return;
        this.lastOverlayDiscovery = Date.now();
        const matches = browsers.filter((browser) => browser.appID === target.appId && browser.nScreenWidth > 0 && browser.nScreenHeight > 0);
        const info = matches.find((browser) => browser.nBrowserID === this.info?.nBrowserID && browser.unPID === this.info?.unPID) ?? matches[0];
        if (!info) {
          this.hud.close(); this.info = undefined;
          // Reading renews the collector lease while Steam creates its overlay browser.
          if (this.captured) await this.bridge.read_counter(); if (!current()) return;
          // Observe latency while waiting too; an unread old summary must not
          // acquire a fresh timestamp when the overlay finally becomes ready.
          const ping: PingSample = settings.pingEnabled ? this.ping.read() : {status:'disabled'};
          this.publish({ phase: 'waiting', ping, ...this.status('status.waitingOverlay') });
          this.schedule(1000, generation); return;
        }
        if (!this.hud.matches(info)) {
          const openedWith = this.snapshot.settings;
          await this.hud.open(info, openedWith);
          if (!current()) { this.hud.close(); return; }
          // Loading a bundled face can overlap an appearance/language edit.
          if (openedWith !== this.snapshot.settings) this.hud.apply(info, this.snapshot.settings);
        } else if (info.nScreenWidth !== this.info?.nScreenWidth || info.nScreenHeight !== this.info?.nScreenHeight) this.hud.apply(info, this.snapshot.settings);
        this.info = info;
      }
      const sample = settings.showFps ? payload<{ status: number; error?: number; fps?: number; pid?: number }>(await this.bridge.read_counter()) : {status:0};
      if (!current()) return;
      const valid = sample.status === 2 && typeof sample.fps === 'number' && Number.isFinite(sample.fps) && sample.fps > 0 && sample.fps < 10000;
      const ping: PingSample = settings.pingEnabled ? this.ping.read() : {status:'disabled'};
      this.hud.render(valid ? sample.fps! : null, this.snapshot.settings, ping.value ?? null);
      if (sample.status === 4) { this.captured = false; if (sample.error) throw this.problem('status.stopped', {code:sample.error}); }
      const phase = valid || ping.status === 'live' ? 'live' : 'collecting';
      const status = this.status(phase === 'live' ? 'status.live' : settings.showFps ? 'status.collecting' : `ping.status.${ping.status}`);
      if (this.snapshot.phase !== phase || this.snapshot.message !== status.message || this.snapshot.ping?.status !== ping.status || this.snapshot.ping?.value !== ping.value)
        this.publish({ phase, ping, ...status });
      // Keep the selected cadence instead of adding an entire interval after
      // every bridge round trip. One awaited tick at a time prevents a backlog.
      this.schedule(Math.max(0, this.snapshot.settings.updateMs - (performance.now() - started)), generation);
    } catch (error) { if (current()) this.fail(error); }
    finally { this.busy = false; }
  }
  private fail(error: unknown) {
    if (this.disposed) return;
    this.generation++; window.clearTimeout(this.timer); this.games.cancel();
    this.hud.close(); this.captured = false; this.info = undefined;
    this.ping.stop();
    void this.stop().catch(() => undefined);
    const localized = error as {messageKey?:TranslationKey;messageArgs?:TranslationParams};
    this.publish({ phase: 'error', saving: false, ping:{status:'disabled'}, ...this.status(localized?.messageKey ?? 'status.unexpected', localized?.messageKey ? localized.messageArgs : {detail:error instanceof Error ? error.message : String(error)}) });
  }
  dispose() {
    this.disposed = true; this.generation++; this.games.cancel();
    window.clearTimeout(this.timer); window.clearTimeout(this.saveTimer);
    for (const event of this.events) event.unregister();
    this.hud.close(); this.ping.stop(); this.listeners.clear();
    void this.stop().catch(() => undefined);
    if (this.snapshot.saving) void this.persist(this.snapshot.settings).catch(() => undefined);
  }
}
