/**
 * 找相似（ADR-0020）在側邊欄的入口：釘選物品與結果看板透過這裡開啟市集頁上的同一個工作階段。
 * 市集頁（一般搜尋頁與線上搜尋主控台）裝上找相似時登記；未登記時入口不顯示。
 */
import { shallowRef } from 'vue';
import { isSimilarSearchEligible } from './similar-item-search';
import type { PoeVersion } from './trade-context';

export interface SimilarSearchOpenOptions {
  /** 來源物品所屬聯盟（例如釘選快照的 league），在無聯盟路徑頁面作為 fallback */
  league?: string;
}

export interface SimilarSearchEntryPoint {
  version: PoeVersion;
  /** 以這件物品為 Source Item 開啟面板，面板貼齊側邊欄外側並對齊 anchor */
  open(item: unknown, anchor: Element, options?: SimilarSearchOpenOptions): void;
}

const current = shallowRef<SimilarSearchEntryPoint | null>(null);

export function provideSimilarSearchEntry(entry: SimilarSearchEntryPoint): () => void {
  current.value = entry;
  return () => {
    if (current.value === entry) current.value = null;
  };
}

/** 這件物品能不能找相似（在 Vue 範本中使用時會隨登記狀態更新） */
export function canFindSimilar(item: unknown, gameVersion?: PoeVersion): boolean {
  const entry = current.value;
  if (!entry || (gameVersion !== undefined && gameVersion !== entry.version)) return false;
  return isSimilarSearchEligible(item, entry.version);
}

export function findSimilar(
  item: unknown,
  anchor: Element,
  gameVersion?: PoeVersion,
  options?: SimilarSearchOpenOptions,
): boolean {
  if (!canFindSimilar(item, gameVersion)) return false;
  current.value?.open(item, anchor, options);
  return true;
}
