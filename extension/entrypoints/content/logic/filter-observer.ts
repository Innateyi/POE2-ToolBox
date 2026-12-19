import { isDropdownOptionsMutation, mutationTargetElement } from '@/utils/smart-search-dom';

/** 詞綴拖曳 overlay 的外層容器屬性（filter-drag-drop 設定，本模組據此忽略 overlay 掛載／移除） */
export const FILTER_OVERLAY_HOST_ATTR = 'data-poexd-drag-overlay-host';
/** dnd-kit 辨識拖曳 overlay 的屬性 */
export const DND_OVERLAY_ATTR = 'data-dnd-overlay';

export interface FilterObserverOptions {
  onRefresh: (generation: number) => void;
  isCurrentGeneration: (generation: number) => boolean;
}

export interface FilterObserver {
  start(generation: number): void;
  stop(): void;
}

function isDragOverlayNode(node: Node): boolean {
  return (
    node instanceof Element &&
    (node.hasAttribute(FILTER_OVERLAY_HOST_ATTR) || node.hasAttribute(DND_OVERLAY_ATTR))
  );
}

function isIgnoredFilterUiMutation(record: MutationRecord): boolean {
  if (isDropdownOptionsMutation(record)) return true;
  if (
    record.type === 'childList' &&
    (record.addedNodes.length > 0 || record.removedNodes.length > 0) &&
    Array.from(record.addedNodes).every(isDragOverlayNode) &&
    Array.from(record.removedNodes).every(isDragOverlayNode)
  ) {
    return true;
  }
  return Boolean(
    mutationTargetElement(record)?.closest(
      `.poexd-active-filters-bar, .poexd-active-filters-empty, [${FILTER_OVERLAY_HOST_ATTR}]`,
    ),
  );
}

function isAuthoritativeAttributeMutation(record: MutationRecord): boolean {
  if (record.type !== 'attributes') return false;
  if (record.attributeName === 'data-poexd-stat-id') {
    const el = record.target as Element;
    return typeof el.getAttribute === 'function' && Boolean(el.getAttribute('data-poexd-stat-id'));
  }
  if (
    record.attributeName === 'data-poexd-category' ||
    record.attributeName === 'data-poexd-mod-group'
  ) {
    return true;
  }
  return false;
}

export function createFilterObserver(options: FilterObserverOptions): FilterObserver {
  let observer: MutationObserver | null = null;
  let initObserverTimer: ReturnType<typeof setTimeout> | undefined;
  let observerDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  const stop = (): void => {
    if (initObserverTimer) {
      clearTimeout(initObserverTimer);
      initObserverTimer = undefined;
    }
    if (observerDebounceTimer) {
      clearTimeout(observerDebounceTimer);
      observerDebounceTimer = undefined;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };

  const start = (generation: number): void => {
    stop();

    const searchAdvanced = document.querySelector('.search-advanced-items');
    if (!searchAdvanced) {
      initObserverTimer = setTimeout(() => {
        if (options.isCurrentGeneration(generation)) {
          start(generation);
        }
      }, 100);
      return;
    }

    options.onRefresh(generation);

    observer = new MutationObserver((mutations) => {
      if (mutations.length > 0 && mutations.every(isIgnoredFilterUiMutation)) {
        return;
      }

      const hasAuthoritativeChange = mutations.some(isAuthoritativeAttributeMutation);

      if (hasAuthoritativeChange) {
        // Authoritative attribute mutation stamped by Main World (e.g. data-poexd-stat-id or category).
        // The filter is immediately ready for Tier controls; cancel any noisy-DOM debounce and refresh immediately.
        if (observerDebounceTimer) {
          clearTimeout(observerDebounceTimer);
          observerDebounceTimer = undefined;
        }
        if (options.isCurrentGeneration(generation)) {
          options.onRefresh(generation);
        }
        return;
      }

      // General noisy DOM / childList mutations remain debounced (50ms) to avoid redundant scans.
      if (observerDebounceTimer) {
        clearTimeout(observerDebounceTimer);
      }
      observerDebounceTimer = setTimeout(() => {
        observerDebounceTimer = undefined;
        if (options.isCurrentGeneration(generation)) {
          options.onRefresh(generation);
        }
      }, 50);
    });

    observer.observe(searchAdvanced, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'data-poexd-category',
        'data-poexd-mod-group',
        'data-poexd-stat-id',
        'data-poexd-group-type',
        'data-poexd-mercenary-search',
      ],
    });
  };

  return { start, stop };
}
