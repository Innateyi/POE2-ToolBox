const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

const PROGRAMMATIC_SCROLL_SETTLE_MS = 180;
const PROGRAMMATIC_SCROLL_NO_MOVE_MS = 100;
const PROGRAMMATIC_SCROLL_WITH_SCROLLEND_FALLBACK_MS = 600;
const PROGRAMMATIC_SCROLL_PENDING_COMMIT_MS = 500;

export interface SettingsScrollSpy {
  /** 點擊導覽群組或程式跳轉前呼叫：暫停 scrollspy，避免版面變動與捲動動畫覆蓋使用者選中的群組。 */
  beginProgrammaticScroll: () => void;
  /** 呼叫 scrollToSettingsSection 後通知控制器捲動已啟動，待捲動自然結束後解除鎖定（不重算 activeSection）。 */
  commitProgrammaticScroll: (willScroll: boolean) => void;
  /** 解除所有事件監聽與計時器。 */
  stop: () => void;
}

export function findSettingsScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

function findVisible(root: HTMLElement | null, selector: string): HTMLElement | null {
  const el = root?.querySelector<HTMLElement>(selector) ?? null;
  return el && el.offsetParent !== null ? el : null;
}

/** 找出畫面上看得到的設定列（依 SettingsRow 的 controlId）；找不到或被隱藏時回傳 null */
export function findVisibleSettingsRow(
  root: HTMLElement | null,
  rowId: string,
): HTMLElement | null {
  return findVisible(root, `[data-settings-row-id="${CSS.escape(rowId)}"]`);
}

/**
 * 把設定區塊捲到捲動區頂端（保留捲動區上方內距）；指定 `rowId` 且該設定列看得到時，
 * 改把那一列捲到捲動區中央。回傳是否會實際觸發捲動。
 */
export function scrollToSettingsSection(
  root: HTMLElement | null,
  sectionId: string,
  rowId?: string,
): boolean {
  const row = rowId ? findVisibleSettingsRow(root, rowId) : null;
  const el = row ?? findVisible(root, `[data-settings-section="${sectionId}"]`);
  if (!el) return false;
  const scrollParent = findSettingsScrollParent(el);
  if (!scrollParent) return false;
  const paddingTop = parseFloat(getComputedStyle(scrollParent).paddingTop) || 0;
  const elRect = el.getBoundingClientRect();
  const centerShift = row
    ? Math.max(0, (scrollParent.clientHeight - paddingTop - elRect.height) / 2)
    : 0;
  const offset = elRect.top - scrollParent.getBoundingClientRect().top - paddingTop - centerShift;
  const rawTarget = Math.max(0, scrollParent.scrollTop + offset);
  const maxScrollTop = Math.max(0, scrollParent.scrollHeight - scrollParent.clientHeight);
  const clampedTarget = Math.min(maxScrollTop, rawTarget);
  const willScroll = Math.abs(clampedTarget - scrollParent.scrollTop) >= 1;
  scrollParent.scrollTo({
    top: rawTarget,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
  return willScroll;
}

/**
 * 管理設定頁的捲動追蹤（scrollspy）與導覽點擊跳轉之間的協調：
 * - 程式捲動期間忽略 scroll 事件，且捲動結束後保留使用者點擊的群組（即使捲動受限於底部而未頂齊）。
 * - 使用者主動滾輪、觸控、拖動捲軸或鍵盤捲動時立即恢復 scrollspy。
 */
export function createSettingsScrollSpy(
  scrollEl: HTMLElement,
  onSync: () => void,
): SettingsScrollSpy {
  let locked = false;
  let lockToken = 0;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let removeScrollEndListener: (() => void) | undefined;
  const supportsScrollEnd = 'onscrollend' in scrollEl;
  const scrollRoot =
    scrollEl.closest<HTMLElement>(
      '[data-slot="sidebar-pane-scroll-root"], [data-slot="scroll-area-root"]',
    ) ?? scrollEl.parentElement;

  const clearLockWatchers = () => {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    removeScrollEndListener?.();
    removeScrollEndListener = undefined;
  };

  const releaseLock = () => {
    if (!locked) return;
    locked = false;
    clearLockWatchers();
  };

  const scheduleSettle = (ms: number, token: number) => {
    if (settleTimer !== undefined) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (token !== lockToken) return;
      releaseLock();
    }, ms);
  };

  const onScroll = () => {
    if (locked) {
      const settleMs = supportsScrollEnd
        ? PROGRAMMATIC_SCROLL_WITH_SCROLLEND_FALLBACK_MS
        : PROGRAMMATIC_SCROLL_SETTLE_MS;
      scheduleSettle(settleMs, lockToken);
      return;
    }
    onSync();
  };

  const onUserScrollIntent = () => {
    releaseLock();
  };

  const onScrollRootPointerDown = (event: Event) => {
    if (!locked) return;
    const target = event.target as Element | null;
    if (target?.closest?.('[data-slot="scroll-area-scrollbar"]')) {
      releaseLock();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!locked || !SCROLL_KEYS.has(event.key)) return;
    const target = event.target as Element | null;
    if (target?.closest?.('button, input, select, textarea, [contenteditable="true"]')) return;
    releaseLock();
  };

  scrollEl.addEventListener('scroll', onScroll, { passive: true });
  scrollEl.addEventListener('wheel', onUserScrollIntent, { passive: true });
  scrollEl.addEventListener('touchmove', onUserScrollIntent, { passive: true });
  scrollEl.addEventListener('keydown', onKeyDown);
  scrollRoot?.addEventListener('pointerdown', onScrollRootPointerDown, { passive: true });

  return {
    beginProgrammaticScroll() {
      lockToken += 1;
      locked = true;
      clearLockWatchers();
      scheduleSettle(PROGRAMMATIC_SCROLL_PENDING_COMMIT_MS, lockToken);
    },
    commitProgrammaticScroll(willScroll: boolean) {
      if (!locked) return;
      const token = lockToken;
      clearLockWatchers();

      if (supportsScrollEnd) {
        const onScrollEnd = () => {
          if (token !== lockToken) return;
          releaseLock();
        };
        scrollEl.addEventListener('scrollend', onScrollEnd, { once: true });
        removeScrollEndListener = () => scrollEl.removeEventListener('scrollend', onScrollEnd);
      }

      const fallbackMs = willScroll
        ? supportsScrollEnd
          ? PROGRAMMATIC_SCROLL_WITH_SCROLLEND_FALLBACK_MS
          : PROGRAMMATIC_SCROLL_SETTLE_MS
        : PROGRAMMATIC_SCROLL_NO_MOVE_MS;
      scheduleSettle(fallbackMs, token);
    },
    stop() {
      locked = false;
      clearLockWatchers();
      scrollEl.removeEventListener('scroll', onScroll);
      scrollEl.removeEventListener('wheel', onUserScrollIntent);
      scrollEl.removeEventListener('touchmove', onUserScrollIntent);
      scrollEl.removeEventListener('keydown', onKeyDown);
      scrollRoot?.removeEventListener('pointerdown', onScrollRootPointerDown);
    },
  };
}
