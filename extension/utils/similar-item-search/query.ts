/**
 * Similar Search Draft → 官方 `/search` 請求（ADR-0020 Decision 4）。
 * - `stats[0]`：參考 stat 的加權群組，權重為 `(Tier 權重 × 動態市場權重) / max(target, slotSoftCap)`，依 `statgroup.0` 由高到低排序。
 *   加權群組裡的 `min` 不會篩掉物品、`max` 會，所以單一 stat 的門檻一律放在 `and` 群組。
 * - `stats[1]`（放寬／地板／階梯階段）：參考 stat 的 `count` 群組，要求至少符合 `countMin` 條詞綴，避免偏科裝混入；
 *   每條詞綴帶 55% 軟下限，擋掉 1c 低階垃圾裝拉低地板價（`countFloor: 'none'` 退回不帶數值）。
 * - `stats[最後]`：必要 stat 的 `and` 群組；嚴格搜尋另外要求每個參考 stat 達到門檻。
 * - `trade_filters.filters.price.max`（預算階梯／深入階段）：官方相對價格上限（PoE 1 混沌石、PoE 2 崇高石）。
 * - 武器與防具屬性是篩選下限；物品等級、插槽、連線、汙染、勢力與鏡像不帶入。
 */
import type { PoeVersion } from '../trade-context';
import type {
  CraftAffix,
  DraftProperty,
  DraftStat,
  SimilarBaseCurrency,
  SimilarCraftProbeTarget,
  SimilarSearchDraft,
  SimilarSearchQuery,
  SimilarSearchQueryOptions,
} from './types';
import { activeBudget, budgetPriceOption } from './budget';
import { statThresholdFor, thresholdFor } from './threshold';
import { defaultStatDivisor, effectiveStatMultiplier } from './weights';

/** 官方查詢複雜度上限與各部分的成本（沿用 Path of Building 的估算） */
const COMPLEXITY = {
  limit: 200,
  base: 4,
  weightGroup: 54,
  countGroup: 4,
  andGroup: 4,
  stat: 4,
  filter: 3,
} as const;
const WEIGHT_DIGITS = 6;
const NON_UNIQUE = 'nonunique';
const PROPERTY_SECTION = {
  poe1: { weapon: 'weapon_filters', armour: 'armour_filters' },
  poe2: { weapon: 'equipment_filters', armour: 'equipment_filters' },
} as const;
const ARMOUR_PROPERTIES = new Set(['ar', 'ev', 'es', 'ward']);
/** craft 探測的 `count(min: 1)` 群組有 2 條 pseudo（4 + 2 × 4 = 12 複雜度） */
const CRAFT_SLOT_STATS = 2;
/** craft 探測的 `corrupted: false`、`mirrored: false` */
const CRAFT_MISC_FILTERS = 2;

type Bound = { min?: number; max?: number };

/**
 * 門檻與反方向界線 → 官方 `{ min, max }`：門檻是下限（負數詞綴則為上限），`limit` 是另一側。
 */
const boundOf = (threshold: number | undefined, negative = false, limit?: number): Bound => {
  const upper = negative || (threshold !== undefined && threshold < 0);
  return {
    ...(threshold !== undefined ? (upper ? { max: threshold } : { min: threshold }) : {}),
    ...(limit !== undefined ? (upper ? { min: limit } : { max: limit }) : {}),
  };
};

/**
 * 放寬 `count` 群組裡每條參考詞綴的軟下限（來源數值的百分比）：沒有階級表可用時的預設
 * （pseudo 總和、催化劑飾品）。有階級表時改用 `softFloors`（往下放兩階的下限）。
 */
const COUNT_SOFT_FLOOR = 70;
/** 放寬時一定要有的核心詞綴：來源物品 T1／T2 的參考詞綴 */
const MAX_CORE_TIER = 2;

/** 伺服器端加權分母：外部（WeightProvider）指定優先，否則 `max(|target|, slotSoftCap)` */
function divisorOf(
  stat: DraftStat,
  category: string,
  statDivisors?: Readonly<Record<string, number>>,
): number {
  const override = statDivisors?.[stat.key];
  if (typeof override === 'number' && Number.isFinite(override) && override !== 0) return override;
  return defaultStatDivisor(stat, category);
}

