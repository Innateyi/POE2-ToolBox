import { extensionMessaging } from '@/utils/extension-protocol';
import type { PoeVersion } from '@/utils/trade-context';

/** 開啟（或切到）線上搜尋主控台；側邊欄導覽列與 Quick Open 共用 */
export async function openLiveSearchConsole(gameVersion: PoeVersion): Promise<void> {
  try {
    await extensionMessaging.sendMessage('liveSearch:openPrimary', { gameVersion });
  } catch (err) {
    console.error('[PoeXD] 開啟線上搜尋主控台失敗:', err);
  }
}

/** 開啟（或切到）市集統計頁；側邊欄導覽列、改版提示與 Quick Open 共用 */
export async function openMarketAnalyticsPage(): Promise<void> {
  try {
    await extensionMessaging.sendMessage('marketAnalytics:openPage', undefined);
  } catch (err) {
    console.error('[PoeXD] 開啟市集統計失敗:', err);
  }
}
