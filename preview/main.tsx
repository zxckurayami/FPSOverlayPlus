import { createRoot } from 'react-dom/client';
import { SettingsPage } from '../frontend/settings/SettingsPage';
import { defaults, normalize, type Settings } from '../frontend/config';
import type { SettingsController, Snapshot } from '../frontend/runtime/types';
let saved = {};
try { saved = JSON.parse(localStorage.getItem('fps-overlay-preview') ?? '{}'); } catch { /* defaults */ }
const params = new URLSearchParams(location.search);
let snapshot: Snapshot = {
  settings: normalize(saved), phase: 'preview', message: '', messageKey: 'preview.browser', saving: false,
  ...(params.has('game') ? { game: { appId: 730, name: 'Counter-Strike 2', pid: 1234 } } : {}),
};
const listeners = new Set<() => void>();
const controller: SettingsController = {
  subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  getSnapshot: () => snapshot,
  update(patch: Partial<Settings>) {
    snapshot = { ...snapshot, settings: normalize({ ...snapshot.settings, ...patch }) };
    document.documentElement.lang = snapshot.settings.language;
    localStorage.setItem('fps-overlay-preview', JSON.stringify(snapshot.settings));
    listeners.forEach((listener) => listener());
  },
  retry() {},
};
if (params.has('defaults')) { snapshot.settings = { ...defaults }; }
document.documentElement.lang = snapshot.settings.language;
createRoot(document.getElementById('root')!).render(<SettingsPage controller={controller} />);
