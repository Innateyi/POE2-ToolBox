/**
 * Smart Search（ADR-0024）在 content 與 main world 之間共用的 DOM 標記。
 * 兩個 world 共用同一份 DOM，用屬性傳遞狀態就不需要額外的跨世界訊息，也沒有載入順序問題。
 */

/** 設在 `<html>` 上：Smart Search 偏好開啟中（content 依偏好設定，main world 在每次比對時讀取） */
export const SMART_SEARCH_ENABLED_ATTRIBUTE = 'data-poexd-smart-search-enabled';

/** 設在官方 multiselect 根元素上：這個下拉已由 Smart Search 接管，content 不再自動補 `~` */
export const SMART_SEARCH_TAKEOVER_ATTRIBUTE = 'data-poexd-smart-search';

export function setSmartSearchEnabled(doc: Document, enabled: boolean): void {
  doc.documentElement.toggleAttribute(SMART_SEARCH_ENABLED_ATTRIBUTE, enabled);
}

export function isSmartSearchEnabled(doc: Document): boolean {
  return doc.documentElement.hasAttribute(SMART_SEARCH_ENABLED_ATTRIBUTE);
}

export function isInsideSmartSearchDropdown(element: Element): boolean {
  return element.closest(`[${SMART_SEARCH_TAKEOVER_ATTRIBUTE}]`) !== null;
}

/** 官方 vue-multiselect 展開選項清單的容器選擇器 */
export const DROPDOWN_CONTENT_WRAPPER_SELECTOR = '.multiselect__content-wrapper';

export function mutationTargetElement(record: MutationRecord): Element | null {
  const target = record.target as Node | null;
  if (!target) return null;
  return typeof (target as Element).closest === 'function'
    ? (target as Element)
    : (target.parentElement ?? null);
}

/** 判斷變更是否發生在官方下拉選項清單內（輸入時會批量替換 `<li>`，無需觸發重標／重掃） */
export function isDropdownOptionsMutation(record: MutationRecord): boolean {
  return Boolean(mutationTargetElement(record)?.closest(DROPDOWN_CONTENT_WRAPPER_SELECTOR));
}
