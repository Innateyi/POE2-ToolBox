/**
 * Quick Open（快速開啟）的項目整理與比對：PoeXD 動作與常用詞綴群組整理成同一份清單，
 * 輸入後以智慧搜尋比對。書籤與歷史留在側邊欄，那裡有封面、資料夾與時間，看著找比清單順手。
 * 純函式，不碰 DOM、Chrome 或 Vue。
 */
import { filterBySmartSearch } from '@/utils/smart-search';

export type QuickOpenActionId =
  | 'open-console'
  | 'send-to-console'
  | 'open-market-analytics'
  | 'open-settings'
  | 'toggle-sidebar-pinning';

export interface QuickOpenTemplateSource {
  readonly id: string;
  readonly name: string;
}

export type QuickOpenItem =
  | {
      readonly kind: 'template';
      readonly key: string;
      readonly label: string;
      readonly source: QuickOpenTemplateSource;
    }
  | {
      readonly kind: 'action';
      readonly key: string;
      readonly label: string;
      readonly action: QuickOpenActionId;
    };

export interface QuickOpenSources {
  readonly templates: readonly QuickOpenTemplateSource[];
  readonly actions: readonly { readonly id: QuickOpenActionId; readonly label: string }[];
}

/** 最多列出的項目數，避免上百個常用詞綴群組拖慢清單 */
export const QUICK_OPEN_MAX_RESULTS = 50;

/** 動作在前（數量少、固定），常用詞綴群組依使用者排好的順序接在後面 */
export function buildQuickOpenItems(sources: QuickOpenSources): readonly QuickOpenItem[] {
  const actions = sources.actions.map((action): QuickOpenItem => ({
    kind: 'action',
    key: `action:${action.id}`,
    label: action.label,
    action: action.id,
  }));
  const templates = sources.templates.map((source): QuickOpenItem => ({
    kind: 'template',
    key: `template:${source.id}`,
    label: source.name,
    source,
  }));
  return [...actions, ...templates];
}

/** 空白查詢列出全部；有查詢時以智慧搜尋比對名稱 */
export function filterQuickOpenItems(
  items: readonly QuickOpenItem[],
  query: string,
): readonly QuickOpenItem[] {
  return filterBySmartSearch(query, items, (item) => item.label).slice(0, QUICK_OPEN_MAX_RESULTS);
}