const weightOf = (
  stat: DraftStat,
  category: string,
  options: Pick<SimilarSearchQueryOptions, 'statWeights' | 'statDivisors'>,
): number => {
  const factor = 10 ** WEIGHT_DIGITS;
  return (
    Math.round(
      (effectiveStatMultiplier(stat, options.statWeights) * factor) /
        divisorOf(stat, category, options.statDivisors),
    ) / factor
  );
};

/**
 * 參考 stat 剛好達到來源數值時在 weight 群組貢獻的加權總和（正規化分母後可能小於倍率本身），
 * 供執行流程估算 `weightMin`。
 */
export function referenceWeightAtTarget(
  stat: DraftStat,
  category: string,
  options: Pick<SimilarSearchQueryOptions, 'statWeights' | 'statDivisors'> = {},
): number {
  const target = stat.value === 0 ? 1 : stat.value;
  return (
    (effectiveStatMultiplier(stat, options.statWeights) * target) /
    divisorOf(stat, category, options.statDivisors)
  );
}

/**
 * 放寬查詢的軟下限：有階級表時取往下兩階的下限（`override`），否則來源數值的 70%（負數為上限）；
 * 使用者門檻更寬時以門檻為準；沒有數字的詞綴不設
 */
/**
 * 使用者親手改過的門檻（不是容忍度算出來的值）：放寬階段照樣要求，不套軟下限。
 * 只改上限時 `customized` 也會是 true，所以要跟容忍度算出的門檻比對。
 */
export function isUserThreshold(stat: DraftStat, tolerance: number): boolean {
  return (
    stat.customized &&
    !stat.valueless &&
    stat.threshold !== undefined &&
    stat.threshold !== statThresholdFor(stat.baselineValue ?? stat.value, tolerance)
  );
}

function userThresholdBound(stat: DraftStat): Bound {
  const threshold = stat.threshold as number;
  return { ...(stat.value < 0 ? { max: threshold } : { min: threshold }), ...limitBoundOf(stat) };
}

function softFloorOf(stat: DraftStat, override?: number): Bound {
  if (stat.valueless) return {};
  // 飾品催化劑：軟下限以 0% 品質基準計算，不擋掉同階未上催化劑的物品
  const percent = thresholdFor(stat.baselineValue ?? stat.value, COUNT_SOFT_FLOOR);
  // 階級表的下限（往下兩階）只會收緊：階距寬的詞綴（生命回復）往下兩階可能只剩一半
  const soft =
    override === undefined || !Number.isFinite(override) || override === 0
      ? percent
      : stat.value < 0
        ? Math.min(percent, override)
        : Math.max(percent, override);
  if (soft === 0) return limitBoundOf(stat);
  if (stat.value < 0) {
    return {
      max: stat.threshold !== undefined ? Math.max(soft, stat.threshold) : soft,
      ...limitBoundOf(stat),
    };
  }
  return {
    min: stat.threshold !== undefined ? Math.min(soft, stat.threshold) : soft,
    ...limitBoundOf(stat),
  };
}

/** 使用者設的反方向界線：放寬（軟下限或拿掉下限重試）時照樣保留 */
function limitBoundOf(stat: DraftStat): Bound {
  if (stat.limit === undefined) return {};
  return stat.value < 0 ? { min: stat.limit } : { max: stat.limit };
}

/** 依遊戲版本回傳官方相對價格篩選的基準通貨（PoE 1 混沌石、PoE 2 崇高石） */
export function baseCurrencyOf(version: PoeVersion): SimilarBaseCurrency {
  return version === 'poe2' ? 'exalted' : 'chaos';
}

/** 放寬時預設的 `count` 下限：3 條以上允許缺 1 條（N - 1），1～2 條要求先保留全數詞綴（但拿掉數值下限） */
export function defaultCountMin(referenceCount: number): number | undefined {
  if (referenceCount <= 0) return undefined;
  return referenceCount >= 3 ? referenceCount - 1 : referenceCount;
}

/** 越不重要越先捨棄：階級數字越大越不重要，沒有階級的排最後，同階級時後出現的先捨棄 */
function dropOrder(stats: readonly DraftStat[]): DraftStat[] {
  return stats
    .map((stat, index) => ({ stat, index }))
    .sort(
      (left, right) =>
        (right.stat.tier ?? Infinity) - (left.stat.tier ?? Infinity) || right.index - left.index,
    )
    .map(({ stat }) => stat);
}

