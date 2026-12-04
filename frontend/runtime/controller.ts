import { defaults, normalize, type Settings } from '../config';
import { SteamHud } from './hud';
import { SteamGames } from './games';
import type { AccessDiagnostic, Bridge, OverlayInfo, SettingsController, Snapshot } from './types';
import { payload } from './payload';
import { SteamPing, type PingSample } from './ping';
import { translate, type TranslationKey, type TranslationParams } from '../i18n';
type Resolution = { ok: boolean; pid?: number; waiting?: boolean; error?: number; message?: string; reason?: string; detail?: string; stage?: 'process' | 'etw' | 'unknown' };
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
  private fpsTask: Promise<void> | undefined;
  private fpsTaskStarted: number | undefined;
  private fpsReadTask: Promise<void> | undefined;
  private fpsReadStarted: number | undefined;
  private nextFpsReadAt = 0;
  private fpsError: Error | undefined;
  private fpsValue: number | null = null;
  private fpsValueAt: number | undefined;
  private fpsRetryAt = 0;
  private fpsResolvedAt = 0;
  private preferredAppId: number | undefined;
  private lastDiscovery = 0;
  private lastOverlayDiscovery = 0;
  private saveQueue: Promise<unknown> = Promise.resolve();
  private lifecycle: Promise<unknown> = Promise.resolve();
  private events: { unregister(): void }[] = [];
  private accessTask: Promise<void> | undefined;
  private accessTimer = 0;
  private accessWait: (() => void) | undefined;
  private accessCause: 'preflight' | 'etw' | undefined;
  private accessAutoWanted = false;
  private automaticAccessAttempted = false;
  private restartNoticeSent = false;
  constructor(bridge?: Bridge, private notifyRestart?: (body: string) => void) { this.bridge = bridge ?? backend; }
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
    if (['status.permissionDenied','status.startGame','status.searchingGame','status.collecting','status.waitingGame','status.waitingOverlay'].includes(key)) {
      const accessKey = this.accessStatusKey();
      if (accessKey) key = accessKey;
    }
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
  private fpsEnabled() {
    const s = this.snapshot.settings;
    return !this.disposed && s.enabled && !s.hidden && s.showFps;
  }
  private accessStatusKey(): TranslationKey | undefined {
    const access = this.snapshot.access;
    if (!this.fpsEnabled() || !access?.applicable) return;
    if (access.busy) return 'status.permissionSetupRunning';
    if (access.state === 'restartRequired') return 'status.permissionRestartRequired';
    if (access.state === 'unsupported') return 'status.windowsRequired';
    if (access.state === 'unknown') return 'status.permissionCheckFailed';
    if (access.state !== 'setupRequired') return;
    if (access.setupState === 'cancelled') return 'status.permissionSetupCancelled';
    if (access.setupState === 'failed') return 'status.permissionSetupFailed';
    return 'status.permissionSetupRequired';
  }
  private readAccess(value: unknown): AccessDiagnostic {
    const data = payload<Partial<AccessDiagnostic>>(value) ?? {};
    const state = ['ready','setupRequired','restartRequired','unsupported','unknown'].includes(data.state ?? '') ? data.state! : 'unknown';
    const setupState = ['idle','prompting','running','complete','cancelled','failed'].includes(data.setupState ?? '') ? data.setupState! : 'idle';
    return {state, setupState, tokenHasGroup:data.tokenHasGroup === true, isGroupMember:data.isGroupMember === true,
      elevated:data.elevated === true, error:typeof data.error === 'number' && Number.isFinite(data.error) ? data.error : 0,
      setupError:typeof data.setupError === 'number' && Number.isFinite(data.setupError) ? data.setupError : 0,
      autoAttempted:data.autoAttempted === true, busy:setupState === 'prompting' || setupState === 'running', applicable:!!this.accessCause};
  }
  private publishAccess(access: AccessDiagnostic) {
    if (this.disposed) return;
    const previous = this.snapshot.access;
    this.publish({access});
    if (access.state === 'restartRequired' && this.fpsEnabled() && access.applicable && !this.restartNoticeSent) {
      this.restartNoticeSent = true;
      try { this.notifyRestart?.(translate(this.snapshot.settings.language, 'status.permissionRestartRequired')); } catch { /* The persistent status remains available. */ }
    }
    if (access.state === 'ready' && previous?.state !== 'ready') {
      this.fpsRetryAt = 0;
      if ((this.fpsError as (Error & {messageKey?:TranslationKey}) | undefined)?.messageKey === 'status.permissionDenied') this.fpsError = undefined;
    }
    if (this.fpsEnabled()) this.schedule(0);
  }
  private mayAutoSetup(access: AccessDiagnostic) {
    if (!this.fpsEnabled() || !this.accessAutoWanted || !this.accessCause || this.automaticAccessAttempted
      || access.autoAttempted || access.state !== 'setupRequired' || access.busy
      || access.setupState === 'cancelled' || access.setupState === 'failed') return false;
    // A game may have launched while the read-only diagnostic was in flight.
    // Once it is running, only a confirmed ETW access failure permits setup.
    if (this.accessCause === 'preflight') {
      try { return this.games.list().length === 0; } catch { return false; }
    }
    return this.accessCause === 'etw';
  }
  private async waitForAccess() {
    await new Promise<void>((resolve) => {
      this.accessWait = resolve;
      this.accessTimer = window.setTimeout(() => { this.accessWait = undefined; resolve(); }, 1000);
    });
  }
  private async pollAccess() {
    // UAC can remain open until the user responds. Keep this read-only check
    // alive while setup is pending, so a late response still reaches the UI.
    while (this.fpsEnabled()) {
      await this.waitForAccess();
      if (!this.fpsEnabled()) return;
      const access = this.readAccess(await this.bridge.get_access_status!());
      this.publishAccess(access);
      if (!access.busy) return;
    }
  }
  private async launchAccess(manual: boolean) {
    const operation = manual ? this.bridge.request_access_setup : this.bridge.auto_request_access_setup;
    if (!operation || !this.fpsEnabled()) return;
    const before = this.snapshot.access!;
    if (!manual) this.automaticAccessAttempted = true;
    this.publishAccess({...before, busy:true, setupState:'prompting', autoAttempted:before.autoAttempted || !manual});
    const result = payload<{state?:string;error?:number}>(await operation.call(this.bridge));
    if (!this.fpsEnabled()) return;
    if (result.state === 'launched' || result.state === 'running') {
      await this.pollAccess();
    } else if (result.state === 'notNeeded' || result.state === 'alreadyAttempted') {
      const access = this.readAccess(await this.bridge.get_access_status!());
      this.publishAccess(access);
      if (access.busy) await this.pollAccess();
    } else {
      this.publishAccess({...this.snapshot.access!, busy:false, setupState:result.state === 'cancelled' || result.error === 1223 ? 'cancelled' : 'failed', setupError:result.error ?? 0});
    }
  }
  private checkAccess(cause: 'preflight' | 'etw' | undefined, automatic: boolean) {
    if (!this.fpsEnabled() || !this.bridge.get_access_status) return;
    if (cause === 'etw' || this.accessCause !== 'etw') this.accessCause = cause;
    this.accessAutoWanted ||= automatic;
    if (this.accessTask) return;
    const task = (async () => {
      const access = this.readAccess(await this.bridge.get_access_status!());
      if (!this.fpsEnabled()) return;
      this.publishAccess(access);
      if (this.mayAutoSetup(access)) await this.launchAccess(false);
      else if (access.busy) await this.pollAccess();
    })().catch(() => {
      if (!this.fpsEnabled()) return;
      this.publishAccess(this.readAccess({state:'unknown', autoAttempted:this.automaticAccessAttempted}));
    }).finally(() => { if (this.accessTask === task) { this.accessTask = undefined; this.accessAutoWanted = false; } });
    this.accessTask = task;
  }
  setupAccess = () => {
    const access = this.snapshot.access;
    if (!this.fpsEnabled() || !access?.applicable || access.state !== 'setupRequired' || access.busy || this.accessTask
      || !this.bridge.get_access_status || !this.bridge.request_access_setup) return;
    const task = this.launchAccess(true).catch(() => {
      if (this.fpsEnabled()) this.publishAccess({...this.snapshot.access!, busy:false, setupState:'failed'});
    }).finally(() => { if (this.accessTask === task) this.accessTask = undefined; });
    this.accessTask = task;
  };
  async initialize() {
    try {
      const saved = payload<Record<string, unknown>>(await this.bridge.get_settings());
      const settings = normalize(saved);
      if (this.disposed) return;
      let game: ReturnType<SteamGames['list']>[number] | undefined;
      let discoveryReady = true;
      try { game = this.games.list()[0]; } catch { discoveryReady = false; }
      this.publish({ settings, game: game ? { ...game, pid: 0 } : undefined, phase: 'disabled',
        message: translate(settings.language, 'status.disabled'), messageKey:'status.disabled', fps:{status:'disabled'}, ping:{status:'disabled'} });
      // A fresh config must reach the backend before its enabled check in start_counter.
      if (typeof saved?.enabled !== 'boolean') await this.persist(settings);
      if (this.disposed) return;
      // Notification APIs vary between Steam releases. Polling remains available
      // if either optional registration is absent or not ready at startup.
      try {
        const event = SteamClient.Overlay?.RegisterForOverlayActivated?.((_overlayPid, appId, active) => {
          if (active) this.preferredAppId = appId;
          if (this.snapshot.settings.enabled) { this.lastDiscovery = 0; this.schedule(0); }
        });
        if (event) this.events.push(event);
      } catch { /* Game discovery also runs on the polling timer. */ }
      try {
        const event = SteamClient.GameSessions?.RegisterForAppLifetimeNotifications?.((notice) => {
          let game: ReturnType<SteamGames['list']>[number] | undefined;
          try { game = this.games.list().find((game) => game.appId === notice.unAppID); } catch { /* Retry discovery below. */ }
          if (!game && this.target?.appId !== notice.unAppID) return;
          if (notice.bRunning && game) this.preferredAppId = notice.unAppID;
          if (!this.snapshot.settings.enabled) this.publish({ game: game ? { ...game, pid: 0 } : undefined });
          if (this.snapshot.settings.enabled) this.retry();
        });
        if (event) this.events.push(event);
      } catch { /* Game discovery also runs on the polling timer. */ }
      if (settings.enabled) {
        this.checkAccess(!game && discoveryReady ? 'preflight' : undefined, !game && discoveryReady);
        this.retry();
      }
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
      this.resetFps();
      this.ping.stop();
      const generation = this.generation;
      void this.stop().catch((error) => { if (!this.disposed && generation === this.generation) this.fail(error); });
      let game: ReturnType<SteamGames['list']>[number] | undefined;
      try { game = this.games.list()[0]; } catch { /* Disabling must work while Steam discovery is unavailable. */ }
      this.publish({ game: game ? { ...game, pid: 0 } : undefined, phase: 'disabled', fps:{status:'disabled'}, ping:{status:'disabled'}, ...this.status(settings.hidden ? 'status.hidden' : 'status.disabled') });
    } else if (!before.enabled || before.hidden || settings.showFps !== before.showFps || settings.pingEnabled !== before.pingEnabled) {
      window.clearTimeout(this.saveTimer);
      void this.persist(settings).then(() => {
        let noGame = false;
        try { noGame = this.games.list().length === 0; } catch { /* Wait for game discovery. */ }
        this.checkAccess(noGame ? 'preflight' : undefined, noGame);
        this.retry();
      }).catch(() => undefined);
    } else if (this.info) {
      this.hud.apply(this.info, settings);
      if (settings.updateMs !== before.updateMs) { this.nextFpsReadAt = 0; this.schedule(0); }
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
    this.resetFps();
    if (this.snapshot.access?.applicable) this.checkAccess(this.accessCause, false);
    this.publish({ phase: 'waiting', fps:{status:this.snapshot.settings.showFps?'waiting':'disabled'}, ping:{status:this.snapshot.settings.pingEnabled?'waiting':'disabled'}, ...this.status('status.searchingGame') });
    // Collector cleanup is serialized with its startup, but must not delay the
    // independent Steam HUD or ping source while an earlier FPS call finishes.
    void this.stop().catch((error) => { if (this.active(generation)) this.fpsFailure(error, generation); });
    this.schedule(0, generation);
  };
  private resetFps() {
    this.fpsTask = undefined; this.fpsTaskStarted = undefined; this.fpsError = undefined; this.fpsValue = null; this.fpsValueAt = undefined;
    // An old read cannot be cancelled. Retain it across generations so retry
    // never submits a concurrent bridge read; its result is guarded below.
    this.nextFpsReadAt = 0;
    this.fpsRetryAt = 0; this.fpsResolvedAt = 0;
  }
  private fpsFailure(error: unknown, generation: number) {
    if (!this.active(generation)) return;
    this.fpsError = error instanceof Error ? error : new Error(String(error));
    this.captured = false; this.fpsValue = null; this.fpsValueAt = undefined;
    this.fpsRetryAt = Date.now() + 5000; this.fpsResolvedAt = 0;
  }
  private fpsSnapshot(): NonNullable<Snapshot['fps']> {
    if (!this.snapshot.settings.showFps) return {status:'disabled'};
    const now = performance.now();
    if (this.fpsValueAt !== undefined && now - this.fpsValueAt >= Math.max(1000, this.snapshot.settings.updateMs * 3)) this.fpsValue = null;
    if ((this.fpsTaskStarted !== undefined && now - this.fpsTaskStarted >= 5000)
      || (this.fpsReadStarted !== undefined && now - this.fpsReadStarted >= 5000)) {
      // Report the stalled source without abandoning an uncancellable call,
      // starting another collector or interrupting the independent ping HUD.
      this.fpsError = this.problem('status.fpsUnresponsive'); this.fpsValue = null;
    }
    const errorKey = (this.fpsError as (Error & {messageKey?:TranslationKey}) | undefined)?.messageKey;
    const accessKey = (!this.fpsError || errorKey === 'status.permissionDenied') ? this.accessStatusKey() : undefined;
    if (accessKey && !this.captured) {
      const access = this.snapshot.access!;
      return {status:access.busy ? 'waiting' : 'error', messageKey:accessKey,
        messageArgs:{code:access.setupError || access.error || (errorKey === 'status.permissionDenied' ? 5 : 0), stage:'etw'}};
    }
    if (this.fpsError) {
      const error = this.fpsError as Error & {messageKey?:TranslationKey;messageArgs?:TranslationParams};
      return {status:'error', messageKey:error.messageKey ?? 'status.unexpected',
        messageArgs:error.messageKey ? error.messageArgs : {detail:error.message}};
    }
    return this.fpsValue === null ? {status:'waiting', messageKey:this.target?.pid ? 'status.collecting' : 'status.waitingGame'}
      : {status:'live', value:this.fpsValue, messageKey:'status.live'};
  }
  private requestFps(target: Target, generation: number) {
    if (!this.snapshot.settings.showFps || this.fpsTask || Date.now() < this.fpsRetryAt
      || (this.captured && Date.now() - this.fpsResolvedAt < 5000)) return;
    const current = () => this.active(generation) && this.target === target;
    const task = this.prepareFps(target, generation).catch((error) => {
      if (!current()) return;
      this.fpsFailure(error, generation);
      void this.stop().catch(() => undefined);
    }).finally(() => {
      if (this.fpsTask === task) { this.fpsTask = undefined; this.fpsTaskStarted = undefined; }
      if (current()) this.schedule(0, generation);
    });
    this.fpsTask = task; this.fpsTaskStarted = performance.now();
  }
  private async prepareFps(target: Target, generation: number) {
    const current = () => this.active(generation) && this.target === target;
    const folder = await this.games.installFolder(target.appId);
    if (!current()) return;
    if (!folder) throw this.problem('status.readFolderFailed');
    const resolved = payload<Resolution>(await this.bridge.resolve_counter(folder, target.appId));
    if (!current()) return;
    if (!resolved.ok && !resolved.waiting) throw this.resolutionError(resolved);
    if (!resolved.ok || !Number.isInteger(resolved.pid) || resolved.pid! <= 0) {
      this.captured = false; this.fpsValue = null; this.fpsError = undefined;
      this.fpsRetryAt = Date.now() + 1000; target.pid = 0;
      await this.stop();
      return;
    }
    const pid = resolved.pid!;
    if (target.pid !== pid || !this.captured) {
      if (this.captured) { await this.stop(); if (!current()) return; }
      this.captured = false; this.fpsValue = null;
      target.pid = pid; target.folder = folder;
      this.publish({game:{appId:target.appId, name:target.name, pid}});
      const result = payload<Resolution>(await this.mutate(() => current()
        ? this.bridge.start_counter(folder, target.appId, pid) : Promise.resolve({ok:false, waiting:true})));
      // A new generation already queued stop() after this start. Adding another
      // stale stop here could run after, and terminate, its replacement collector.
      if (!current()) return;
      if (!result.ok) {
        if (result.waiting) { this.fpsRetryAt = Date.now() + 1000; target.pid = 0; return; }
        if (result.error === 5 && result.stage === 'etw') {
          this.checkAccess('etw', true);
          throw this.problem('status.permissionDenied', {code:5,stage:'etw'});
        }
        if (result.error === 5) {
          this.accessCause = undefined;
          if (this.snapshot.access) this.publish({access:{...this.snapshot.access, applicable:false}});
          throw this.problem(result.stage === 'process' ? 'status.processDenied' : 'status.startFailed', {code:5,stage:result.stage ?? 'unknown'});
        }
        throw result.reason ? this.resolutionError(result) : this.problem('status.startFailed', {code:result.error ?? 0, stage:result.stage ?? 'unknown'});
      }
      this.captured = true;
    }
    this.fpsError = undefined; this.fpsResolvedAt = Date.now(); this.fpsRetryAt = 0;
  }
  private requestFpsRead(target: Target, generation: number) {
    if (!this.snapshot.settings.showFps || !this.captured || this.fpsTask || this.fpsReadTask
      || performance.now() < this.nextFpsReadAt) return;
    this.fpsReadStarted = performance.now();
    this.nextFpsReadAt = this.fpsReadStarted + this.snapshot.settings.updateMs;
    const task = this.readFps(target, generation).finally(() => {
      if (this.fpsReadTask === task) { this.fpsReadTask = undefined; this.fpsReadStarted = undefined; }
      if (this.active(generation) && this.target === target) this.schedule(0, generation);
    });
    this.fpsReadTask = task;
  }
  private async readFps(target: Target, generation: number) {
    const pid = target.pid;
    const current = () => this.active(generation) && this.target === target && target.pid === pid;
    try {
      const sample = payload<{status:number;error?:number;fps?:number;pid?:number}>(await this.bridge.read_counter());
      if (!current()) return;
      if (sample.pid !== undefined && sample.pid !== target.pid) {
        this.captured = false; this.fpsValue = null; this.fpsValueAt = undefined;
        this.fpsRetryAt = Date.now() + 1000; this.fpsResolvedAt = 0;
        void this.stop().catch(() => undefined);
        return;
      }
      const valid = sample.status === 2 && typeof sample.fps === 'number' && Number.isFinite(sample.fps) && sample.fps > 0 && sample.fps < 10000;
      this.fpsValue = valid ? sample.fps! : null;
      this.fpsValueAt = valid ? performance.now() : undefined;
      if ((this.fpsError as (Error & {messageKey?:TranslationKey}) | undefined)?.messageKey === 'status.fpsUnresponsive') this.fpsError = undefined;
      if (sample.status === 4) {
        this.captured = false; this.fpsRetryAt = Date.now() + 1000; this.fpsResolvedAt = 0;
        if (sample.error) throw this.problem('status.stopped', {code:sample.error});
      }
    } catch (error) {
      if (!current()) return;
      this.fpsFailure(error, generation);
      void this.stop().catch(() => undefined);
    }
  }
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
        if (!game) {
          if (this.target || this.captured) void this.stop().catch(() => undefined);
          this.hud.close(); this.ping.stop(); this.info = undefined; this.target = undefined; this.captured = false;
          this.resetFps();
          const fps = this.fpsSnapshot();
          this.publish({ game: undefined, phase:fps.status === 'error' ? 'error' : 'waiting', fps, ping:{status:settings.pingEnabled?'waiting':'disabled'}, ...this.status('status.startGame') });
          this.schedule(2000, generation); return;
        }
        if (this.target?.appId !== game.appId) {
          void this.stop().catch((error) => { if (current()) this.fpsFailure(error, generation); });
          this.hud.close(); this.ping.stop(); this.info = undefined; this.captured = false;
          this.resetFps();
          this.target = {...game, pid:0, folder:''};
        }
        this.publish({ game: { ...game, pid:this.target!.pid } });
        this.lastDiscovery = Date.now();
      }
      const target = this.target!;
      if (settings.pingEnabled) this.ping.start(target.appId);
      this.requestFps(target, generation);
      // Overlay and game PIDs belong to different processes. Bind the surface by AppID.
      if (!this.info || !this.hud.matches(this.info) || Date.now() - this.lastOverlayDiscovery >= 5000) {
        const browsers = await SteamClient.Overlay.GetOverlayBrowserInfo() as OverlayInfo[];
        if (!current()) return;
        if (!Array.isArray(browsers)) throw this.problem('status.windowFailed', {detail:'Steam overlay browser list is not ready'});
        this.lastOverlayDiscovery = Date.now();
        const matches = browsers.filter((browser) => browser.appID === target.appId && browser.nScreenWidth > 0 && browser.nScreenHeight > 0);
        const info = matches.find((browser) => browser.nBrowserID === this.info?.nBrowserID && browser.unPID === this.info?.unPID) ?? matches[0];
        if (!info) {
          this.hud.close(); this.info = undefined;
          // Reading renews the collector lease while Steam creates its overlay browser.
          this.requestFpsRead(target, generation);
          // Observe latency while waiting too; an unread old summary must not
          // acquire a fresh timestamp when the overlay finally becomes ready.
          const ping: PingSample = settings.pingEnabled ? this.ping.read() : {status:'disabled'};
          const fps = this.fpsSnapshot();
          this.publish({ phase:fps.status === 'error' ? 'error' : 'waiting', fps, ping,
            ...this.status(fps.status === 'error' ? fps.messageKey! : 'status.waitingOverlay', fps.messageArgs) });
          this.schedule(1000, generation); return;
        }
        if (!this.hud.matches(info)) {
          const openedWith = this.snapshot.settings;
          try { await this.hud.open(info, openedWith); }
          catch (error) { this.hud.close(); this.info = undefined; throw error; }
          if (!current()) { this.hud.close(); return; }
          // Loading a bundled face can overlap an appearance/language edit.
          if (openedWith !== this.snapshot.settings) this.hud.apply(info, this.snapshot.settings);
        } else if (info.nScreenWidth !== this.info?.nScreenWidth || info.nScreenHeight !== this.info?.nScreenHeight) this.hud.apply(info, this.snapshot.settings);
        this.info = info;
      }
      this.requestFpsRead(target, generation);
      const ping: PingSample = settings.pingEnabled ? this.ping.read() : {status:'disabled'};
      const fps = this.fpsSnapshot();
      this.hud.render(this.fpsValue, this.snapshot.settings, ping.value ?? null);
      const phase = fps.status === 'error' ? 'error'
        : settings.showFps ? (fps.status === 'live' ? 'live' : 'collecting')
          : ping.status === 'live' ? 'live' : 'collecting';
      const status = this.status(fps.status === 'error' || (settings.showFps && fps.status === 'waiting') ? fps.messageKey!
        : phase === 'live' ? 'status.live' : `ping.status.${ping.status}`, fps.messageArgs);
      if (this.snapshot.phase !== phase || this.snapshot.message !== status.message || this.snapshot.fps?.status !== fps.status
        || this.snapshot.ping?.status !== ping.status || this.snapshot.ping?.value !== ping.value)
        this.publish({ phase, fps, ping, ...status });
      // A completed read refreshes the HUD immediately; the next read remains
      // tied to its start time. Only one read can be in flight at any time.
      const interval = Math.max(0, this.snapshot.settings.updateMs - (performance.now() - started));
      const nextRead = settings.showFps && this.captured && !this.fpsReadTask && !this.fpsTask
        ? Math.max(0, this.nextFpsReadAt - performance.now()) : interval;
      this.schedule(Math.min(interval, nextRead), generation);
    } catch (error) {
      if (!current()) return;
      // Steam may still be creating its browser or native bridge. Keep the
      // sources alive and rediscover instead of requiring a plugin restart.
      if (this.target) this.requestFpsRead(this.target, generation);
      const fps = this.fpsSnapshot();
      const ping: PingSample = settings.pingEnabled ? this.ping.read() : {status:'disabled'};
      const localized = error as {messageKey?:TranslationKey;messageArgs?:TranslationParams};
      const status = fps.status === 'error' ? this.status(fps.messageKey!, fps.messageArgs)
        : this.status(localized?.messageKey ?? 'status.windowFailed', localized?.messageKey ? localized.messageArgs : {detail:error instanceof Error ? error.message : String(error)});
      this.publish({phase:'error', fps, ping, ...status});
      this.schedule(1000, generation);
    }
    finally { this.busy = false; }
  }
  private fail(error: unknown) {
    if (this.disposed) return;
    this.generation++; window.clearTimeout(this.timer); this.games.cancel();
    this.hud.close(); this.captured = false; this.info = undefined;
    this.resetFps();
    this.ping.stop();
    void this.stop().catch(() => undefined);
    const localized = error as {messageKey?:TranslationKey;messageArgs?:TranslationParams};
    const status = this.status(localized?.messageKey ?? 'status.unexpected', localized?.messageKey ? localized.messageArgs : {detail:error instanceof Error ? error.message : String(error)});
    this.publish({ phase: 'error', saving: false, fps:{status:this.snapshot.settings.showFps?'error':'disabled', messageKey:status.messageKey, messageArgs:status.messageArgs}, ping:{status:'disabled'}, ...status });
  }
  dispose() {
    this.disposed = true; this.generation++; this.games.cancel();
    window.clearTimeout(this.timer); window.clearTimeout(this.saveTimer);
    window.clearTimeout(this.accessTimer); this.accessWait?.(); this.accessWait = undefined;
    for (const event of this.events) { try { event.unregister(); } catch { /* Steam may already be closing. */ } }
    this.hud.close(); this.ping.stop(); this.listeners.clear();
    void this.stop().catch(() => undefined);
    if (this.snapshot.saving) void this.persist(this.snapshot.settings).catch(() => undefined);
  }
}
