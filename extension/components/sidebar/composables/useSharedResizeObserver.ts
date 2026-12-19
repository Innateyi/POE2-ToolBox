import { getCurrentScope, onScopeDispose, toRef, watch, type MaybeRefOrGetter } from 'vue';

export type ResizeCallback = (entry: ResizeObserverEntry) => void;

/** 數百個詞綴列共用一個 ResizeObserver，避免每列各自建立 observer */
let sharedObserver: ResizeObserver | null = null;
let sharedObserverCtor: typeof ResizeObserver | null = null;
let callbacks = new WeakMap<Element, Set<ResizeCallback>>();
let lastEntries = new WeakMap<Element, ResizeObserverEntry>();

const getObserver = (): ResizeObserver | null => {
  if (typeof ResizeObserver === 'undefined') return null;
  if (!sharedObserver || sharedObserverCtor !== ResizeObserver) {
    sharedObserver?.disconnect();
    callbacks = new WeakMap();
    lastEntries = new WeakMap();
    sharedObserverCtor = ResizeObserver;
    sharedObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        lastEntries.set(entry.target, entry);
        const set = callbacks.get(entry.target);
        if (!set) continue;
        for (const cb of [...set]) cb(entry);
      }
    });
  }
  return sharedObserver;
};

/**
 * 元素尺寸變動（含首次觀察）時呼叫 callback；
 * 同一元素支援多個獨立觀察者互不覆蓋，後加入的觀察者亦會收到最新尺寸回呼，
 * 元素切換或 scope 銷毀時自動解除。
 */
export function useSharedResizeObserver(
  target: MaybeRefOrGetter<Element | null | undefined>,
  callback: ResizeCallback,
): void {
  let observed: Element | null = null;
  const targetRef = toRef(target);

  const release = () => {
    if (!observed) return;
    const set = callbacks.get(observed);
    if (set) {
      set.delete(callback);
      if (set.size === 0) {
        callbacks.delete(observed);
        lastEntries.delete(observed);
        sharedObserver?.unobserve(observed);
      }
    }
    observed = null;
  };

  watch(
    targetRef,
    (el) => {
      if (el === observed) return;
      release();
      const observer = el ? getObserver() : null;
      if (!el || !observer) return;
      observed = el;
      let set = callbacks.get(el);
      if (!set) {
        set = new Set();
        callbacks.set(el, set);
        set.add(callback);
        observer.observe(el);
        return;
      }
      set.add(callback);
      const cachedEntry = lastEntries.get(el);
      if (cachedEntry) {
        const expectedEl = el;
        queueMicrotask(() => {
          if (observed === expectedEl && callbacks.get(expectedEl)?.has(callback)) {
            callback(cachedEntry);
          }
        });
      }
    },
    { immediate: true, flush: 'post' },
  );

  if (getCurrentScope()) {
    onScopeDispose(release);
  }
}