interface ComplexityShape {
  reference: number;
  required: number;
  filters: number;
  strict: boolean;
  includeWeightGroup: boolean;
  includeCountGroup: boolean;
  includeCraftGroup?: boolean;
}

function complexityOf(shape: ComplexityShape): number {
  const andStats = shape.required + (shape.strict ? shape.reference : 0);
  return (
    COMPLEXITY.base +
    shape.filters * COMPLEXITY.filter +
    (shape.includeWeightGroup && shape.reference > 0
      ? COMPLEXITY.weightGroup + shape.reference * COMPLEXITY.stat
      : 0) +
    (shape.includeCountGroup && shape.reference > 0
      ? COMPLEXITY.countGroup + shape.reference * COMPLEXITY.stat
      : 0) +
    (andStats > 0 ? COMPLEXITY.andGroup + andStats * COMPLEXITY.stat : 0) +
    (shape.includeCraftGroup ? COMPLEXITY.countGroup + CRAFT_SLOT_STATS * COMPLEXITY.stat : 0)
  );
}

/** 依複雜度上限挑出要帶入的參考 stat，回傳保留與捨棄的部分 */
function fitReferenceStats(
  reference: readonly DraftStat[],
  shape: Omit<ComplexityShape, 'reference'>,
): { kept: DraftStat[]; dropped: DraftStat[] } {
  const order = dropOrder(reference);
  const dropped: DraftStat[] = [];
  while (
    dropped.length < order.length &&
    complexityOf({ ...shape, reference: reference.length - dropped.length }) > COMPLEXITY.limit
  ) {
    dropped.push(order[dropped.length]);
  }
  return { kept: reference.filter((stat) => !dropped.includes(stat)), dropped };
}

function propertyFilters(draft: SimilarSearchDraft, properties: readonly DraftProperty[]) {
  const sections = PROPERTY_SECTION[draft.version];
  return properties.reduce<Record<string, { filters: Record<string, Bound> }>>((acc, property) => {
    const section = ARMOUR_PROPERTIES.has(property.id) ? sections.armour : sections.weapon;
    const filters = {
      ...acc[section]?.filters,
      [property.id]: boundOf(property.threshold, false, property.limit),
    };
    return { ...acc, [section]: { filters } };
  }, {});
}

/** craft 探測的局部屬性下限取代草稿門檻；放寬到 0 以下的屬性不帶篩選 */
function craftPropertyThresholds(
  properties: readonly DraftProperty[],
  minimums: SimilarCraftProbeTarget['propertyMinimums'],
): DraftProperty[] {
  if (!minimums) return [...properties];
  return properties.flatMap((property) => {
    const minimum = minimums[property.id];
    if (minimum === undefined) return [property];
    return minimum > 0 ? [{ ...property, threshold: minimum }] : [];
  });
}

function typeFilters(draft: SimilarSearchDraft) {
  return {
    type_filters: {
      filters: {
        ...(draft.scope === 'category' ? { category: { option: draft.category } } : {}),
        rarity: { option: NON_UNIQUE },
      },
    },
  };
}

/** 將價格下限正規化為官方查詢用的正整數；無效或 ≤ 0 回傳 undefined */
export function normalizePriceMin(priceMin: number | undefined): number | undefined {
  return priceMin !== undefined && Number.isFinite(priceMin) && priceMin > 0
    ? Math.max(1, Math.floor(priceMin))
    : undefined;
}

/** 將價格上限正規化為官方查詢用的正整數；無效或 ≤ 0 回傳 undefined */
export function normalizePriceMax(priceMax: number | undefined): number | undefined {
  return priceMax !== undefined && Number.isFinite(priceMax) && priceMax > 0
    ? Math.ceil(priceMax)
    : undefined;
}

const BUDGET_PRECISION = 100;

/**
 * 將使用者預算正規化為官方查詢用的上限：保留兩位小數並無條件捨去，確保不超過預算
 * （官方價格篩選接受小數；`normalizePriceMax` 的進位只適用於執行流程自己的價格軸）。
 */
export function normalizeBudgetMax(budgetMax: number | undefined): number | undefined {
  if (budgetMax === undefined || !Number.isFinite(budgetMax) || budgetMax <= 0) return undefined;
  return Math.max(
    1 / BUDGET_PRECISION,
    Math.floor(budgetMax * BUDGET_PRECISION) / BUDGET_PRECISION,
  );
}

