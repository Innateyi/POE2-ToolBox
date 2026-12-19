import {
  getCurrentScope,
  onScopeDispose,
  onWatcherCleanup,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';

export interface FilterNavigationCategoryGroup {
  label: string;
}

export interface UseFilterNavigationOptions<
  T extends FilterNavigationCategoryGroup = FilterNavigationCategoryGroup,
> {
  groupedAffixes: MaybeRefOrGetter<readonly T[]>;
  expandCategory?: (label: string) => void;
  expandMod?: (modId: string) => void;
  getCategoryLabel: (affinity: string) => string;
  /** 清單分批渲染時，捲動前確保目標詞綴已渲染 */
  revealMod?: (label: string, modId: string) => void;
}

const ACTIVE_HEADER_OFFSET = 12;
const BOTTOM_THRESHOLD = 10;

export function useFilterNavigation<
  T extends FilterNavigationCategoryGroup = FilterNavigationCategoryGroup,
>({
  groupedAffixes,
  expandCategory,
  expandMod,
  getCategoryLabel,
  revealMod,
}: UseFilterNavigationOptions<T>) {
  const currentActiveCategory = shallowRef('');
  const navAnchorsRef = shallowRef<HTMLElement | null>(null);
  const scrollContainerRef = shallowRef<HTMLElement | null>(null);
  let programmaticScrollTop: number | null = null;
  let scrollToModTimer: ReturnType<typeof setTimeout> | null = null;

  const clearScrollToModTimer = () => {
    if (scrollToModTimer !== null) {
      clearTimeout(scrollToModTimer);
      scrollToModTimer = null;
    }
  };

  if (getCurrentScope()) {
    onScopeDispose(clearScrollToModTimer);
  }

  const setCurrentActiveCategory = (label: string) => {
    currentActiveCategory.value = label;
  };

  const scrollToCategory = (label: string) => {
    clearScrollToModTimer();
    currentActiveCategory.value = label;
    const container = scrollContainerRef.value;
    if (!container) return;

    const target = container.querySelector(`[id="category_${label}"]`) as HTMLElement | null;
    if (target) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const relativeTop = targetRect.top - containerRect.top + container.scrollTop;

      const prevScrollTop = container.scrollTop;
      container.scrollTop = relativeTop;
      programmaticScrollTop =
        Math.abs(container.scrollTop - prevScrollTop) > 0.5 ? container.scrollTop : null;
    }
  };

  const handleScroll = () => {
    const container = scrollContainerRef.value;
    if (!container) return;

    if (programmaticScrollTop !== null) {
      const matched = Math.abs(container.scrollTop - programmaticScrollTop) <= 1;
      programmaticScrollTop = null;
      if (matched) return;
    }

    const groups = toValue(groupedAffixes);
    const isScrollable = container.scrollHeight > container.clientHeight + BOTTOM_THRESHOLD;
    const isAtBottom =
      isScrollable &&
      container.scrollTop > 0 &&
      container.scrollHeight - container.scrollTop <= container.clientHeight + BOTTOM_THRESHOLD;
    if (isAtBottom && groups.length > 0) {
      currentActiveCategory.value = groups[groups.length - 1].label;
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const headers = container.querySelectorAll<HTMLElement>('.group-header');
    let activeLabel = '';

    headers.forEach((header) => {
      const id = header.id;
      if (!id || !id.startsWith('category_')) return;
      const label = id.replace('category_', '');

      const rect = header.getBoundingClientRect();
      const relativeTop = rect.top - containerRect.top;

      if (relativeTop <= ACTIVE_HEADER_OFFSET) {
        activeLabel = label;
      }
    });

    if (!activeLabel && groups.length > 0) {
      activeLabel = groups[0].label;
    }

    currentActiveCategory.value = activeLabel;
  };

  watch(currentActiveCategory, (newCat) => {
    if (!newCat) return;
    const timerId = setTimeout(() => {
      const container = navAnchorsRef.value;
      if (container) {
        const activeAnchor = container.querySelector(
          '.anchor-btn-inline.active',
        ) as HTMLElement | null;
        if (activeAnchor) {
          activeAnchor.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    }, 50);
    onWatcherCleanup(() => clearTimeout(timerId));
  });

  const scrollToMod = (modId: string, affinity: string) => {
    const label = getCategoryLabel(affinity);
    expandCategory?.(label);
    expandMod?.(modId);
    revealMod?.(label, modId);
    clearScrollToModTimer();
    scrollToModTimer = setTimeout(() => {
      scrollToModTimer = null;
      const container = scrollContainerRef.value;
      if (!container) return;
      const target = container.querySelector(`[id="mod_container_${modId}"]`) as HTMLElement | null;
      if (target) {
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const relativeTop = targetRect.top - containerRect.top + container.scrollTop;
        container.scrollTop = relativeTop;
      }
    }, 50);
  };

  return {
    navAnchorsRef,
    scrollContainerRef,
    currentActiveCategory: readonly(currentActiveCategory),
    setCurrentActiveCategory,
    scrollToCategory,
    scrollToMod,
    handleScroll,
  };
}
