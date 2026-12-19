/** 拖曳開始時被拖曳元素在 DOM 中的原始位置（父節點與其後的兄弟節點，可能是 Vue fragment 錨點）。 */
export interface DragOriginSlot {
  parent: Node;
  next: Node | null;
}

export function captureDragOriginSlot(element: Element | undefined): DragOriginSlot | null {
  const parent = element?.parentNode;
  if (!element || !parent) return null;
  // Feedback 放下時會移除 placeholder，不能拿它當錨點
  let next = element.nextSibling;
  while (next instanceof Element && next.hasAttribute('data-dnd-placeholder')) {
    next = next.nextSibling;
  }
  return { parent, next };
}

/**
 * 將被拖曳元素放回拖曳開始時的位置，讓 DOM 回到 Vue 認知的結構，之後由資料變更驅動 Vue 局部更新，
 * 避免以 listRenderKey 重建整棵書籤樹。原位置已失效（父節點脫離或錨點被移走）時回傳 false。
 */
export function restoreToDragOriginSlot(
  element: Element | undefined,
  slot: DragOriginSlot | null,
): boolean {
  if (!element || !slot) return false;
  if (element.hasAttribute('data-dnd-dragging')) return false;
  const { parent } = slot;
  if (!parent.isConnected) return false;
  let next = slot.next;
  // Feedback 的 clone placeholder 可能曾插在元素之後；略過它與元素自身，找到真正的原始錨點
  while (
    next &&
    (next === element || (next instanceof Element && next.hasAttribute('data-dnd-placeholder')))
  ) {
    next = next.nextSibling;
  }
  if (next && next.parentNode !== parent) return false;
  if (element.parentNode === parent && element.nextSibling === next) return true;
  parent.insertBefore(element, next);
  return true;
}