/**
 * 執行流程的價格區間與使用者預算合併：上限取較低者；有預算時通貨選項固定為預算的官方 option
 * （執行流程保證此時價格軸與預算同單位，見 `run.ts`）。
 */
function resolvePriceFilter(
  draft: SimilarSearchDraft,
  options: SimilarSearchQueryOptions,
): { priceMin?: number; priceMax?: number; priceCurrency?: string } {
  const priceMin = normalizePriceMin(options.priceMin);
  const runMax = normalizePriceMax(options.priceMax);
  const budget = activeBudget(draft);
  if (!budget) {
    return {
      ...(priceMin !== undefined ? { priceMin } : {}),
      ...(runMax !== undefined ? { priceMax: runMax } : {}),
      ...(options.priceCurrency ? { priceCurrency: options.priceCurrency } : {}),
    };
  }
  const budgetMax = normalizeBudgetMax(budget.max)!;
  const priceCurrency = budgetPriceOption(budget);
  return {
    ...(priceMin !== undefined ? { priceMin } : {}),
    priceMax: runMax !== undefined ? Math.min(runMax, budgetMax) : budgetMax,
    ...(priceCurrency ? { priceCurrency } : {}),
  };
}

function priceFilter(min: number | undefined, max: number | undefined, currency?: string) {
  if (min === undefined && max === undefined) return {};
  return {
    trade_filters: {
      filters: {
        price: {
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
          ...(currency ? { option: currency } : {}),
        },
      },
    },
  };
}

/** craft 探測：同類詞綴有空位，或有一條可以洗掉重做的工藝詞綴 */
function craftSlotGroup(affix: CraftAffix) {
  return {
    type: 'count',
    value: { min: 1 },
    filters: [
      { id: `pseudo.pseudo_number_of_empty_${affix}_mods`, value: { min: 1 } },
      { id: `pseudo.pseudo_number_of_crafted_${affix}_mods`, value: { min: 1 } },
    ],
  };
}

/**
 * 放寬時一定要有的核心詞綴：T1／T2 的參考詞綴。只有全部核心詞綴都放得進 `countMin - 1` 條時才套用，
 * 讓「至少 N 條」群組至少要求一條、可缺的條數不變，而且缺的只能是次要詞綴；
 * 核心詞綴太多（例如全是 T1）時不挑其中幾條硬性要求，維持原本的「任 N 條」。
 */
function coreStatsOf(kept: readonly DraftStat[], countMin: number): DraftStat[] {
  const core = kept.filter((stat) => stat.tier !== undefined && stat.tier <= MAX_CORE_TIER);
  return core.length > 0 && core.length <= countMin - 1 ? core : [];
}

function statGroups(
  draft: SimilarSearchDraft,
  kept: readonly DraftStat[],
  required: readonly DraftStat[],
  options: SimilarSearchQueryOptions,
  shape: {
    strict: boolean;
    craft: SimilarCraftProbeTarget | undefined;
    includeWeightGroup: boolean;
    includeCountGroup: boolean;
  },
) {
  const { strict, craft, includeWeightGroup, includeCountGroup } = shape;
  const craftGroup = craft ? [craftSlotGroup(craft.affix)] : [];
  const weightGroup =
    includeWeightGroup && kept.length > 0
      ? [
          {
            type: 'weight',
            filters: kept.map((stat) => ({
              id: stat.id,
              value: { weight: weightOf(stat, draft.category, options) },
            })),
            ...(options.weightMin !== undefined ? { value: { min: options.weightMin } } : {}),
          },
        ]
      : [];
  const countMin =
    includeCountGroup && kept.length > 0 && options.countMin !== undefined
      ? Math.max(1, Math.min(options.countMin, kept.length))
      : undefined;
  const relaxedBound = (stat: DraftStat): Bound =>
    isUserThreshold(stat, draft.tolerance)
      ? userThresholdBound(stat)
      : options.countFloor === 'none'
        ? limitBoundOf(stat)
        : softFloorOf(stat, options.softFloors?.[stat.key]);
  // 核心詞綴（T1／T2）放寬時一定要有：移到 and 群組（同樣用軟下限），其餘詞綴才進「至少 N 條」
  const core = countMin !== undefined ? coreStatsOf(kept, countMin) : [];
  const rest = kept.filter((stat) => !core.includes(stat));
  const restCountMin = countMin !== undefined ? countMin - core.length : undefined;
  const countGroup =
    restCountMin !== undefined && rest.length > 0
      ? [
          {
            type: 'count',
            value: { min: restCountMin },
            filters: rest.map((stat) => ({ id: stat.id, value: relaxedBound(stat) })),
          },
        ]
      : [];
  const andFilters = [
    ...required.map((stat) => ({
      id: stat.id,
      value: boundOf(stat.threshold, stat.value < 0, stat.limit),
    })),
    ...(strict
      ? kept.map((stat) => ({
          id: stat.id,
          value: boundOf(stat.threshold, stat.value < 0, stat.limit),
        }))
      : core.map((stat) => ({ id: stat.id, value: relaxedBound(stat) }))),
  ];
  const andGroup = andFilters.length > 0 ? [{ type: 'and', filters: andFilters }] : [];
  return [...weightGroup, ...countGroup, ...craftGroup, ...andGroup];
}

