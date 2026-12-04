import type { Settings } from '../config';
import type { TranslationKey, TranslationParams } from '../i18n';
import type { PingSample } from './ping';
export interface AccessDiagnostic {
  state: 'ready' | 'setupRequired' | 'restartRequired' | 'unsupported' | 'unknown';
  tokenHasGroup: boolean;
  isGroupMember: boolean;
  elevated: boolean;
  error: number;
  autoAttempted: boolean;
  setupState: 'idle' | 'prompting' | 'running' | 'complete' | 'cancelled' | 'failed';
  setupError: number;
  busy: boolean;
  applicable: boolean;
}
export interface Snapshot {
  settings: Settings;
  phase: 'loading' | 'disabled' | 'waiting' | 'collecting' | 'live' | 'error' | 'preview';
  message: string;
  messageKey?: TranslationKey;
  messageArgs?: TranslationParams;
  saving: boolean;
  access?: AccessDiagnostic;
  fps?: {
    status: 'disabled' | 'waiting' | 'live' | 'error';
    value?: number;
    messageKey?: TranslationKey;
    messageArgs?: TranslationParams;
  };
  ping?: PingSample;
  game?: { appId: number; name: string; pid: number };
}
export interface SettingsController {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Snapshot;
  update: (patch: Partial<Settings>) => void;
  retry: () => void;
  setupAccess?: () => void;
}
export interface OverlayInfo {
  appID: number; eBrowserType: number; gameID: string; nBrowserID: number;
  nScreenHeight: number; nScreenWidth: number; unPID: number;
}
export interface Bridge {
  get_settings(): Promise<unknown>;
  save_settings(encoded: string): Promise<boolean>;
  resolve_counter(installFolder: string, appId: number): Promise<unknown>;
  start_counter(installFolder: string, appId: number, expectedPid: number): Promise<unknown>;
  read_counter(): Promise<unknown>;
  stop_counter(): Promise<boolean>;
  get_access_status?(): Promise<unknown>;
  auto_request_access_setup?(): Promise<unknown>;
  request_access_setup?(): Promise<unknown>;
}
