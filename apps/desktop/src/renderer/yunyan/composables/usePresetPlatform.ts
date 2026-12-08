import type { DashboardSystemSnapshot } from '../../../shared/dashboard-system';

interface PresetDesktopBridge {
  openExternal?: (url: string) => Promise<void>;
  readDashboardSystemSnapshot?: () => Promise<DashboardSystemSnapshot>;
}

export function usePresetPlatform(): {
  openLink: (url: string) => Promise<void>;
  readSystemSnapshot: () => Promise<DashboardSystemSnapshot>;
} {
  return {
    async openLink(url) {
      const bridge = (window as Window & { kimiDesktop?: PresetDesktopBridge }).kimiDesktop;
      if (!bridge?.openExternal) throw new Error('此环境不支持打开外部链接');
      await bridge.openExternal(url);
    },
    async readSystemSnapshot() {
      const bridge = (window as Window & { kimiDesktop?: PresetDesktopBridge }).kimiDesktop;
      if (!bridge?.readDashboardSystemSnapshot) throw new Error('电脑体检需要桌面应用，请重启到最新版本');
      return bridge.readDashboardSystemSnapshot();
    },
  };
}