function resolveSortByWeight(
  draft: SimilarSearchDraft,
  options: SimilarSearchQueryOptions,
): boolean {
  if (options.sort === 'weight') return true;
  if (options.sort === 'price') return false;
  switch (options.phase) {
    case 'floor':
    case 'craft':
      return false;
    case 'ceiling':
    case 'staircase':
    case 'deeper':
      return true;
    case 'strict':
    case 'relaxed':
      return draft.goal === 'upgrade';
  }
}

export function buildSimilarSearchQuery(
  draft: SimilarSearchDraft,
  options: SimilarSearchQueryOptions,
): SimilarSearchQuery {
  const craft = options.phase === 'craft' ? options.craft : undefined;
  const required = draft.stats.filter((stat) => stat.role === 'required');
  // craft 探測拿掉可由工藝台補足的那一條參考詞綴
  const reference = draft.stats.filter(
    (stat) => stat.role === 'reference' && stat.key !== craft?.statKey,
  );
  const properties = craftPropertyThresholds(
    draft.properties.filter((property) => property.enabled),
    craft?.propertyMinimums,
  );
  const typeFilterCount = (draft.scope === 'category' ? 2 : 1) + (craft ? CRAFT_MISC_FILTERS : 0);
  const { priceMin, priceMax, priceCurrency } = resolvePriceFilter(draft, options);
  const hasPriceFilter = priceMin !== undefined || priceMax !== undefined;
  // craft 階段一律視為嚴格（即使沒有帶探測目標），與 `statGroups` 共用同一個判斷
  const strict = options.phase === 'strict' || options.phase === 'craft';
  const sortByWeight = resolveSortByWeight(draft, options);
  // 僅在需要依加權排序或篩選加權下限時才掛載 weight 群組，避免純價格排序（嚴格同級／地板價／深入地板價）浪費 54+4N 複雜度
  const includeWeightGroup = options.weightMin !== undefined || sortByWeight;
  const includeCountGroup = !strict && options.countMin !== undefined && options.countMin > 0;
  const { kept, dropped } = fitReferenceStats(reference, {
    required: required.length,
    filters: properties.length + typeFilterCount + (hasPriceFilter ? 1 : 0),
    strict,
    includeWeightGroup,
    includeCountGroup,
    includeCraftGroup: craft !== undefined,
  });
  const stats = statGroups(draft, kept, required, options, {
    strict,
    craft,
    includeWeightGroup,
    includeCountGroup,
  });
  const query = {
    status: { option: draft.status },
    ...(draft.scope === 'base' && draft.baseType ? { type: draft.baseType } : {}),
    stats: stats.length > 0 ? stats : [{ type: 'and', filters: [] }],
    filters: {
      ...typeFilters(draft),
      ...propertyFilters(draft, properties),
      ...priceFilter(priceMin, priceMax, priceCurrency),
      ...(craft
        ? {
            misc_filters: {
              filters: { corrupted: { option: 'false' }, mirrored: { option: 'false' } },
            },
          }
        : {}),
    },
  };
  return {
    body: {
      query,
      sort:
        sortByWeight && includeWeightGroup && kept.length > 0
          ? { 'statgroup.0': 'desc' }
          : { price: 'asc' },
    },
    dropped: dropped.map((stat) => stat.key),
  };
}
