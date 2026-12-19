import { computed, watch, type Ref } from 'vue';
import { useConversionCurrency } from '@/components/sidebar/composables/useConversionCurrency';
import { useCurrencyRates } from '@/components/sidebar/composables/useCurrencyRates';
import { useDebouncedRef } from '@/components/sidebar/composables/useDebouncedSearch';
import { useRuneOverride } from '@/components/sidebar/composables/useRuneOverride';
import { currencyDisplayOf } from '@/components/sidebar/result-board/result-board-format';
import { useTradeModDictionary } from '@/components/sidebar/result-board/useTradeModDictionary';
import { OFFICIAL_RESULT_CAP } from '@/entrypoints/content/logic/result-board-runtime';
import {
  formatActiveRuneTargets,
  formatNormalizedOverrideSummary,
  type NormalizedOverrideSummary,
} from '@/utils/poe2-item-normalizer';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import type { BoardFilterState } from '@/utils/result-board/board-filter-store';
import type { LoaderState } from '@/utils/result-board/board-loader';
import {
  buildBoardOverrideMetrics,
  resolveEffectiveOverrideMetric,
  type BoardOverrideFilter,
  type BoardOverrideMetricsResult,
} from '@/utils/result-board/board-override';
import {
  describeMatchedMods,
  parsePriceBound,
  projectBoardView,
  resolveBoardPriceFilterModel,
  type BoardSortMode,
  type BoardViewProjection,
} from '@/utils/result-board/board-projection';
import {
  buildBoardEntrySearchLines,
  resolveBoardLeague,
} from '@/utils/result-board/board-search-context';
import type { BoardState } from '@/utils/result-board/board-session';
import type { PoeVersion } from '@/utils/trade-context';
import { translateStatLines } from '@/utils/trade-stat-dictionary';
import type { ResultBoardWorkspaceHost } from './host';

/** 暫時停用搜尋結果看板內的 PoE 2 符文覆寫計算、篩選、排序與顯示 */
export const RESULT_BOARD_RUNE_OVERRIDE_ENABLED = false;

export interface BoardProjectionInput {
  host: ResultBoardWorkspaceHost;
  version: PoeVersion;
  session: Readonly<Ref<BoardState>>;
  filters: Readonly<Ref<BoardFilterState>>;
  loader: Readonly<Ref<LoaderState>>;
  sortMode: Readonly<Ref<BoardSortMode>>;
  /** 沒有任何介面需要看板內容時為 false：投影、匯率與詞綴字典全部短路 */
  active: () => boolean;
}

/** 投影實際讀取的篩選欄位；輸入中的關鍵字、勾選與門檻設定等其他欄位變動時不重跑投影 */
const PROJECTION_FILTER_KEYS = [
  'instantOnly',
  'hideSold',
  'priceMinText',
  'priceMaxText',
  'priceCurrency',
  'itemMinSellerCount',
  'selectedSellerAccount',
  'modConditions',
  'modQuickFilter',
  'overrideMetric',
  'overrideMinText',
  'overrideMaxText',
] as const satisfies readonly (keyof BoardFilterState)[];

type ProjectionFilters = Pick<BoardFilterState, (typeof PROJECTION_FILTER_KEYS)[number]>;

const EMPTY_SUMMARIES: ReadonlyMap<string, NormalizedOverrideSummary> = new Map();
const EMPTY_MATCHED_MODS: ReadonlyMap<string, readonly string[]> = new Map();

/**
 * 側邊欄看板與官方快速篩選／內嵌賣家帶共用的唯一一份投影管線：匯率、詞綴字典、
 * 關鍵字防抖、價格篩選模型、符文覆寫指標與 `projectBoardView`。
 */
