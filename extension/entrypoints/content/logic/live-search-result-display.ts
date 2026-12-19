/**
 * 主控台結果展示模組（LiveSearch Result Display）
 *
 * 統一負責 LiveSearch Primary Page 已渲染結果的歸屬追蹤、上限淘汰、保留筆數計算、
 * CSS 結果列篩選與每列來源標籤（Source Badge）：
 * - 單一 `entries` Map 為所有計數、隱藏規則與來源標籤歸屬的唯一真相來源，與官方展示區共用同一上限。
 * - 不修改官方 Vuex state 與結果 DOM 內容，僅透過單一 `<style>` 管理標籤版面與依連線篩選隱藏規則。
 * - 嚴格限定作用於真實官方結果區（`TRADE_RESULTS_SELECTOR`），排除導覽示意列。
 * - 只使用安全 DOM API（createElement / textContent），絕不使用 innerHTML，CSS 亦不含硬編碼 hex 色票。
 */

import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import { RESULT_LEFT_ACTIONS_SECONDARY_CLASS } from './result-enhancement-styles';

export const RESULT_DISPLAY_STYLE_ID = 'poexd-live-search-result-display-style';
export const RESULT_SOURCE_BADGE_CLASS = 'poexd-live-source-badge';

const DEFAULT_MAX_TRACKED = 2000;

export interface LiveSearchResultDisplayOptions {
  document?: Document;
  maxTracked?: number;
  onSelectOwner?: (ownerKey: string) => void;
  formatTooltip?: (sourceName: string) => string;
}

export interface LiveSearchResultDisplay {
  /**
   * 記錄一筆已渲染結果；`limit` 為展示上限，超過時淘汰最舊者。
   * `entryKey` 對應官方的一個結果批次（token + itemId），預設與 itemId 相同。
   */
  record(itemId: string, ownerKey: string, limit?: number, entryKey?: string): void;
  /** 預估加入此筆結果後應顯示的總數（不修改狀態）。 */
  projectDisplayTotal(entryKey: string, ownerKey: string, limit?: number): number;
  /** 目前應顯示的總數：篩選中為該連線的筆數，否則為全部保留筆數。 */
  displayTotal(): number;
  setFilter(ownerKey: string | null): void;
  getFilter(): string | null;
  /** 各連線目前記錄的結果數 */
  countFor(ownerKey: string): number;
  /** 目前保留的總結果數（不受篩選影響） */
  totalCount(): number;
  /** 各連線目前保留的結果數統計表 */
  getOwnerCounts(): Record<string, number>;
  /** 推送最新來源名稱表（保留既有已移除連線的最後已知名稱直到 clear/dispose） */
  setSourceNames(names: ReadonlyMap<string, string>): void;
  clear(): void;
  dispose(): void;
}

interface ResultEntry {
  itemId: string;
  owner: string;
}

const BADGE_CSS = `
${TRADE_RESULTS_SELECTOR} .row[data-id]:has(> .${RESULT_SOURCE_BADGE_CLASS}) {
  min-height: 132px;
}
${TRADE_RESULTS_SELECTOR} .row[data-id]:has(> .${RESULT_SOURCE_BADGE_CLASS}) > .left > .copy,
${TRADE_RESULTS_SELECTOR} .row[data-id]:has(> .${RESULT_SOURCE_BADGE_CLASS}) > .left > .searchBy {
  bottom: 34px !important;
}
${TRADE_RESULTS_SELECTOR} .row[data-id]:has(> .${RESULT_SOURCE_BADGE_CLASS}) > .left > .${RESULT_LEFT_ACTIONS_SECONDARY_CLASS} {
  bottom: 68px !important;
}
${TRADE_RESULTS_SELECTOR} .row[data-id] > .${RESULT_SOURCE_BADGE_CLASS} {
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  box-sizing: border-box;
  height: 22px;
  max-width: calc(25% - 16px);
  margin: 0;
  padding: 0 8px 0 7px;
  border-radius: 2px;
  border: 1px solid rgba(160, 145, 118, 0.28);
  border-left: 2px solid rgba(196, 173, 130, 0.72);
  background: rgba(16, 18, 22, 0.88);
  color: rgba(218, 204, 178, 0.9);
  font-size: 11px;
  line-height: 20px;
  font-weight: 500;
  letter-spacing: 0.01em;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
${TRADE_RESULTS_SELECTOR} .row[data-id] > .${RESULT_SOURCE_BADGE_CLASS}:hover {
  background: rgba(34, 31, 26, 0.94);
  border-color: rgba(196, 173, 130, 0.55);
  border-left-color: rgba(224, 198, 148, 0.95);
  color: rgba(242, 232, 210, 0.98);
}
${TRADE_RESULTS_SELECTOR} .row[data-id] > .${RESULT_SOURCE_BADGE_CLASS}[data-active="true"] {
  background: rgba(30, 58, 138, 0.38);
  border-color: rgba(96, 165, 250, 0.6);
  border-left-color: rgba(147, 197, 253, 0.98);
  color: rgba(219, 234, 254, 0.98);
}
.${RESULT_SOURCE_BADGE_CLASS}__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`.trim();

function escapeAttributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ');
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1;
}

function isBadgeNode(node: Node): boolean {
  if (!isElementNode(node)) return false;
  return (
    node.classList.contains(RESULT_SOURCE_BADGE_CLASS) ||
    node.classList.contains(`${RESULT_SOURCE_BADGE_CLASS}__label`)
  );
}

function isSelfBadgeMutation(mutation: MutationRecord): boolean {
  if (
    isElementNode(mutation.target) &&
    mutation.target.closest?.(`.${RESULT_SOURCE_BADGE_CLASS}`)
  ) {
    return true;
  }
  if (mutation.type !== 'childList') return false;
  const addedCount = mutation.addedNodes.length;
  const removedCount = mutation.removedNodes.length;
  if (addedCount === 0 && removedCount === 0) return false;
  for (const node of Array.from(mutation.addedNodes)) {
    if (!isBadgeNode(node)) return false;
  }
  for (const node of Array.from(mutation.removedNodes)) {
    if (!isBadgeNode(node)) return false;
  }
  return true;
}

function buildItemOwnersMap(entries: Iterable<ResultEntry>): Map<string, string> {
  const owners = new Map<string, string>();
  for (const { itemId, owner } of entries) {
    owners.set(itemId, owner);
  }
  return owners;
}

function buildFilterCss(entries: Iterable<ResultEntry>, filterKey: string | null): string {
  if (!filterKey) return '';
  const hidden: string[] = [];
  for (const [itemId, owner] of buildItemOwnersMap(entries)) {
    if (owner !== filterKey) {
      hidden.push(`.row[data-id="${escapeAttributeValue(itemId)}"]`);
    }
  }
  if (hidden.length === 0) return '';
  return `${TRADE_RESULTS_SELECTOR} :is(${hidden.join(',')}){display:none !important;}`;
}

function syncBadgeActiveAttr(badge: Element, isActive: boolean): void {
  if (isActive) {
    if (badge.getAttribute('data-active') !== 'true') {
      badge.setAttribute('data-active', 'true');
    }
  } else if (badge.hasAttribute('data-active')) {
    badge.removeAttribute('data-active');
  }
}

