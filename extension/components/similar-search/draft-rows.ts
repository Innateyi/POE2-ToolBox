/**
 * 找相似面板（ADR-0020）把草稿的一列轉成元件顯示資料與事件轉換的純函式。
 */
import {
  buildSimilarSearchQuery,
  type CraftAffix,
  defaultCountMin,
  type DraftStat,
  type SimilarBatch,
  type SimilarCraftProbeTarget,
  type SimilarPriceCurrency,
  type SimilarSearchDraft,
  type StatDomainChoice,
} from '@/utils/similar-item-search';
import { statDomainOf } from '@/utils/stat-domain-order';
import { t, type I18nKey } from '@/utils/i18n';

export const TOLERANCE_PRESETS = [70, 80, 90, 100] as const;

const CURRENCY_SHORT: Readonly<Record<string, string>> = { chaos: 'c', exalted: 'e', divine: 'd' };

/**
 * 價格軸通貨簡寫（供分頁標籤與 Pareto 圖共用）：混沌石 c、崇高石 e、神聖石 d；
 * 沒有匯率時退回的其他同幣別以官方代碼顯示；省略時為混沌石。
 */
export function currencyUnitShort(currency?: SimilarPriceCurrency): string {
  if (currency === undefined) return 'c';
  return CURRENCY_SHORT[currency] ?? ` ${currency}`;
}

export function formatBasePrice(amount: number, currency?: SimilarPriceCurrency): string {
  return `${amount}${currencyUnitShort(currency)}`;
}

export type SimilarStatBound = 'min' | 'max';

/** 共用列用網域前綴；「不限」顯示成預設搜尋代碼的前綴 */
export function statDomainProps(stat: DraftStat): { domain: string; domains: string[] } {
  const base = statDomainOf(stat.key);
  const toPrefix = (choice: StatDomainChoice): string => (choice === 'any' ? base : choice);
  return {
    domain: toPrefix(stat.domain),
    domains: (stat.domains ?? []).map(toPrefix),
  };
}

export function domainChoiceOf(stat: DraftStat, prefix: string): StatDomainChoice | undefined {
  if (prefix === statDomainOf(stat.key)) return 'any';
  return (stat.domains ?? []).find((choice) => choice === prefix);
}

/** 門檻的方向：無數值詞綴省略、負數為上限、其餘為下限 */
export function statBoundDirection(stat: DraftStat): SimilarStatBound | null {
  if (stat.valueless) return null;
  if (stat.value < 0 || (stat.threshold !== undefined && stat.threshold < 0)) return 'max';
  return 'min';
}

export type SimilarBoundField = 'threshold' | 'limit';

/** 最小／最大欄各對應草稿的哪個欄位：門檻在它的方向，另一側是反方向界線；無數值詞綴回傳 null */
export function statBoundField(stat: DraftStat, bound: SimilarStatBound): SimilarBoundField | null {
  const direction = statBoundDirection(stat);
  if (direction === null) return null;
  return bound === direction ? 'threshold' : 'limit';
}

/** 最小／最大欄的顯示值 */
export function statBoundValue(stat: DraftStat, bound: SimilarStatBound): number | undefined {
  const field = statBoundField(stat, bound);
  return field === null ? undefined : stat[field];
}

