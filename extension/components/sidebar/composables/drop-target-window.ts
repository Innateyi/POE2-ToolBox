/**
 * 追蹤哪些放置目標位於捲動視窗附近，讓拖曳時只有這些目標參與 @dnd-kit/dom 碰撞偵測。
 *
 * @dnd-kit/dom 在拖曳開始時會替每個啟用中的 Droppable 建立 PositionObserver 並量測形狀；
 * 書籤一多（數百列）就會在拉起瞬間卡住數百毫秒。以一個常駐的 IntersectionObserver 追蹤視窗附近的元素，
 * 遠離視窗的目標暫時停用 droppable，捲動接近時再啟用，讓拖曳成本只與畫面上的數量相關。
 */
export interface DropTargetWindow {
  /**
   * 開始追蹤元素。尚未收到第一次回報前視為遠離（IntersectionObserver 必定替每個新目標送出初始回報，
   * 附近的會在下一個影格啟用）；若先當成附近，重建清單後立刻拖曳時數百個目標都會參與碰撞偵測。
   * 環境沒有 IntersectionObserver 時一律視為附近。
   */
  observe: (element: Element) => void;
  unobserve: (element: Element) => void;
  isNear: (element: Element) => boolean;
  disconnect: () => void;
}

export interface DropTargetWindowOptions {
  /** 捲動容器；找不到時以瀏覽器視窗為準。 */
  resolveRoot: () => Element | null;
  /** 視窗上下額外納入的範圍，讓自動捲動時目標提早啟用。 */
  marginPx?: number;
  onChange: (element: Element, near: boolean) => void;
}

export function createDropTargetWindow(options: DropTargetWindowOptions): DropTargetWindow {
  const far = new WeakSet<Element>();
  const observed = new Set<Element>();
  const margin = options.marginPx ?? 600;
  let observer: IntersectionObserver | null = null;
  let observerRoot: Element | null = null;

  const ensureObserver = (): IntersectionObserver | null => {
    if (typeof IntersectionObserver === 'undefined') return null;
    const root = options.resolveRoot();
    if (observer && observerRoot === root) return observer;
    observer?.disconnect();
    observerRoot = root;
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const wasNear = !far.has(entry.target);
          const near = entry.isIntersecting;
          if (near) far.delete(entry.target);
          else far.add(entry.target);
          if (wasNear !== near) options.onChange(entry.target, near);
        }
      },
      { root, rootMargin: `${margin}px 0px ${margin}px 0px` },
    );
    // 換了捲動容器時重新觀察既有元素
    for (const element of observed) observer.observe(element);
    return observer;
  };

  return {
    observe(element) {
      if (observed.has(element)) return;
      observed.add(element);
      const io = ensureObserver();
      if (!io) return;
      far.add(element);
      io.observe(element);
    },
    unobserve(element) {
      if (!observed.delete(element)) return;
      far.delete(element);
      observer?.unobserve(element);
    },
    isNear: (element) => !far.has(element),
    disconnect() {
      observer?.disconnect();
      observer = null;
      observerRoot = null;
      observed.clear();
    },
  };
}
