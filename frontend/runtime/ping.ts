import { findModuleExport } from 'millennium';

export type PingStatus = 'disabled' | 'waiting' | 'live' | 'unavailable' | 'stale';

export interface PingSample {
  status: PingStatus;
  value?: number;
}

interface NetworkSummary {
  appid?: unknown;
  active_connections?: unknown;
  main_cxn?: {
    connection_state?: unknown;
    ping_ms?: unknown;
  };
}

interface NetworkStore {
  BeginAppSummaryUpdates(appId: number): void;
  EndAppSummaryUpdates(appId: number): void;
  GetAppSummaryObserved(appId: number): unknown;
}

interface StoreSession {
  store: NetworkStore;
  read: NetworkStore['GetAppSummaryObserved'];
  end: NetworkStore['EndAppSummaryUpdates'];
}

const freshnessMs = 10_000;

function isStore(value: unknown): value is NetworkStore {
  try {
    const store = value as NetworkStore | null;
    return store !== null && typeof store === 'object'
      && typeof store.BeginAppSummaryUpdates === 'function'
      && typeof store.EndAppSummaryUpdates === 'function'
      && typeof store.GetAppSummaryObserved === 'function';
  } catch {
    return false;
  }
}

function findStore(): NetworkStore | undefined {
  try {
    const existing = typeof window === 'undefined' ? undefined
      : (window as unknown as { NetworkDiagnosticsStore?: unknown }).NetworkDiagnosticsStore;
    if (isStore(existing)) return existing;
    const constructor = findModuleExport((candidate: unknown) => {
      try {
        return typeof candidate === 'function'
          && typeof (candidate as unknown as { Get?: unknown }).Get === 'function'
          && isStore(candidate.prototype);
      } catch {
        return false;
      }
    }) as { Get(): unknown } | undefined;
    const store = constructor?.Get();
    return isStore(store) ? store : undefined;
  } catch {
    return undefined;
  }
}

function pingValue(summary: unknown, appId: number): number | undefined {
  if (summary === null || typeof summary !== 'object') return undefined;
  const value = summary as NetworkSummary;
  if (value.appid !== appId || typeof value.active_connections !== 'number'
    || !Number.isInteger(value.active_connections) || value.active_connections <= 0
    || value.main_cxn?.connection_state !== 3) return undefined;
  const ping = value.main_cxn.ping_ms;
  return typeof ping === 'number' && Number.isFinite(ping) && ping >= 0 && ping <= 60_000
    ? ping : undefined;
}

/**
 * Shares Steam's NetworkDiagnosticsStore subscription (sp.js, module 55566).
 * Its app summary exposes main_cxn.ping_ms, the round-trip latency displayed
 * by Steam's network overlay. It is available only for participating games.
 */
export class SteamPing {
  private appId = 0;
  private session?: StoreSession;
  private lastSummary: unknown;
  private receivedAt?: number;
  private sample: PingSample = { status: 'disabled' };

  start(appId: number): void {
    if (this.appId === appId && this.sample.status !== 'disabled') return;
    this.stop();
    if (!Number.isInteger(appId) || appId <= 0 || appId > 0xffff_ffff) {
      this.sample = { status: 'unavailable' };
      return;
    }
    this.appId = appId;
    this.sample = { status: 'waiting' };
    const store = findStore();
    if (!store) {
      this.sample = { status: 'unavailable' };
      return;
    }
    try {
      // A cached summary may predate this game session. Only a new callback,
      // which replaces the object, establishes freshness for this subscriber.
      const read = store.GetAppSummaryObserved;
      const end = store.EndAppSummaryUpdates;
      this.lastSummary = read.call(store, appId);
      store.BeginAppSummaryUpdates(appId);
      this.session = { store, read, end };
      this.read();
    } catch {
      this.release();
      this.sample = { status: 'unavailable' };
    }
  }

  read(now = Date.now()): PingSample {
    if (!this.session) return { ...this.sample };
    try {
      const summary = this.session.read.call(this.session.store, this.appId);
      if (summary !== this.lastSummary) {
        this.lastSummary = summary;
        const value = pingValue(summary, this.appId);
        this.receivedAt = value === undefined ? undefined : now;
        this.sample = value === undefined ? { status: 'waiting' } : { status: 'live', value };
      }
      if (this.sample.status === 'live' && this.receivedAt !== undefined
        && (!Number.isFinite(now) || now - this.receivedAt >= freshnessMs)) {
        this.sample = { status: 'stale' };
      }
    } catch {
      this.release();
      this.sample = { status: 'unavailable' };
    }
    return { ...this.sample };
  }

  stop(): void {
    this.release();
    this.appId = 0;
    this.lastSummary = undefined;
    this.receivedAt = undefined;
    this.sample = { status: 'disabled' };
  }

  private release(): void {
    // Drop ownership before calling Steam, even if its cleanup throws or
    // invokes code that calls stop() again. Never clear Steam's shared cache.
    const session = this.session;
    this.session = undefined;
    if (session) {
      try {
        session.end.call(session.store, this.appId);
      } catch {
        // Steam may be unloading this context or changing its store shape.
      }
    }
  }
}