export function formatOptionalNumber(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

/**
 * 更新數值草稿文字；若新舊字串相同但 DOM 殘留無效文字（含 `type="number"` 的 `validity.badInput`），
 * 補一次 DOM 回寫以清掉瀏覽器殘留顯示。
 */
export function syncDraftInputText(
  prevText: string,
  nextText: string,
  assign: (value: string) => void,
  input: HTMLInputElement | null,
): void {
  assign(nextText);
  if (prevText === nextText && input && (input.value !== nextText || input.validity?.badInput)) {
    input.value = nextText;
  }
}

/** 解析草稿數值文字：空白回傳 undefined、輸入中（負號或小數點尾）回傳 'incomplete'、無效回傳 'invalid' */
export function parseDraftNumberText(
  text: string,
  badInput = false,
): number | undefined | 'incomplete' | 'invalid' {
  if (badInput) return 'invalid';
  const raw = text.trim();
  if (raw === '') return undefined;
  if (raw === '-' || raw.endsWith('.')) return 'incomplete';
  const value = Number(raw);
  return Number.isFinite(value) ? value : 'invalid';
}

/** 解析草稿數值輸入事件：空白回傳 undefined、輸入中（負號或小數點尾）回傳 'incomplete'、無效回傳 'invalid' */
export function parseDraftNumberInput(event: Event): number | undefined | 'incomplete' | 'invalid' {
  const input = event.target as HTMLInputElement;
  return parseDraftNumberText(input.value, Boolean(input.validity?.badInput));
}

export interface SimilarTabView {
  key: string;
  kind: 'home' | SimilarBatch['kind'];
  index?: number;
  total?: number;
  inexact?: boolean;
  priceMin?: number;
  priceMax?: number;
  priceCurrency?: SimilarPriceCurrency;
  /** craft 探測拿掉的參考詞綴與詞綴類型（分頁提示用） */
  craft?: SimilarCraftProbeTarget;
}

/**
 * 批次分頁順序：
 * - 「我的搜尋」固定在最前（供分隔線左側暫切對照）。
 * - 「依相似度」彙整批次一旦產生即排在相似批次第一位，其次依執行順序列出各批次。
 */
export function tabsOf(batches: readonly SimilarBatch[], homeKey: string): SimilarTabView[] {
  if (batches.length === 0) return [];
  const counters: Partial<Record<SimilarBatch['kind'], number>> = {};
  const similarityTabs: SimilarTabView[] = [];
  const otherTabs: SimilarTabView[] = [];
  for (const batch of batches) {
    const numbered =
      batch.kind === 'relaxed' ||
      batch.kind === 'staircase' ||
      batch.kind === 'deeper' ||
      batch.kind === 'craft';
    const nextCount = numbered ? (counters[batch.kind] ?? 0) + 1 : undefined;
    if (numbered && nextCount !== undefined) counters[batch.kind] = nextCount;
    const index = numbered ? (batch.stepIndex ?? nextCount) : undefined;
    const view: SimilarTabView = {
      key: batch.key,
      kind: batch.kind,
      ...(index !== undefined ? { index } : {}),
      total: batch.total,
      inexact: batch.inexact,
      ...(batch.priceMin !== undefined ? { priceMin: batch.priceMin } : {}),
      ...(batch.priceMax !== undefined ? { priceMax: batch.priceMax } : {}),
      ...(batch.priceCurrency !== undefined ? { priceCurrency: batch.priceCurrency } : {}),
      ...(batch.craft ? { craft: batch.craft } : {}),
    };
    if (batch.kind === 'similarity') similarityTabs.push(view);
    else otherTabs.push(view);
  }
  return [{ key: homeKey, kind: 'home' }, ...similarityTabs, ...otherTabs];
}

export type DraftLineTranslator = (line: string) => string | undefined;

/** 草稿的一條詞綴拆成顯示行並套用共用翻譯；翻不到或原文已在地化時保留原文 */
export function statDisplayLines(text: string, translate?: DraftLineTranslator): string[] {
  return text.split(' / ').flatMap((line) => (translate?.(line) ?? line).split('\n'));
}

const PSEUDO_LABEL_KEYS: Readonly<Record<string, I18nKey>> = {
  'pseudo.pseudo_total_life': 'similarSearch.pseudoLabel.total_life',
  'pseudo.pseudo_total_mana': 'similarSearch.pseudoLabel.total_mana',
  'pseudo.pseudo_total_energy_shield': 'similarSearch.pseudoLabel.total_energy_shield',
  'pseudo.pseudo_total_elemental_resistance':
    'similarSearch.pseudoLabel.total_elemental_resistance',
  'pseudo.pseudo_total_chaos_resistance': 'similarSearch.pseudoLabel.total_chaos_resistance',
  'pseudo.pseudo_total_strength': 'similarSearch.pseudoLabel.total_strength',
  'pseudo.pseudo_total_dexterity': 'similarSearch.pseudoLabel.total_dexterity',
  'pseudo.pseudo_total_intelligence': 'similarSearch.pseudoLabel.total_intelligence',
  'pseudo.pseudo_total_all_attributes': 'similarSearch.pseudoLabel.total_all_attributes',
};

/**
 * pseudo 總和列的名稱（總力量、總元素抗性…）。一行混合詞綴（力量和智慧、火焰和混沌抗性）
 * 會同時加到兩條總和，只顯示詞綴原文時兩列看起來一模一樣，名稱用來區分。
 */
export function pseudoStatLabel(stat: Pick<DraftStat, 'key' | 'pseudo'>): string | undefined {
  if (!stat.pseudo) return undefined;
  const key = PSEUDO_LABEL_KEYS[stat.key];
  return key ? t(key) : undefined;
}

/** 展開時找不到的捨棄詞綴以原鍵退回，有 pseudo 名稱的用名稱，其餘轉成詞綴文字供使用者辨識 */
export function droppedStatLabels(
  dropped: readonly string[],
  draft: SimilarSearchDraft | undefined,
  translate?: DraftLineTranslator,
): string[] {
  if (dropped.length === 0) return [];
  const textByKey = new Map(
    (draft?.stats ?? []).map((stat) => [
      stat.key,
      pseudoStatLabel(stat) ?? statDisplayLines(stat.text, translate).join(' / '),
    ]),
  );
  return dropped.map((key) => textByKey.get(key) ?? key);
}

export type BatchCriteriaPart =
  | { kind: 'aggregated'; batches: number; items: number }
  | { kind: 'strictStats'; count: number }
  | { kind: 'craftSlot'; affix: CraftAffix }
  | { kind: 'countGate'; min: number; total: number }
  | { kind: 'requiredStats'; count: number }
  | { kind: 'properties'; count: number }
  | { kind: 'priceMin'; label: string }
  | { kind: 'priceMax'; label: string }
  | { kind: 'weightMin'; value: number }
  | { kind: 'sortPrice' }
  | { kind: 'sortWeight'; marketWeighted: boolean }
  | { kind: 'dropped'; count: number };

/** 整理單一批次（或彙整批次）實際啟用的搜尋條件摘要，供結果視圖逐批說明 */
export function batchCriteriaPartsOf(
  batch: SimilarBatch | undefined,
  allBatches: readonly SimilarBatch[],
): BatchCriteriaPart[] {
  if (!batch) return [];
  if (batch.kind === 'similarity') {
    const searchBatchCount = allBatches.filter((item) => item.kind !== 'similarity').length;
    return [
      {
        kind: 'aggregated',
        batches: Math.max(1, searchBatchCount),
        items: batch.results.length,
      },
    ];
  }
  const parts: BatchCriteriaPart[] = [];
  const criteria = batch.criteria;
  if (criteria) {
    if (criteria.strictThresholds && criteria.keptReferenceCount > 0) {
      parts.push({ kind: 'strictStats', count: criteria.keptReferenceCount });
      if (criteria.craftAffix) parts.push({ kind: 'craftSlot', affix: criteria.craftAffix });
    } else if (batch.countMin !== undefined && criteria.keptReferenceCount > 0) {
      parts.push({
        kind: 'countGate',
        min: Math.min(batch.countMin, criteria.keptReferenceCount),
        total: criteria.keptReferenceCount,
      });
    }
    if (criteria.requiredCount > 0) {
      parts.push({ kind: 'requiredStats', count: criteria.requiredCount });
    }
    if (criteria.propertyCount > 0) {
      parts.push({ kind: 'properties', count: criteria.propertyCount });
    }
  } else if (batch.countMin !== undefined) {
    parts.push({ kind: 'countGate', min: batch.countMin, total: batch.countMin });
  }
  if (batch.priceMin !== undefined) {
    parts.push({ kind: 'priceMin', label: formatBasePrice(batch.priceMin, batch.priceCurrency) });
  }
  if (batch.priceMax !== undefined) {
    parts.push({ kind: 'priceMax', label: formatBasePrice(batch.priceMax, batch.priceCurrency) });
  }
  if (batch.weightMin !== undefined) {
    parts.push({ kind: 'weightMin', value: Math.round(batch.weightMin * 100) / 100 });
  }
  if (criteria) {
    parts.push(
      criteria.sort === 'weight'
        ? { kind: 'sortWeight', marketWeighted: criteria.usedMarketWeights }
        : { kind: 'sortPrice' },
    );
    if (criteria.droppedCount > 0) {
      parts.push({ kind: 'dropped', count: criteria.droppedCount });
    }
  }
  return parts;
}

/** 編輯草稿當下預估會因查詢複雜度上限被略過的參考詞綴鍵（涵蓋嚴格與預算階梯／放寬階段） */
export function predictedDroppedKeys(draft: SimilarSearchDraft | undefined): string[] {
  if (!draft) return [];
  const refCount = draft.stats.filter((stat) => stat.role === 'reference').length;
  const strictDropped = buildSimilarSearchQuery(draft, { phase: 'strict' }).dropped;
  const staircaseDropped = buildSimilarSearchQuery(draft, {
    phase: 'staircase',
    countMin: defaultCountMin(refCount),
    priceMax: 1,
  }).dropped;
  if (strictDropped.length === 0 && staircaseDropped.length === 0) return [];
  return [...new Set([...strictDropped, ...staircaseDropped])];
}
