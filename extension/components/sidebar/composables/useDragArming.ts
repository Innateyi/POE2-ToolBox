import { onScopeDispose, shallowRef, watch, type Ref } from 'vue';

/** 可能開始拖曳的位置：資料夾拖曳把手與書籤列 */
export const DRAG_ARMING_SELECTOR = '.folder-drag-handle, .bookmark-row-item';

/**
 * 在可拖曳的元素上按下指標時先「預備拖曳」，指標放開或取消時解除。
 *
 * 拖曳要移動數個像素才啟動；預備狀態讓樣式（例如跳過畫面外資料夾卡片的 content-visibility）
 * 在啟動前的影格先切換好，拖曳開始那一格只需處理插入佔位元素，不必同時承擔切換的成本。
 */
export function useDragArming(root: Readonly<Ref<HTMLElement | null>>) {
  const isArmed = shallowRef(false);

  const disarm = () => {
    isArmed.value = false;
    window.removeEventListener('pointerup', disarm, true);
    window.removeEventListener('pointercancel', disarm, true);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const target = event.composedPath()[0];
    if (!(target instanceof Element) || !target.closest(DRAG_ARMING_SELECTOR)) return;
    isArmed.value = true;
    window.addEventListener('pointerup', disarm, true);
    window.addEventListener('pointercancel', disarm, true);
  };

  const stopWatch = watch(
    root,
    (el, previous) => {
      previous?.removeEventListener('pointerdown', onPointerDown, true);
      el?.addEventListener('pointerdown', onPointerDown, true);
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    stopWatch();
    root.value?.removeEventListener('pointerdown', onPointerDown, true);
    disarm();
  });

  return { isArmed };
}
