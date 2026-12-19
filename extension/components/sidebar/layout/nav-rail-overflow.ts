export interface NavRailOverflowInput {
  readonly availableHeight: number;
  readonly paddingY: number;
  readonly gap: number;
  readonly itemHeight: number;
  readonly dividerHeight: number;
  readonly moduleTabCount: number;
  readonly actionCount: number;
  readonly fixedTabCount: number;
}

/** 計算導覽列指定按鈕數與分隔線在 flex-col 下所需的垂直高度。 */
export function measureNavRailNeededHeight(params: {
  readonly visibleTabs: number;
  readonly visibleActions: number;
  readonly hasOverflowButton: boolean;
  readonly fixedTabCount: number;
  readonly itemHeight: number;
  readonly gap: number;
  readonly dividerHeight: number;
}): number {
  const buttonCount =
    params.visibleTabs +
    params.visibleActions +
    (params.hasOverflowButton ? 1 : 0) +
    params.fixedTabCount;
  if (buttonCount === 0) return 0;

  const hasDivider = params.visibleTabs > 0 && params.visibleActions > 0;
  const childCount = buttonCount + (hasDivider ? 1 : 0);
  return (
    buttonCount * params.itemHeight +
    (hasDivider ? params.dividerHeight : 0) +
    Math.max(0, childCount - 1) * params.gap
  );
}

/**
 * 依導覽列目前可用高度計算可直接顯示的上半部項目數（先保留頂部模組分頁，再保留外部入口；
 * 放不下時從尾端收進「更多功能」選單 popover，保留底部的工具與設定分頁）。
 */
export function computeVisibleUpperCount(input: NavRailOverflowInput): number {
  const totalUpper = input.moduleTabCount + input.actionCount;
  if (input.availableHeight <= 0 || input.itemHeight <= 0 || totalUpper === 0) {
    return totalUpper;
  }

  const innerHeight = Math.max(0, input.availableHeight - input.paddingY);
  const fitsAll =
    measureNavRailNeededHeight({
      visibleTabs: input.moduleTabCount,
      visibleActions: input.actionCount,
      hasOverflowButton: false,
      fixedTabCount: input.fixedTabCount,
      itemHeight: input.itemHeight,
      gap: input.gap,
      dividerHeight: input.dividerHeight,
    }) <= innerHeight;
  if (fitsAll) return totalUpper;

  for (let count = totalUpper - 1; count >= 0; count -= 1) {
    const visibleTabs = Math.min(count, input.moduleTabCount);
    const visibleActions = Math.max(0, count - input.moduleTabCount);
    const fitsWithOverflow =
      measureNavRailNeededHeight({
        visibleTabs,
        visibleActions,
        hasOverflowButton: true,
        fixedTabCount: input.fixedTabCount,
        itemHeight: input.itemHeight,
        gap: input.gap,
        dividerHeight: input.dividerHeight,
      }) <= innerHeight;
    if (fitsWithOverflow) return count;
  }

  return 0;
}
