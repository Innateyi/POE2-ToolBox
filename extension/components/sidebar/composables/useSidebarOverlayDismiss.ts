import { onScopeDispose, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';

/** 側邊欄內已開啟、會自己處理 Esc 的浮動層（對話框、下拉、Popover） */
const OPEN_LAYER_SELECTOR =
  '[role="dialog"], [role="menu"], [role="listbox"], [data-reka-popper-content-wrapper]';

export interface UseSidebarOverlayDismissOptions {
  /** 側邊欄是否正以浮層顯示（未釘住且已展開） */
  active: MaybeRefOrGetter<boolean>;
  /** 側邊欄的 shadow host；事件路徑經過它就算在側邊欄裡 */
  host: () => Element | null;
  dismiss: () => void;
}

/**
 * 未釘住的側邊欄是浮在官方頁面上的抽屜：在頁面其他地方按下滑鼠，或按 Esc 時收起。
 * 側邊欄裡還開著對話框或下拉時，Esc 交給那一層處理，不收起側邊欄。
 */
export function useSidebarOverlayDismiss({
  active,
  host,
  dismiss,
}: UseSidebarOverlayDismissOptions) {
  const isInsideSidebar = (event: Event) => {
    const hostEl = host();
    return hostEl !== null && event.composedPath().includes(hostEl);
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (!isInsideSidebar(event)) dismiss();
  };

  const handleKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    const layers = host()?.shadowRoot?.querySelectorAll<HTMLElement>(OPEN_LAYER_SELECTOR) ?? [];
    // 有些對話框以 v-show 常駐掛載，只算畫面上看得到的那層
    if ([...layers].some((layer) => layer.checkVisibility?.() ?? true)) return;
    dismiss();
  };

  let listening = false;
  const stopListening = () => {
    if (!listening) return;
    listening = false;
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('keydown', handleKeydown);
  };

  watchEffect(() => {
    if (!toValue(active)) {
      stopListening();
      return;
    }
    if (listening) return;
    listening = true;
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeydown);
  });

  onScopeDispose(stopListening);
}