export function createBoardProjection(input: BoardProjectionInput) {
  const { host, version, session, filters, loader, sortMode, active } = input;
  const { board, sources } = host;

  /** 新頁面（`/trade`）掛載時網址尚無聯盟，搜尋後才透過 SPA 路由補上，每次使用時動態讀取 */
  function resolveLeague(entryLeague?: string): string | undefined {
    return resolveBoardLeague(
      session.value.ledger.entries,
      board,
      sources.readUrlLeague(),
      entryLeague,
    );
  }

  const { rates, ensureRates } = useCurrencyRates({
    version,
    resolveLeague,
    immediate: false,
    loadRates: sources.loadRates,
  });
  const conversionCurrency = useConversionCurrency(version);

  const { modDictTick, ensureModDictionary } = useTradeModDictionary(
    version,
    sources.loadDictionaries,
  );

  const {
    selection: runeConfig,
    socketables,
    currencyExchangeIds,
    enabled: runeOverrideEnabled,
  } = useRuneOverride(version, {
    active: RESULT_BOARD_RUNE_OVERRIDE_ENABLED,
    runtime: sources.runeOverride(),
  });

  const overrideMetrics = computed<BoardOverrideMetricsResult | undefined>(() => {
    if (version !== 'poe2' || !active() || !runeOverrideEnabled.value) return undefined;
    return buildBoardOverrideMetrics(
      session.value.ledger.entries,
      (id) => board.readEntryItem(id),
      runeConfig.value,
      {
        socketables: socketables.value,
        currencyExchangeIds: currencyExchangeIds.value,
        rates: rates.value,
      },
    );
  });

  const debouncedKeyword = useDebouncedRef(() => filters.value.keyword);
  const debouncedModPickerQuery = useDebouncedRef(() => filters.value.modPickerQuery);

  watch(debouncedKeyword, (value) => {
    if (value.trim() && active()) ensureModDictionary();
  });

  /** 關鍵字還在防抖中（輸入中），尚未反映到投影 */
  const hasPendingKeyword = computed(
    () =>
      filters.value.keyword.trim().length > 0 && debouncedKeyword.value !== filters.value.keyword,
  );

  const extraSearchLines = (entry: BoardEntry): readonly string[] =>
    buildBoardEntrySearchLines(entry, board, version);

  const projectionFilters = computed<ProjectionFilters>((previous) => {
    const current = filters.value;
    return previous && PROJECTION_FILTER_KEYS.every((key) => previous[key] === current[key])
      ? previous
      : current;
  });

  const priceFilterModel = computed(() =>
    resolveBoardPriceFilterModel({
      version,
      rates: rates.value,
      entries: session.value.ledger.entries,
      selectedCurrency: projectionFilters.value.priceCurrency,
      resolveCurrencyDisplay: (code) => currencyDisplayOf(code, session.value.currencies, version),
      conversionCurrency: conversionCurrency.value,
    }),
  );

  const view = computed<BoardViewProjection | null>(() => {
    if (!active()) return null;
    void modDictTick.value;
    const currentFilters = projectionFilters.value;
    const state = session.value;
    const currentOverrideMetrics = overrideMetrics.value;
    const resolvedMetric = resolveEffectiveOverrideMetric(
      currentFilters.overrideMetric,
      currentOverrideMetrics?.availableMetrics ?? [],
    );
    const overrideMin = parsePriceBound(currentFilters.overrideMinText);
    const overrideMax = parsePriceBound(currentFilters.overrideMaxText);
    const overrideFilter: BoardOverrideFilter | undefined =
      resolvedMetric && (overrideMin !== undefined || overrideMax !== undefined)
        ? { metric: resolvedMetric, min: overrideMin, max: overrideMax }
        : undefined;

    return projectBoardView({
      entries: state.ledger.entries,
      marks: state.marks,
      hiddenAccounts: state.hiddenAccounts,
      sortMode: sortMode.value,
      instantOnly: currentFilters.instantOnly,
      hideSold: currentFilters.hideSold,
      keyword: debouncedKeyword.value,
      priceMin: parsePriceBound(currentFilters.priceMinText),
      priceMax: parsePriceBound(currentFilters.priceMaxText),
      priceCurrency: priceFilterModel.value.currencyCode,
      itemMinSellerCount: currentFilters.itemMinSellerCount,
      selectedSellerAccount: currentFilters.selectedSellerAccount,
      modConditions: currentFilters.modConditions,
      modPickerQuery: debouncedModPickerQuery.value,
      modQuickFilter: currentFilters.modQuickFilter,
      overrideFilter,
      overrideMetrics: currentOverrideMetrics,
      rates: rates.value,
      extraSearchLines,
      resolveStatLabel: (hash) => translateStatLines(hash, version).join(' / '),
    });
  });

  const overrideSummaryById = computed<ReadonlyMap<string, NormalizedOverrideSummary>>(() => {
    const byId = overrideMetrics.value?.byId;
    if (!byId || byId.size === 0) return EMPTY_SUMMARIES;
    const map = new Map<string, NormalizedOverrideSummary>();
    const config = runeConfig.value;
    for (const [id, entry] of byId) {
      const summary = formatNormalizedOverrideSummary(entry.stats, config);
      if (summary) map.set(id, summary);
    }
    return map;
  });

  const overrideTargetText = computed(() => {
    const result = overrideMetrics.value;
    if (!result || result.availableMetrics.length === 0) return '';
    return formatActiveRuneTargets(runeConfig.value, result.presence);
  });

  /** 字典裡的翻譯模板；查不到（回傳原 stat id）時交由呼叫端改用詞綴原文 */
  function resolveStatTemplate(statId: string): string | undefined {
    const lines = translateStatLines(statId, version);
    return lines.length === 1 && lines[0] === statId ? undefined : lines.join(' / ');
  }

  /** 以 computed 快取每筆可見物品命中的詞綴文字，避免切換選單等無關重繪時逐列重算 */
  const matchedModsById = computed<ReadonlyMap<string, readonly string[]>>(() => {
    void modDictTick.value;
    const conditions = projectionFilters.value.modConditions;
    const projected = view.value;
    if (conditions.length === 0 || !projected) return EMPTY_MATCHED_MODS;
    const map = new Map<string, readonly string[]>();
    for (const entry of projected.filteredEntries) {
      map.set(entry.id, describeMatchedMods(entry, conditions, resolveStatTemplate));
    }
    return map;
  });

  const canLoadMore = computed(() => {
    void loader.value;
    return session.value.summary === undefined || !board.isComplete();
  });

  const listedCount = computed(() => {
    const summary = session.value.summary;
    return summary ? Math.min(summary.resultCount, OFFICIAL_RESULT_CAP) : undefined;
  });

  return {
    resolveLeague,
    rates,
    conversionCurrency,
    ensureRates,
    ensureModDictionary,
    hasPendingKeyword,
    priceFilterModel,
    view,
    overrideSummary: (id: string) => overrideSummaryById.value.get(id),
    overrideTargetText,
    matchedModsById,
    canLoadMore,
    listedCount,
  };
}

export type BoardProjection = ReturnType<typeof createBoardProjection>;
