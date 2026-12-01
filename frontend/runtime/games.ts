import { Router } from 'millennium';

export interface RunningGame { appId: number; name: string }
type InstallDetails = { strInstallFolder?: string };

// Read Steam's existing local app state. Do not replace its single overview callback.
export function runningGames(): RunningGame[] {
  const apps = Router.RunningApps;
  if (!Array.isArray(apps)) return [];
  return apps.flatMap((app) => {
    const id = Number(app.appid);
    const overview = window.appStore?.GetAppOverviewByAppID(id);
    // Application (2), Tool (4), shortcuts and remote sessions are excluded.
    return overview?.app_type === 1 && overview.local_per_client_data?.display_status === 4
      ? [{ appId: id, name: overview.display_name }] : [];
  });
}

export class SteamGames {
  private pending = new Set<() => void>();
  list = runningGames;
  mainAppId() { return Number(Router.MainRunningApp?.appid) || undefined; }
  async installFolder(appId: number): Promise<string | undefined> {
    const cached = window.appDetailsStore?.GetAppDetails(appId) as InstallDetails | undefined;
    if (cached?.strInstallFolder) return cached.strInstallFolder;
    return new Promise((resolve) => {
      let subscription: { unregister(): void } | undefined;
      let finished = false;
      const finish = (folder?: string) => {
        if (finished) return;
        finished = true; window.clearTimeout(timer);
        try { subscription?.unregister(); } catch { /* Steam may already be closing. */ }
        this.pending.delete(cancel); resolve(folder);
      };
      const cancel = () => finish();
      const timer = window.setTimeout(cancel, 2000);
      this.pending.add(cancel);
      try {
        subscription = SteamClient.Apps.RegisterForAppDetails(appId, (details) => {
          const folder = (details as unknown as InstallDetails).strInstallFolder;
          if (folder) finish(folder);
        });
        if (finished) subscription.unregister();
      } catch { finish(); }
    });
  }
  cancel() { for (const cancel of [...this.pending]) cancel(); }
}
