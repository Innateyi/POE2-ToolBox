import { watchEffect } from 'vue';

/**
 * 執行單次觸發型 `watchEffect`：當 `effect()` 回傳 `true`（完成條件）後立即停止監聽，
 * 避免條件滿足後仍永久追蹤依賴，並安全處理初始同步執行即觸發的情況（無 TDZ 問題）。
 */
export function watchEffectOnce(effect: () => boolean): () => void {
  let stopHandle: (() => void) | undefined;
  let completed = false;
  stopHandle = watchEffect(() => {
    if (completed) return;
    if (effect()) {
      completed = true;
      stopHandle?.();
    }
  });
  if (completed) {
    stopHandle();
    return () => {};
  }
  return () => {
    completed = true;
    stopHandle?.();
  };
}