export function createLiveSearchResultDisplay(
  options: LiveSearchResultDisplayOptions = {},
): LiveSearchResultDisplay {
  const doc = options.document ?? (typeof document !== 'undefined' ? document : undefined);
  const maxTracked = Math.max(1, options.maxTracked ?? DEFAULT_MAX_TRACKED);
  const entries = new Map<string, ResultEntry>();
  const latestSourceNames = new Map<string, string>();
  const retainedSourceNames = new Map<string, string>();
  let filterKey: string | null = null;
  let styleEl: HTMLStyleElement | null = null;
  let observedResultsRoot: Element | null = null;
  let resultsObserver: MutationObserver | null = null;
  let ancestorDetachObserver: MutationObserver | null = null;
  let bootstrapObserver: MutationObserver | null = null;
  const pendingRows = new Set<Element>();
  let flushScheduled = false;
  let disposed = false;

  const effectiveLimit = (limit: number | undefined): number =>
    typeof limit === 'number' && Number.isInteger(limit) && limit > 0
      ? Math.min(limit, maxTracked)
      : maxTracked;

  const resolveSourceName = (ownerKey: string): string | undefined =>
    latestSourceNames.get(ownerKey) ?? retainedSourceNames.get(ownerKey);

  const countOwner = (ownerKey: string): number => {
    let count = 0;
    for (const entry of entries.values()) {
      if (entry.owner === ownerKey) count++;
    }
    return count;
  };

  const buildItemOwners = (): Map<string, string> => buildItemOwnersMap(entries.values());

  const getResultsRoot = (): Element | null => {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    return doc.querySelector(TRADE_RESULTS_SELECTOR);
  };

  const getActiveResultsRoot = (): Element | null =>
    observedResultsRoot?.isConnected ? observedResultsRoot : getResultsRoot();

  const getObserverCtor = (): typeof MutationObserver | undefined => {
    if (!doc) return undefined;
    const ctor = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    return typeof ctor === 'function' ? ctor : undefined;
  };

  const stopObservers = () => {
    resultsObserver?.disconnect();
    resultsObserver = null;
    ancestorDetachObserver?.disconnect();
    ancestorDetachObserver = null;
    bootstrapObserver?.disconnect();
    bootstrapObserver = null;
    observedResultsRoot = null;
    pendingRows.clear();
  };

  const removeStyle = () => {
    styleEl?.remove();
    styleEl = null;
  };

  const syncStyle = () => {
    if (!doc || disposed) return;
    if (entries.size === 0) {
      removeStyle();
      return;
    }
    const filterCss = buildFilterCss(entries.values(), filterKey);
    const css = filterCss ? `${BADGE_CSS}\n${filterCss}` : BADGE_CSS;
    if (!styleEl || !styleEl.isConnected) {
      const existing = doc.getElementById(RESULT_DISPLAY_STYLE_ID);
      if (existing && existing.tagName === 'STYLE') {
        styleEl = existing as HTMLStyleElement;
      } else {
        styleEl = doc.createElement('style');
        styleEl.id = RESULT_DISPLAY_STYLE_ID;
        (doc.head ?? doc.documentElement)?.appendChild(styleEl);
      }
    }
    if (styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  };

  const removeBadgeFromRow = (row: Element) => {
    row.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)?.remove();
  };

  const stampRow = (row: Element, ownerKey: string) => {
    if (!doc || disposed) return;
    const sourceName = resolveSourceName(ownerKey);
    if (!sourceName) {
      removeBadgeFromRow(row);
      return;
    }

    let badge = row.querySelector<HTMLButtonElement>(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`);
    if (!badge) {
      badge = doc.createElement('button');
      badge.type = 'button';
      badge.className = RESULT_SOURCE_BADGE_CLASS;
      const label = doc.createElement('span');
      label.className = `${RESULT_SOURCE_BADGE_CLASS}__label`;
      badge.appendChild(label);
      badge.addEventListener('click', (event) => {
        event.stopPropagation();
        const owner = badge?.getAttribute('data-poexd-source-owner');
        if (owner) options.onSelectOwner?.(owner);
      });
      row.appendChild(badge);
    }

    if (badge.getAttribute('data-poexd-source-owner') !== ownerKey) {
      badge.setAttribute('data-poexd-source-owner', ownerKey);
    }
    const labelEl = badge.querySelector(`.${RESULT_SOURCE_BADGE_CLASS}__label`);
    if (labelEl && labelEl.textContent !== sourceName) {
      labelEl.textContent = sourceName;
    }
    const tooltip = options.formatTooltip ? options.formatTooltip(sourceName) : sourceName;
    if (badge.getAttribute('title') !== tooltip) {
      badge.setAttribute('title', tooltip);
    }
    syncBadgeActiveAttr(badge, filterKey !== null && filterKey === ownerKey);
  };

  const syncRowsForItemIds = (resultsRoot: Element, itemIds: ReadonlySet<string>) => {
    if (itemIds.size === 0) return;
    const itemOwners = buildItemOwners();
    for (const row of Array.from(resultsRoot.querySelectorAll('.row[data-id]'))) {
      const id = row.getAttribute('data-id')?.trim();
      if (!id || !itemIds.has(id)) continue;
      const ownerKey = itemOwners.get(id);
      if (ownerKey) {
        stampRow(row, ownerKey);
      } else {
        removeBadgeFromRow(row);
      }
    }
  };

  const syncActiveBadgeStates = () => {
    const resultsRoot = getActiveResultsRoot();
    if (!resultsRoot) return;
    for (const badge of Array.from(resultsRoot.querySelectorAll(`.${RESULT_SOURCE_BADGE_CLASS}`))) {
      const owner = badge.getAttribute('data-poexd-source-owner');
      syncBadgeActiveAttr(badge, filterKey !== null && owner === filterKey);
    }
  };

  const syncAllRowsInRoot = (root: Element) => {
    if (disposed || entries.size === 0) return;
    const itemOwners = buildItemOwners();
    for (const row of Array.from(root.querySelectorAll('.row[data-id]'))) {
      const id = row.getAttribute('data-id')?.trim();
      if (!id) continue;
      const ownerKey = itemOwners.get(id);
      if (ownerKey) stampRow(row, ownerKey);
    }
  };

  const flushPendingRows = () => {
    flushScheduled = false;
    if (disposed || entries.size === 0 || pendingRows.size === 0) {
      pendingRows.clear();
      return;
    }
    const root = getActiveResultsRoot();
    if (!root) {
      pendingRows.clear();
      return;
    }
    const itemOwners = buildItemOwners();
    for (const row of Array.from(pendingRows)) {
      if (!row.isConnected || row.closest(TRADE_RESULTS_SELECTOR) !== root) continue;
      const id = row.getAttribute('data-id')?.trim();
      if (!id) continue;
      const ownerKey = itemOwners.get(id);
      if (ownerKey) stampRow(row, ownerKey);
    }
    pendingRows.clear();
  };

  const schedulePendingFlush = () => {
    if (flushScheduled || disposed || entries.size === 0) return;
    flushScheduled = true;
    queueMicrotask(flushPendingRows);
  };

  const handleResultsMutations = (mutations: MutationRecord[]) => {
    if (disposed || entries.size === 0) return;
    for (const mutation of mutations) {
      if (isSelfBadgeMutation(mutation)) continue;
      for (const node of Array.from(mutation.addedNodes)) {
        if (!isElementNode(node)) continue;
        if (node.matches('.row[data-id]')) {
          pendingRows.add(node);
        } else {
          for (const row of Array.from(node.querySelectorAll('.row[data-id]'))) {
            pendingRows.add(row);
          }
        }
      }
      if (
        mutation.removedNodes.length > 0 &&
        isElementNode(mutation.target) &&
        mutation.target.matches('.row[data-id]') &&
        !mutation.target.querySelector(`:scope > .${RESULT_SOURCE_BADGE_CLASS}`)
      ) {
        pendingRows.add(mutation.target);
      }
    }
    if (pendingRows.size > 0) {
      schedulePendingFlush();
    }
  };

  const attachBootstrapObserver = () => {
    const ObserverCtor = getObserverCtor();
    const bootstrapTarget = doc?.body ?? doc?.documentElement;
    if (!ObserverCtor || !bootstrapTarget || disposed) return;

    stopObservers();
    bootstrapObserver = new ObserverCtor((mutations) => {
      if (disposed || entries.size === 0) return;
      let hasAddedElement = false;
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (isElementNode(node)) {
            hasAddedElement = true;
            break;
          }
        }
        if (hasAddedElement) break;
      }
      if (!hasAddedElement) return;
      const root = getResultsRoot();
      if (root) {
        attachToResultsRoot(root, true);
      }
    });
    bootstrapObserver.observe(bootstrapTarget, { childList: true, subtree: true });
  };

  const attachToResultsRoot = (root: Element, syncExisting: boolean) => {
    const ObserverCtor = getObserverCtor();
    if (!ObserverCtor || disposed) return;

    stopObservers();
    observedResultsRoot = root;

    resultsObserver = new ObserverCtor(handleResultsMutations);
    resultsObserver.observe(root, { childList: true, subtree: true });

    // 僅以 subtree: false 監聽祖先直屬子節點，偵測 .results 容器被移除或替換而不監聽整份文件子樹
    ancestorDetachObserver = new ObserverCtor(() => {
      if (disposed || entries.size === 0) return;
      if (observedResultsRoot && observedResultsRoot.isConnected) return;
      rebindObserver(true);
    });
    let parent: Node | null = root.parentNode;
    while (parent && parent !== doc) {
      ancestorDetachObserver.observe(parent, { childList: true, subtree: false });
      if (parent === doc?.body) break;
      parent = parent.parentNode;
    }

    if (syncExisting) {
      syncAllRowsInRoot(root);
    }
  };

  const rebindObserver = (syncIfFound: boolean) => {
    if (!doc || disposed || entries.size === 0) return;
    const root = getResultsRoot();
    if (root) {
      if (observedResultsRoot === root && resultsObserver) return;
      attachToResultsRoot(
        root,
        syncIfFound || observedResultsRoot !== null || bootstrapObserver !== null,
      );
    } else if (!bootstrapObserver) {
      attachBootstrapObserver();
    }
  };

  const removeBadgesFromDom = () => {
    if (!doc || typeof doc.querySelectorAll !== 'function') return;
    for (const badge of Array.from(
      doc.querySelectorAll(`${TRADE_RESULTS_SELECTOR} .${RESULT_SOURCE_BADGE_CLASS}`),
    )) {
      badge.remove();
    }
  };

  const resetDisplay = () => {
    entries.clear();
    retainedSourceNames.clear();
    filterKey = null;
    stopObservers();
    removeBadgesFromDom();
    removeStyle();
  };

  return {
    projectDisplayTotal(entryKey, ownerKey, limit) {
      const key = entryKey.trim();
      const owners = [...entries].filter(([k]) => k !== key).map(([, entry]) => entry.owner);
      owners.push(ownerKey);
      const kept = owners.slice(-effectiveLimit(limit));
      return filterKey ? kept.filter((owner) => owner === filterKey).length : kept.length;
    },

    displayTotal() {
      return filterKey ? countOwner(filterKey) : entries.size;
    },

    record(itemId, ownerKey, limit, entryKey) {
      if (disposed) return;
      const id = itemId.trim();
      const owner = ownerKey.trim();
      const key = (entryKey ?? itemId).trim();
      if (!id || !owner || !key) return;

      entries.delete(key);
      entries.set(key, { itemId: id, owner });

      const cap = effectiveLimit(limit);
      const evictedItemIds = new Set<string>();
      while (entries.size > cap) {
        const oldest = entries.entries().next().value;
        if (!oldest) break;
        entries.delete(oldest[0]);
        evictedItemIds.add(oldest[1].itemId);
      }

      syncStyle();
      rebindObserver(false);

      const resultsRoot = getActiveResultsRoot();
      if (resultsRoot) {
        evictedItemIds.add(id);
        syncRowsForItemIds(resultsRoot, evictedItemIds);
      }
    },

    setFilter(ownerKey) {
      if (disposed) return;
      const next = typeof ownerKey === 'string' && ownerKey.trim() ? ownerKey.trim() : null;
      if (next === filterKey) return;
      filterKey = next;
      syncStyle();
      syncActiveBadgeStates();
    },

    getFilter() {
      return filterKey;
    },

    countFor(ownerKey) {
      return countOwner(ownerKey);
    },

    totalCount() {
      return entries.size;
    },

    getOwnerCounts() {
      const counts: Record<string, number> = {};
      for (const entry of entries.values()) {
        counts[entry.owner] = (counts[entry.owner] ?? 0) + 1;
      }
      return counts;
    },

    setSourceNames(names) {
      if (disposed) return;

      const incoming = new Map<string, string>();
      for (const [key, value] of names) {
        const trimmedKey = key.trim();
        const trimmedValue = value.trim();
        if (!trimmedKey || !trimmedValue) continue;
        incoming.set(trimmedKey, trimmedValue);
      }

      for (const [key, value] of latestSourceNames) {
        if (!incoming.has(key)) {
          retainedSourceNames.set(key, value);
        }
      }

      const changedOwners = new Set<string>();
      for (const [key, nextName] of incoming) {
        const prevName = resolveSourceName(key);
        retainedSourceNames.delete(key);
        if (prevName !== nextName) {
          changedOwners.add(key);
        }
      }

      latestSourceNames.clear();
      for (const [key, value] of incoming) {
        latestSourceNames.set(key, value);
      }

      if (changedOwners.size === 0 || entries.size === 0) return;

      const affectedItemIds = new Set<string>();
      for (const [itemId, owner] of buildItemOwners()) {
        if (changedOwners.has(owner)) {
          affectedItemIds.add(itemId);
        }
      }
      if (affectedItemIds.size === 0) return;

      const resultsRoot = getActiveResultsRoot();
      if (resultsRoot) {
        syncRowsForItemIds(resultsRoot, affectedItemIds);
      }
    },

    clear() {
      resetDisplay();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      latestSourceNames.clear();
      resetDisplay();
    },
  };
}
