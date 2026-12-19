/**
 * 市集統計模組開關（側邊欄設定「側邊欄模組」裡的 `sidebarModuleMarketAnalytics`）。
 *
 * 開關依遊戲版本分開儲存：某個版本關閉時，那個版本的官方市集分頁不擷取售出紀錄、不顯示同步列，
 * Background 也不會透過它輪詢或手動同步。市集統計頁與擴充功能彈窗不分版本，兩個版本都關閉時才關閉。
 * 已封存的售出紀錄一律保留，重新開啟後照常顯示。
 */
import { getPreferences, type PreferencesLoadOutcome } from '../preferences';
import type { PoeVersion } from '../trade-context';

export const MARKET_ANALYTICS_GAME_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];

export type LoadPreferences = (version: PoeVersion) => Promise<PreferencesLoadOutcome>;

/** 讀不到設定時視為開啟：不因一次讀取失敗就悄悄停掉使用者沒關的功能 */
export async function isMarketAnalyticsModuleEnabled(
  version: PoeVersion,
  load: LoadPreferences = getPreferences,
): Promise<boolean> {
  try {
    const outcome = await load(version);
    return !outcome.ok || outcome.value.read().sidebarModuleMarketAnalytics !== false;
  } catch {
    return true;
  }
}
