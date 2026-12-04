import { definePlugin, toaster } from 'millennium';
import { SettingsPage } from './settings/SettingsPage';
import { CounterController } from './runtime/controller';
import { installContextMenuAnchorFix } from './runtime/context-menu';
import { version } from './version';

export default definePlugin(() => {
  const noticeWindow = window as Window & { __fpsOverlayPlusRestartNotice?: boolean };
  const controller = new CounterController(undefined, (body) => {
    if (noticeWindow.__fpsOverlayPlusRestartNotice) return;
    try {
      toaster.toast({ title: 'FPS Overlay+', body, duration: 12000, playSound: false, showToast: true });
      noticeWindow.__fpsOverlayPlusRestartNotice = true;
    } catch { /* The persistent instruction remains available in settings. */ }
  });
  const removeMenuFix = installContextMenuAnchorFix();
  void controller.initialize();
  const props = {
    icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 17V7h18v10H3Zm4-5 3-3m-3 3 3 3m7-6-3 6" stroke="currentColor" strokeWidth="1.6" /></svg>,
    titleView: <span>FPS Overlay+</span>,
    title: 'FPS Overlay+',
    version,
    content: <SettingsPage controller={controller} />,
    onDismount: () => { removeMenuFix(); controller.dispose(); },
  };
  return props;
});
