/**
 * 判斷鍵盤事件是否發生在輸入法（IME）組字期間。
 *
 * 同時檢查標準 `isComposing` 與舊版／部分瀏覽器回報的 `keyCode === 229`，
 * 避免中文選字按 Enter 或取消選字按 Esc 時誤觸送出、選取或清除動作。
 */
export function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export interface ImeSafeKeyOptions {
  prevent?: boolean;
  stop?: boolean;
}

/**
 * 僅在非 IME 組字期間執行按鍵動作，並於確認非組字後才呼叫 `stopPropagation` / `preventDefault`，
 * 避免在模板上直接使用 `.prevent` 提前攔截輸入法候選字確認或取消事件。
 */
export function runIfNotComposing(
  event: KeyboardEvent,
  action: () => void,
  options: ImeSafeKeyOptions = {},
): void {
  if (isImeComposing(event)) return;
  if (options.stop) event.stopPropagation();
  if (options.prevent) event.preventDefault();
  action();
}
