/**
 * Chrome／Edge 的 `<input type="number">` 在聚焦且游標停在上方時，滾輪會步進數值；
 * 想捲動頁面時容易誤改官方詞綴 min／max（issue #77）。這是瀏覽器原生行為，所以只在偏好開啟時介入。
 *
 * 做法是在捕獲階段讓該欄位失焦：瀏覽器只對聚焦中的 number input 套用滾輪步進，失焦後頁面照常原生捲動。
 * 不呼叫 preventDefault（會連頁面捲動一起擋掉），也不以 JS 模擬捲動。
 * 失焦會觸發官網的 change，等同使用者自己點開欄位，已輸入的值照常寫入。
 */
export function installNumberInputWheelGuard(
  isEnabled: () => boolean,
  win: Window = window,
): () => void {
  const handleWheel = (event: WheelEvent) => {
    if (!isEnabled()) return;
    // 擴充 UI 在 Shadow DOM 內，事件到 window 時 target 已被重新指向宿主
    const target = event.composedPath()[0];
    if (!(target instanceof HTMLInputElement) || target.type !== 'number') return;
    const root = target.getRootNode() as Document | ShadowRoot;
    if (root.activeElement !== target) return;
    target.blur();
  };
  win.addEventListener('wheel', handleWheel, { capture: true, passive: true });
  return () => win.removeEventListener('wheel', handleWheel, { capture: true });
}
