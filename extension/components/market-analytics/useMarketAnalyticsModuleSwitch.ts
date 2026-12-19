import { computed, onScopeDispose, shallowRef } from 'vue';
import { getPreferences, type Preferences } from '@/utils/preferences';
import {
  MARKET_ANALYTICS_GAME_VERSIONS,
  type LoadPreferences,
} from '@/utils/market-analytics/module-switch';
import type { PoeVersion } from '@/utils/trade-context';

type VersionStates = Readonly<Partial<Record<PoeVersion, boolean>>>;

/**
 * 市集統計頁與擴充功能彈窗用：任一遊戲版本開著市集統計模組就算開啟，並跟著設定即時變動。
 * `enabled` 在兩個版本都讀完前是 `null`；讀不到的版本視為開啟（與 Background 一致）。
 */
export function useMarketAnalyticsModuleSwitch(load: LoadPreferences = getPreferences) {
  const states = shallowRef<VersionStates>({});
  const stops: Array<() => void> = [];
  let disposed = false;

  const setState = (version: PoeVersion, enabled: boolean) => {
    if (disposed || states.value[version] === enabled) return;
    states.value = { ...states.value, [version]: enabled };
  };
  const readEnabled = (snapshot: Readonly<Preferences>) =>
    snapshot.sidebarModuleMarketAnalytics !== false;

  for (const version of MARKET_ANALYTICS_GAME_VERSIONS) {
    void load(version)
      .then((outcome) => {
        if (disposed) return;
        if (!outcome.ok) {
          setState(version, true);
          return;
        }
        setState(version, readEnabled(outcome.value.read()));
        stops.push(outcome.value.subscribe((snapshot) => setState(version, readEnabled(snapshot))));
      })
      .catch((error: unknown) => {
        console.warn('[MarketAnalytics] 無法讀取市集統計模組設定，視為開啟:', error);
        setState(version, true);
      });
  }

  onScopeDispose(() => {
    disposed = true;
    stops.splice(0).forEach((stop) => stop());
  });

  const enabled = computed<boolean | null>(() => {
    const values = MARKET_ANALYTICS_GAME_VERSIONS.map((version) => states.value[version]);
    if (values.some((value) => value === true)) return true;
    return values.every((value) => value === false) ? false : null;
  });

  return { enabled };
}
