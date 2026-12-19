import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

interface CardTarget {
  readonly itemId: string;
  readonly anchor: Element;
  /**
   * 物品卡上方的摘要（圖上的點帶售價、當時行情等；表格列本身已經顯示，不帶）。
   * 用函式取，換了選定詞綴時釘選中的卡片摘要跟著更新
   */
  readonly summary?: () => readonly string[];
}

export interface SaleItemCardOptions {
  /** 物品卡可能顯示的售出；被篩掉的紀錄不再顯示物品卡 */
  readonly records: () => readonly SaleRecord[];
  /** 觸發物品卡的元素（表格列、圖上的點）的選擇器：物品卡對齊它，點在上面不算點到外面 */
  readonly anchorSelector: string;
  /** 滑過多久後才預覽（毫秒），掃過表格或圖時不會一路閃出物品卡 */
  readonly previewDelay?: number;
}

/** 物品卡剛收起的這段時間內滑到下一列或下一個點，直接換成那一筆，不用再等 */
const WARM_MS = 300;

/**
 * 售出物品卡的共用狀態：滑過稍等一下預覽、離開就收起；點一下釘選，釘選後才能操作卡片（選詞綴、關閉）。
 * 釘選時滑過其他列或點暫時預覽那一筆，離開後回到釘選的那張。點外面或按 Esc 取消釘選。
 */
export function useSaleItemCard({
  records,
  anchorSelector,
  previewDelay = 250,
}: SaleItemCardOptions) {
  const hovered = shallowRef<CardTarget | null>(null);
  const pinned = shallowRef<CardTarget | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warmUntil = 0;

  const anchorOf = (element: Element) => element.closest(anchorSelector) ?? element;
  const cancelPreview = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const recordById = computed(
    () => new Map(records().map((record) => [record.itemId, record] as const)),
  );
  const shown = computed(() => {
    // 滑過已釘選的那一筆時仍顯示釘選狀態的物品卡
    const preview = hovered.value;
    const target = preview && preview.itemId !== pinned.value?.itemId ? preview : pinned.value;
    if (!target) return null;
    const record = recordById.value.get(target.itemId);
    return record
      ? {
          record,
          anchor: target.anchor,
          summary: target.summary?.() ?? [],
          pinned: target === pinned.value,
        }
      : null;
  });
  const pinnedId = computed(() => pinned.value?.itemId ?? null);

  const previewEnter = (itemId: string, event: Event, summary?: () => readonly string[]) => {
    const target: CardTarget = {
      itemId,
      anchor: anchorOf(event.currentTarget as Element),
      ...(summary ? { summary } : {}),
    };
    cancelPreview();
    if (hovered.value || Date.now() < warmUntil) {
      hovered.value = target;
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      hovered.value = target;
    }, previewDelay);
  };
  const previewLeave = () => {
    cancelPreview();
    if (hovered.value) warmUntil = Date.now() + WARM_MS;
    hovered.value = null;
  };
  const pinAt = (itemId: string, element: Element, summary?: () => readonly string[]) => {
    pinned.value = { itemId, anchor: anchorOf(element), ...(summary ? { summary } : {}) };
  };
  /** 再點同一個地方取消釘選；同一筆在別處（圖上的點、表格列）被點時改釘到那裡 */
  const togglePin = (itemId: string, event: Event, summary?: () => readonly string[]) => {
    cancelPreview();
    hovered.value = null;
    const element = event.currentTarget as Element;
    const current = pinned.value;
    if (current?.itemId === itemId && current.anchor === anchorOf(element)) pinned.value = null;
    else pinAt(itemId, element, summary);
  };
  /** 取消釘選；焦點在卡片裡時還給原本的列，鍵盤使用者不會掉到頁面開頭 */
  const close = () => {
    const anchor = pinned.value?.anchor;
    const focusInside = document.activeElement?.closest('[data-ma-item-popover]');
    pinned.value = null;
    if (focusInside && anchor instanceof HTMLElement && anchor.isConnected) anchor.focus();
  };
  /**
   * 物品卡對齊的元素被移除時（換了詞綴後那一點不在詞綴圖上、篩選後那一列不見了），
   * 改對齊同一筆在頁面上的其他位置；都沒有時收起，不讓卡片跑到視窗角落。
   */
  const reanchor = () => {
    const findAnchor = (itemId: string) =>
      [...document.querySelectorAll(anchorSelector)].find((element) =>
        Object.values((element as HTMLElement | SVGElement).dataset).includes(itemId),
      );
    const current = pinned.value;
    if (current && !current.anchor.isConnected) {
      const next = findAnchor(current.itemId);
      pinned.value = next ? { ...current, anchor: next } : null;
    }
    if (hovered.value && !hovered.value.anchor.isConnected) hovered.value = null;
  };

  const onDocumentPointerDown = (event: PointerEvent) => {
    if (!pinned.value) return;
    const target = event.target as Element | null;
    if (target?.closest(`[data-ma-item-popover], ${anchorSelector}`)) return;
    pinned.value = null;
  };
  const onDocumentKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && pinned.value) close();
  };
  onMounted(() => {
    document.addEventListener('pointerdown', onDocumentPointerDown);
    document.addEventListener('keydown', onDocumentKeydown);
  });
  onBeforeUnmount(() => {
    cancelPreview();
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    document.removeEventListener('keydown', onDocumentKeydown);
  });

  watch(recordById, (ids) => {
    if (pinned.value && !ids.has(pinned.value.itemId)) pinned.value = null;
    if (hovered.value && !ids.has(hovered.value.itemId)) hovered.value = null;
  });

  return { shown, pinnedId, previewEnter, previewLeave, togglePin, pinAt, close, reanchor };
}
