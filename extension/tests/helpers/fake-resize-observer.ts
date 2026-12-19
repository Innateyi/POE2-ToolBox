import { vi } from 'vitest';

export function makeDomRect(width: number, height = 0): DOMRect {
  return {
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
  } as DOMRect;
}

/** happy-dom 內建 ResizeObserver 為空實作；此 helper 模擬瀏覽器 observe() 後的非同步初始回呼 */
export function stubImmediateResizeObserver(): void {
  class ImmediateResizeObserver {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      queueMicrotask(() => {
        if (!target.isConnected) return;
        const rect = target.getBoundingClientRect();
        this.cb(
          [{ target, contentRect: rect } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      });
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
}

/** 供測試手動觸發 ResizeObserver 尺寸回報 */
export function stubManualResizeObserver(): {
  observedTargets: Element[];
  emitResize(target: Element, width: number): void;
} {
  let callback: ResizeObserverCallback | null = null;
  const observedTargets: Element[] = [];
  class ManualResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe(target: Element) {
      observedTargets.push(target);
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ManualResizeObserver);
  return {
    observedTargets,
    emitResize(target: Element, width: number) {
      callback?.(
        [{ target, contentRect: { width } as DOMRectReadOnly } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    },
  };
}
