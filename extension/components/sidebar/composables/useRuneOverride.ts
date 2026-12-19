/**
 * 側邊欄（搜尋結果看板、釘選物品）使用的 PoE 2 符文覆寫（Rune Override）Vue adapter（ADR-0027）。
 *
 * 只是頁面共用執行期的薄包裝：與結果頁共用同一份選擇、規格表與模組開關。
 * 立即初始化並透過 `onScopeDispose` 取消訂閱，確保在 Vue 元件與無元件掛載的 `effectScope()` 中都能使用。
 */
import { onScopeDispose, readonly, shallowRef } from 'vue';
import {
  getPageRuneOverrideRuntime,
  type RuneOverrideRuntime,
  type RuneOverrideRuntimeState,
} from '@/utils/rune-override-runtime';
import type { PoeVersion } from '@/utils/trade-context';

export interface UseRuneOverrideOptions {
  /** 設為 false 時不啟用執行期，並將 `enabled` 固定為 false */
  active?: boolean;
  /** 測試可注入執行期；預設為本頁共用的那一份 */
  runtime?: RuneOverrideRuntime;
}

export function useRuneOverride(version: PoeVersion, options: UseRuneOverrideOptions = {}) {
  const active = options.active !== false;
  const runtime = options.runtime ?? getPageRuneOverrideRuntime(version);
  const initial = runtime.getState();
  const selection = shallowRef(initial.selection);
  const socketables = shallowRef(initial.socketables);
  const currencyExchangeIds = shallowRef(initial.currencyExchangeIds);
  const enabled = shallowRef(active && initial.enabled);

  const sync = (next: RuneOverrideRuntimeState) => {
    selection.value = next.selection;
    socketables.value = next.socketables;
    currencyExchangeIds.value = next.currencyExchangeIds;
    enabled.value = active && next.enabled;
  };

  let unsubscribe: (() => void) | undefined;
  if (active) {
    unsubscribe = runtime.subscribe(sync);
    runtime.activate();
  }

  onScopeDispose(() => {
    unsubscribe?.();
    unsubscribe = undefined;
  });

  return {
    selection: readonly(selection),
    socketables: readonly(socketables),
    currencyExchangeIds: readonly(currencyExchangeIds),
    enabled: readonly(enabled),
  };
}
