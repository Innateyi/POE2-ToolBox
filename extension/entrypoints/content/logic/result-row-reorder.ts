import { RESULT_ITEM_ROW_SELECTOR } from './result-left-actions';

/**
 * 官方結果列的實體 DOM 重排（LIS 最小移動）與 MutationObserver 重入守衛（ADR-0027）。
 *
 * 只負責「把列搬到指定順序」：不修改容器的 display 與 flexDirection，完整相容官方
 * layout-immersion、compact 與 compact-two 排版，並保留 Vue 未載入佔位註解位置。
 * 搬移期間 `isReordering` 為 true，剛搬過的列在下一個 microtask 前由 `isRecentlyMovedRow` 回報，
 * 讓結果增強宿主略過自己造成的 DOM 變動。
 */
export class ResultRowMover {
  private reordering = false;
  private readonly recentlyMovedRows = new Set<Element>();

  get isReordering(): boolean {
    return this.reordering;
  }

  isRecentlyMovedRow(node: Node): boolean {
    return this.recentlyMovedRows.has(node as Element);
  }

  /** 將 `rows`（目前位於結果區的列）搬成 `sortedRows` 的順序；已是目標順序時不動作 */
  moveRows(container: Element, rows: readonly Element[], sortedRows: readonly Element[]): void {
    if (this.reordering) return;
    const rowsContainer = getRowsContainer(container);
    clearLegacyFlexOrder(container, rowsContainer, rows);

    const rowSet = new Set(rows);
    const containerChildren = Array.from(rowsContainer.children);
    const currentDomRows = containerChildren.filter((c) => rowSet.has(c));
    const isAlreadySorted =
      currentDomRows.length === sortedRows.length &&
      sortedRows.every((r, idx) => currentDomRows[idx] === r);
    if (isAlreadySorted) return;

    const sentinel = containerChildren.find((child) => {
      if (rowSet.has(child)) return false;
      return (
        child.matches?.('.controls') ||
        child.querySelector?.('.load-more-btn') ||
        child.className?.includes?.('controls') ||
        child.className?.includes?.('load-more')
      );
    });

    const lastCurrentRow = currentDomRows[currentDomRows.length - 1];
    const sentinelIdx = sentinel ? containerChildren.indexOf(sentinel) : -1;
    const lastRowIdx = lastCurrentRow ? containerChildren.indexOf(lastCurrentRow) : -1;
    const sentinelIsAfterRows = sentinelIdx === -1 || sentinelIdx > lastRowIdx;
    const endAnchor: Node | null =
      sentinelIsAfterRows && lastCurrentRow && 'nextSibling' in lastCurrentRow
        ? (lastCurrentRow as ChildNode).nextSibling
        : (sentinel ?? null);

    const currentIndexByRow = new Map<Element, number>();
    currentDomRows.forEach((row, index) => currentIndexByRow.set(row, index));
    const targetIndices = sortedRows.map((row) => currentIndexByRow.get(row) ?? -1);
    const keepInPlace = sentinelIsAfterRows
      ? computeLongestIncreasingPositions(targetIndices)
      : new Set<number>();

    const movedRows: Element[] = [];
    this.reordering = true;
    try {
      let nextAnchor: Node | null = endAnchor;
      for (let i = sortedRows.length - 1; i >= 0; i--) {
        const row = sortedRows[i];
        if (!keepInPlace.has(i)) {
          if (typeof rowsContainer.insertBefore === 'function') {
            rowsContainer.insertBefore(row, nextAnchor);
          } else {
            rowsContainer.appendChild(row);
          }
          movedRows.push(row);
          this.recentlyMovedRows.add(row);
        }
        nextAnchor = row;
      }
    } finally {
      this.reordering = false;
      if (movedRows.length > 0) {
        queueMicrotask(() => {
          for (const row of movedRows) this.recentlyMovedRows.delete(row);
        });
      }
    }
  }

  /** 不需搬移時，只清除舊版以 flex／CSS order 排序留下的行內樣式 */
  clearLegacyOrder(container: Element, rows: readonly Element[]): void {
    clearLegacyFlexOrder(container, getRowsContainer(container), rows);
  }

  /** 釋放時清除舊版以 CSS order 排序留下的行內樣式（含非結果列的子元素） */
  reset(container: Element | null): void {
    this.recentlyMovedRows.clear();
    if (!container) return;
    const rowsContainer = getRowsContainer(container);
    clearLegacyFlexOrder(container, rowsContainer, Array.from(rowsContainer.children));
  }
}

function clearLegacyFlexOrder(
  container: Element,
  rowsContainer: HTMLElement,
  rows: readonly Element[],
): void {
  for (const el of [rowsContainer, container as HTMLElement]) {
    if (el.style.display || el.style.flexDirection) {
      el.style.display = '';
      el.style.flexDirection = '';
    }
  }
  rows.forEach((row) => {
    if ((row as HTMLElement).style.order) (row as HTMLElement).style.order = '';
  });
}

function getRowsContainer(container: Element): HTMLElement {
  const firstRow = container.querySelector(RESULT_ITEM_ROW_SELECTOR);
  if (firstRow && firstRow.parentElement && container.contains(firstRow.parentElement)) {
    return firstRow.parentElement as HTMLElement;
  }
  return container as HTMLElement;
}

function computeLongestIncreasingPositions(values: number[]): Set<number> {
  const n = values.length;
  const tails: number[] = [];
  const tailPos: number[] = [];
  const prevPos = new Array<number>(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const val = values[i];
    if (val < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < val) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = val;
    tailPos[lo] = i;
    if (lo > 0) prevPos[i] = tailPos[lo - 1];
  }

  const kept = new Set<number>();
  let cur = tailPos.length > 0 ? tailPos[tailPos.length - 1] : -1;
  while (cur !== -1) {
    kept.add(cur);
    cur = prevPos[cur];
  }
  return kept;
}
