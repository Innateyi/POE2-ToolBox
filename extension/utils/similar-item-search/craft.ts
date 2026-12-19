/**
 * PoE 1 確定性 `CraftPlanner`（ADR-0020 Decision 7）：
 * - 工藝台池：`mods-tiers.json` 裡該類別可用的 `master` 單一詞綴（前綴 / 後綴），依階級排序。
 * - `ModFamily` 互斥（缺少 `families` 時退回 `groupIdx`）：候選物品已有同互斥群組的一般 / 破裂詞綴時不能再做那個工藝（例如已有生命就不能工藝生命、法杖已有火傷就不能工藝法傷）。
 * - 工藝台只能加一條工藝詞綴：沒有工藝詞綴時需要空的同類詞綴位置；已有一條時只能洗掉後在同類位置重做。
 * - 工藝台詞綴會在該階範圍內隨機擲值，推算一律用該階的最小值（保證拿到的數值）：
 *   挑階級時選最小值就能補足的最便宜階級；重做同一條工藝只有保證值高於現有數值時才會被採用，不把重擲當成加工。
 * - Harvest 元素抗性互換：已同時有火、冰、雷三種抗性時拒絕。
 * - 局部武器 / 防具工藝（局部物理、平傷害、局部防禦）以 PoB 局部公式重算加工後的 DPS 與防禦（需 `poe1/base-stats.json`）；
 *   craft 探測拿掉局部工藝時一併放寬對應的屬性下限。
 * - 品質補到 20%（品質 20% 相乘，與局部增幅無關）。
 * - PoE 1 飾品：Source Item 有催化劑品質時，未上催化劑的候選物品計入同種 20% 催化劑（含估算成本）。
 * - 汙染、鏡像物品與 PoE 2 一律不加工。
 * 成本優先讀 `mods-tiers.json` 工藝台詞綴的官方 `craftCost`（`poexd-data` 提供），沒有時用保守的預設值。
 */
import { resolveCompactTierFamilies, type ModsTiersArtifact } from '../affix-lexicon';
import { parseModTierCode } from '../trade-item-mods';
import type {
  CraftAffix,
  CraftCostItem,
  CraftPlan,
  CraftPlanner,
  CraftProbe,
  CraftStep,
} from './craft-types';
import { findPoe1Base, type Poe1BaseStats } from './base-stats';
import {
  CATALYST_CURRENCY,
  CATALYST_MAX_QUALITY,
  CATALYSTS_PER_FULL_QUALITY,
  catalystAffects,
  catalystOfItem,
  createCatalystTagLookup,
  hasJewelleryModType,
  isCatalystJewellery,
  type StatTagsLookup,
} from './catalyst';
import {
  FULL_QUALITY,
  QUALITY_PROPERTIES,
  localItemModel,
  localModKind,
  propertiesAtQuality,
  propertyDecimals,
  qualityOfItem,
  roundProperty,
  type LocalChange,
  type LocalItemModel,
} from './local-item';
import type { FetchedResult } from './run-types';
import { candidateActuals, scoreSimilarity } from './similarity';
import { readSourceLines, type SourceLine } from './source-lines';
import { draftContributionsOfStatId } from './stats';
import type { DraftProperty, DraftStat, PropertyId, SimilarSearchDraft } from './types';
import { anchorTierOf, tierWeightOf } from './weights';
import { isRecord, statHashOf } from './guards';

/** 稀有物品的前綴 / 後綴上限 */
const MAX_AFFIXES = 3;
const MAX_PROBES = 2;
/**
 * 保守的工藝台預設成本（依同一條工藝由高到低的階級排名）：最高階 1 神聖石、次高 20 混沌石、其餘 4 混沌石。
 * 只在 `mods-tiers.json` 沒有官方 `craftCost` 時使用。
 */
const FALLBACK_BENCH_COST_BY_RANK: readonly (readonly CraftCostItem[])[] = [
  [{ currency: 'divine', amount: 1 }],
  [{ currency: 'chaos', amount: 20 }],
  [{ currency: 'chaos', amount: 4 }],
];
/** 洗掉工藝詞綴：1 個重鑄石 */
const REMOVE_CRAFTED_COST: readonly CraftCostItem[] = [{ currency: 'scour', amount: 1 }];
const HARVEST_SWAP_COST: readonly CraftCostItem[] = [{ currency: 'chaos', amount: 20 }];
const QUALITY_COST: readonly CraftCostItem[] = [{ currency: 'chaos', amount: 1 }];
const ELEMENT_HASHES = ['stat_3372524247', 'stat_4220027924', 'stat_1671376347'] as const;
const IMPROVE_EPSILON = 1e-9;
const CURRENCY_CODE = /^[a-z0-9-]{1,40}$/i;
/** PoE 1 六種勢力詞綴屬性標籤（對應官方物品 JSON 的 `influences` 鍵名） */
const INFLUENCE_AFFINITIES = new Set([
  'shaper',
  'elder',
  'crusader',
  'redeemer',
  'hunter',
  'warlord',
]);

interface BenchTier {
  min: number;
  max: number;
  cost: CraftCostItem[];
  estimated: boolean;
}

interface BenchFamily {
  /** `explicit.stat_…` */
  statId: string;
  hash: string;
  affix: CraftAffix;
  groupIdx: number;
  /** 官方互斥群組（`ModFamily.Id`）；舊資料無此欄時為空集合，退回 `groupIdx` 判斷 */
  modFamilies: ReadonlySet<string>;
  /** 依最大值由低到高 */
  tiers: BenchTier[];
}

interface ModFamilyRule {
  affix: CraftAffix;
  /** 單一詞綴為 `[hash]`；複合詞綴為該詞綴的全部 stat hash（皆存在於物品上才套用） */
  requiredHashes: readonly string[];
  /** 勢力詞綴所屬勢力（空陣列為一般／非勢力詞綴；非空時僅在物品具對應勢力時套用） */
  influences: readonly string[];
  modFamilies: readonly string[];
}

interface CraftBench {
  families: BenchFamily[];
  familyByHash: Map<string, BenchFamily>;
  /** stat hash → 單一詞綴池裡出現過的 `groupIdx`（舊資料無 `families` 時備援） */
  groupsByHash: Map<string, Set<number>>;
  /** stat hash → 可觸發的 `ModFamily` 規則（依前後綴、勢力與複合詞完整存在過濾） */
  modFamilyRulesByHash: Map<string, ModFamilyRule[]>;
  /** 飾品類別的官方詞綴標籤查詢器（非飾品類別為 undefined） */
  catalystTagsOf?: StatTagsLookup;
}

export interface CreateCraftPlannerInput {
  artifact: ModsTiersArtifact | null | undefined;
  /** 市集類別展開後的 `typeTable` 基底鍵（`modTypesForTradeCategory`） */
  allowedTypes: ReadonlySet<string>;
  englishStatText: (statId: string) => string | undefined;
  /** `poe1/base-stats.json`；沒有時不推算局部武器 / 防具屬性（工藝詞綴照常） */
  baseStats?: Poe1BaseStats | null;
  /** Source Item：craft 探測拿掉局部工藝時，依它的基底與局部詞綴放寬屬性下限 */
  source?: Record<string, unknown>;
}

/**
 * 工藝台詞綴的數值範圍。平加傷害（`Adds # to #`）有最小、最大兩段範圍，和詞綴讀值一樣取兩段的平均。
 */
function rangeOf(params: readonly unknown[]): { min: number; max: number } | undefined {
  const ranges = params.flatMap((param) => {
    const pair = Array.isArray(param) ? param : [param, param];
    const lo = Number(pair[0]);
    const hi = Number(pair.length > 1 ? pair[1] : pair[0]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || (lo === 0 && hi === 0)) return [];
    return [{ min: Math.min(lo, hi), max: Math.max(lo, hi) }];
  });
  if (ranges.length === 0) return undefined;
  const average = (pick: (range: { min: number; max: number }) => number) =>
    ranges.reduce((sum, range) => sum + pick(range), 0) / ranges.length;
  return { min: average((range) => range.min), max: average((range) => range.max) };
}

/**
 * `poexd-data` 同步後的官方成本（`craftCost`：市集通貨代碼 → 數量；跨信任邊界，逐筆驗證）；
 * 沒有或任何一筆格式不對時回傳 undefined，改用保守估算，避免低估成本。
 */
function officialCostOf(tier: unknown): CraftCostItem[] | undefined {
  const raw = isRecord(tier) ? tier.craftCost : undefined;
  if (!isRecord(raw)) return undefined;
  const entries = Object.entries(raw);
  if (entries.length === 0) return undefined;
  const items = entries.flatMap(([currency, amount]) =>
    CURRENCY_CODE.test(currency) &&
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    amount > 0
      ? [{ currency, amount }]
      : [],
  );
  return items.length === entries.length ? items : undefined;
}

/** 讀出物品身上的 PoE 1 勢力鍵（支援 `influences` 物件與舊版頂層 `shaper` / `elder` 布林欄） */
function itemInfluencesOf(item: Record<string, unknown>): Set<string> {
  const result = new Set<string>();
  if (isRecord(item.influences)) {
    for (const [key, active] of Object.entries(item.influences)) {
      if (active === true && INFLUENCE_AFFINITIES.has(key)) result.add(key);
    }
  }
  if (item.shaper === true) result.add('shaper');
  if (item.elder === true) result.add('elder');
  return result;
}

function buildCraftBench(
  artifact: ModsTiersArtifact,
  allowedTypes: ReadonlySet<string>,
): CraftBench | undefined {
  const pending = new Map<
    string,
    {
      family: Omit<BenchFamily, 'tiers' | 'modFamilies'> & { modFamilies: Set<string> };
      tiers: (Omit<BenchTier, 'cost' | 'estimated'> & { official?: CraftCostItem[] })[];
    }
  >();
  const groupsByHash = new Map<string, Set<number>>();
  const modFamilyRulesByHash = new Map<string, ModFamilyRule[]>();
  const seenRuleKeysByHash = new Map<string, Set<string>>();

  for (const tier of artifact.tiers) {
    const affix: CraftAffix | undefined =
      tier.generation_type === '1' ? 'prefix' : tier.generation_type === '2' ? 'suffix' : undefined;
    if (!affix) continue;
    const types = artifact.typeTable[tier.typeIdx];
    if (!Array.isArray(types) || !types.some((type) => allowedTypes.has(type))) continue;
    const statIds = tier.statIds ?? tier.ids ?? (tier.id ? [tier.id] : []);
    if (statIds.length === 0) continue;

    const hashes = [...new Set(statIds.map(statHashOf))];
    const tierFamilies = resolveCompactTierFamilies(artifact, tier);
    const isMaster = tier.affinities?.includes('master') ?? false;

    // 記錄非工藝台詞綴（含單一詞與複合詞）的 ModFamily 互斥規則
    if (!isMaster && tierFamilies.length > 0) {
      const influences = (tier.affinities ?? [])
        .filter((affinity) => INFLUENCE_AFFINITIES.has(affinity))
        .sort();
      const sortedHashes = [...hashes].sort();
      const sortedFamilies = [...tierFamilies].sort();
      const ruleKey = `${affix}|${sortedHashes.join(',')}|${influences.join(',')}|${sortedFamilies.join(',')}`;
      const rule: ModFamilyRule = {
        affix,
        requiredHashes: sortedHashes,
        influences,
        modFamilies: sortedFamilies,
      };
      for (const hash of sortedHashes) {
        let seen = seenRuleKeysByHash.get(hash);
        if (!seen) {
          seen = new Set<string>();
          seenRuleKeysByHash.set(hash, seen);
        }
        if (seen.has(ruleKey)) continue;
        seen.add(ruleKey);
        const list = modFamilyRulesByHash.get(hash) ?? [];
        list.push(rule);
        modFamilyRulesByHash.set(hash, list);
      }
    }

    if (statIds.length !== 1) continue;
    const hash = hashes[0];
    const groups = groupsByHash.get(hash) ?? new Set<number>();
    groups.add(tier.groupIdx);
    groupsByHash.set(hash, groups);
    if (!isMaster) continue;
    const range = rangeOf(tier.params);
    if (!range || range.min < 0) continue;
    const statId = `explicit.${hash}`;
    const bucket = pending.get(statId) ?? {
      family: { statId, hash, affix, groupIdx: tier.groupIdx, modFamilies: new Set<string>() },
      tiers: [],
    };
    for (const fam of tierFamilies) bucket.family.modFamilies.add(fam);
    const official = officialCostOf(tier);
    bucket.tiers.push({ ...range, ...(official ? { official } : {}) });
    pending.set(statId, bucket);
  }
  if (pending.size === 0) return undefined;
  const families = [...pending.values()].map(({ family, tiers }): BenchFamily => {
    const sorted = [...tiers].sort((left, right) => left.max - right.max);
    return {
      ...family,
      tiers: sorted.map(({ official, ...range }, index) => {
        const rank = Math.min(sorted.length - 1 - index, FALLBACK_BENCH_COST_BY_RANK.length - 1);
        return official
          ? { ...range, cost: official, estimated: false }
          : {
              ...range,
              cost: FALLBACK_BENCH_COST_BY_RANK[rank].map((item) => ({ ...item })),
              estimated: true,
            };
      }),
    };
  });
  return {
    families,
    familyByHash: new Map(families.map((family) => [family.hash, family])),
    groupsByHash,
    modFamilyRulesByHash,
    ...(hasJewelleryModType(allowedTypes)
      ? { catalystTagsOf: createCatalystTagLookup(artifact, allowedTypes) }
      : {}),
  };
}

/** 依通貨加總成本（保持第一次出現的順序） */
function sumCosts(items: readonly CraftCostItem[]): CraftCostItem[] {
  const totals = new Map<string, number>();
  for (const item of items)
    totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.amount);
  return [...totals].map(([currency, amount]) => ({ currency, amount }));
}

interface PlanState {
  stats: Map<string, number>;
  properties: Map<string, number>;
}

interface Candidate {
  family: 'bench' | 'harvest' | 'quality' | 'catalyst';
  step: CraftStep;
  state: PlanState;
}

const cloneState = (state: PlanState): PlanState => ({
  stats: new Map(state.stats),
  properties: new Map(state.properties),
});

class DeterministicCraftPlanner implements CraftPlanner {
  private readonly contributions = new Map<string, { key: string; weight: number }[]>();

  constructor(
    private readonly bench: CraftBench,
    private readonly englishStatText: (statId: string) => string | undefined,
    private readonly baseStats: Poe1BaseStats | undefined,
    private readonly source: Record<string, unknown> | undefined,
  ) {}

  /** 物品的 PoB 局部公式模型；沒有基底資料、找不到基底或不是武器 / 防具時回傳 undefined */
  private localModelOf(
    draft: SimilarSearchDraft,
    item: Record<string, unknown>,
    lines: readonly SourceLine[],
  ): LocalItemModel | undefined {
    if (!this.baseStats) return undefined;
    return localItemModel(draft.category, findPoe1Base(this.baseStats, item), item, lines);
  }

  private contributionsOf(statId: string) {
    let cached = this.contributions.get(statId);
    if (!cached) {
      cached = draftContributionsOfStatId(statId, this.englishStatText, 'poe1');
      this.contributions.set(statId, cached);
    }
    return cached;
  }

  /** 工藝台對這個草稿鍵保證能加上的最大貢獻（最高階的最小值 × 權重）與對應的詞綴位置 */
  private benchGuaranteedOf(
    key: string,
  ): { guaranteed: number; affix: CraftAffix; family: BenchFamily } | undefined {
    let best: { guaranteed: number; affix: CraftAffix; family: BenchFamily } | undefined;
    for (const family of this.bench.families) {
      const weight = this.contributionsOf(family.statId).find((part) => part.key === key)?.weight;
      if (!weight || weight <= 0) continue;
      const guaranteed = family.tiers[family.tiers.length - 1].min * weight;
      if (!best || guaranteed > best.guaranteed) best = { guaranteed, affix: family.affix, family };
    }
    return best;
  }

  /**
   * craft 探測拿掉局部武器 / 防具工藝時，加工前的屬性下限（PoB 局部公式，以 Source Item 為模型）：
   * 拿掉來源上的同一條詞綴、再做上工藝台最高階（保證值），增幅類以比例放寬（門檻 × 加工前 ÷ 加工後），
   * 平加類以差值放寬（門檻 − 工藝增加量）。沒有 Source Item、基底資料或不是局部詞綴時回傳 undefined。
   */
  private relaxedPropertiesOf(
    draft: SimilarSearchDraft,
    family: BenchFamily,
  ): Partial<Record<PropertyId, number>> | undefined {
    const kind = localModKind(draft.category, family.statId);
    if (!kind || !this.source) return undefined;
    const lines = readSourceLines(this.source);
    const model = this.localModelOf(draft, this.source, lines);
    if (!model) return undefined;
    const removed = lines
      .filter((line) => statHashOf(line.statId) === family.hash && !line.valueless)
      .map((line) => ({ statId: line.statId, value: -line.value }));
    const added = { statId: family.statId, value: family.tiers[family.tiers.length - 1].min };
    const before = model.values(removed);
    const after = model.values([...removed, added]);
    const minimums: Partial<Record<PropertyId, number>> = {};
    for (const property of draft.properties) {
      const old = before[property.id];
      const next = after[property.id];
      const threshold = property.threshold ?? property.value;
      if (!property.enabled || old === undefined || next === undefined || threshold <= 0) continue;
      if (Math.abs(next - old) < IMPROVE_EPSILON) continue;
      const relaxed =
        kind === 'flat' || next <= 0 ? threshold - (next - old) : (threshold * old) / next;
      minimums[property.id] = Math.max(0, floorProperty(property.id, relaxed));
    }
    return Object.keys(minimums).length > 0 ? minimums : undefined;
  }

  probes(draft: SimilarSearchDraft): CraftProbe[] {
    if (draft.version !== 'poe1') return [];
    const anchorTier = anchorTierOf(draft.stats);
    const isAnchor = (stat: DraftStat) => anchorTier !== undefined && stat.tier === anchorTier;
    const eligible = draft.stats.flatMap((stat, index) => {
      if (stat.role !== 'reference' || stat.valueless || stat.value <= 0) return [];
      const threshold = stat.threshold ?? stat.value;
      if (threshold <= 0) return [];
      const bench = this.benchGuaranteedOf(stat.key);
      if (!bench || bench.guaranteed < threshold) return [];
      return [{ stat, index, bench }];
    });
    eligible.sort(
      (left, right) =>
        Number(Boolean(right.stat.crafted)) - Number(Boolean(left.stat.crafted)) ||
        Number(isAnchor(left.stat)) - Number(isAnchor(right.stat)) ||
        tierWeightOf(left.stat.tier) - tierWeightOf(right.stat.tier) ||
        left.index - right.index,
    );
    // 不重複探測（#44）：同一條工藝台詞綴只探測一次；之後優先換另一種詞綴位置，沒有時才用同一種
    const chosen: typeof eligible = [];
    while (chosen.length < MAX_PROBES) {
      const fresh = eligible.filter(
        (candidate) =>
          !chosen.some(
            (picked) =>
              picked.stat.key === candidate.stat.key ||
              picked.bench.family.statId === candidate.bench.family.statId,
          ),
      );
      const next =
        fresh.find(
          (candidate) => !chosen.some((picked) => picked.bench.affix === candidate.bench.affix),
        ) ?? fresh[0];
      if (!next) break;
      chosen.push(next);
    }
    return chosen.map(({ stat, bench }) => {
      const propertyMinimums = this.relaxedPropertiesOf(draft, bench.family);
      return {
        statKey: stat.key,
        affix: bench.affix,
        benchGuaranteed: bench.guaranteed,
        ...(propertyMinimums ? { propertyMinimums } : {}),
      };
    });
  }

  plan(draft: SimilarSearchDraft, entry: FetchedResult): CraftPlan | undefined {
    if (draft.version !== 'poe1' || !isRecord(entry.item)) return undefined;
    const item = entry.item;
    if (item.corrupted === true || item.duplicated === true || item.mirrored === true) {
      return undefined;
    }
    const lines = readSourceLines(item);
    const model = this.localModelOf(draft, item, lines);
    const truth: PlanState = candidateActuals(draft, item, {
      englishStatText: this.englishStatText,
    });
    const quality = this.qualityGap(draft, item, truth);
    // 官方 `extended` 的防禦 / DPS 已換算 20 品質；只在補品質才跨過門檻時，以目前品質的數值作為加工前狀態
    const original: PlanState = quality ? quality.raw : truth;
    const scoreOf = (state: PlanState) =>
      scoreSimilarity(draft, item, {
        englishStatText: this.englishStatText,
        projection: projectionOf(truth, state),
      }).similarity;

    let state = cloneState(original);
    let best = scoreOf(state);
    const steps: CraftStep[] = [];
    const used = new Set<Candidate['family']>();
    for (;;) {
      const candidates = [
        ...(used.has('quality') || !quality ? [] : [this.qualityCandidate(quality.restore, state)]),
        ...(used.has('harvest') ? [] : this.harvestCandidates(lines, state)),
        ...(used.has('catalyst') ? [] : this.catalystCandidates(draft, item, lines, state)),
        ...(used.has('bench') ? [] : this.benchCandidates(draft, item, lines, state, model)),
      ];
      let chosen: { candidate: Candidate; score: number } | undefined;
      for (const candidate of candidates) {
        const score = scoreOf(candidate.state);
        if (score > (chosen?.score ?? best) + IMPROVE_EPSILON) chosen = { candidate, score };
      }
      if (!chosen) break;
      steps.push(chosen.candidate.step);
      used.add(chosen.candidate.family);
      state = chosen.candidate.state;
      best = chosen.score;
    }
    if (steps.length === 0) return undefined;
    const projection = projectionOf(original, state);
    return {
      steps,
      cost: sumCosts(steps.flatMap((step) => step.cost)),
      projection: {
        ...projection,
        baseline: {
          stats: pick(original.stats, Object.keys(projection.stats)),
          properties: pick(original.properties, Object.keys(projection.properties)),
        },
      },
    };
  }

  private addContribution(state: PlanState, statId: string, value: number): void {
    for (const { key, weight } of this.contributionsOf(statId)) {
      state.stats.set(key, Math.round(((state.stats.get(key) ?? 0) + value * weight) * 100) / 100);
    }
  }

  private benchCandidates(
    draft: SimilarSearchDraft,
    item: Record<string, unknown>,
    lines: readonly SourceLine[],
    state: PlanState,
    model: LocalItemModel | undefined,
  ): Candidate[] {
    const craftedLines = lines.filter((line) => line.category === 'crafted');
    const craftedHashes = [...new Set(craftedLines.map((line) => statHashOf(line.statId)))];
    if (craftedHashes.length > 1) return [];
    const replaced =
      craftedHashes.length === 1 ? this.bench.familyByHash.get(craftedHashes[0]) : undefined;
    if (craftedHashes.length === 1 && !replaced) return [];
    let base = state;
    let openAffixes: Set<CraftAffix>;
    const removed: LocalChange[] = replaced
      ? craftedLines.map((line) => ({ statId: line.statId, value: -line.value }))
      : [];
    const replacedValue = replaced
      ? craftedLines.find((line) => statHashOf(line.statId) === replaced.hash && !line.valueless)
          ?.value
      : undefined;
    if (replaced) {
      base = cloneState(state);
      for (const line of craftedLines) this.addContribution(base, line.statId, -line.value);
      applyLocalChanges(base, state, model, removed, draft.properties);
      openAffixes = new Set([replaced.affix]);
    } else {
      const counts = affixCountsOf(item, this.bench);
      if (!counts) return [];
      openAffixes = new Set(
        (['prefix', 'suffix'] as const).filter((affix) => counts[affix] < MAX_AFFIXES),
      );
    }
    if (openAffixes.size === 0) return [];
    const existingLines = lines.filter(
      (line) =>
        line.category !== 'crafted' && line.category !== 'implicit' && line.category !== 'enchant',
    );
    const existingHashes = new Set(existingLines.map((line) => statHashOf(line.statId)));
    const itemInfluences = itemInfluencesOf(item);
    const lineFamiliesCache = new Map<SourceLine, Set<string>>();
    const modFamiliesOfLine = (line: SourceLine): Set<string> => {
      let cached = lineFamiliesCache.get(line);
      if (cached) return cached;
      cached = new Set<string>();
      const rules = this.bench.modFamilyRulesByHash.get(statHashOf(line.statId));
      if (rules) {
        for (const rule of rules) {
          if (line.affix !== undefined && rule.affix !== line.affix) continue;
          if (
            rule.influences.length > 0 &&
            !rule.influences.some((inf) => itemInfluences.has(inf))
          ) {
            continue;
          }
          if (
            rule.requiredHashes.length > 1 &&
            !rule.requiredHashes.every((hash) => existingHashes.has(hash))
          ) {
            continue;
          }
          for (const fam of rule.modFamilies) cached.add(fam);
        }
      }
      lineFamiliesCache.set(line, cached);
      return cached;
    };
    const isBlockedByExisting = (family: BenchFamily): boolean =>
      existingLines.some((line) => {
        const lineFamilies = modFamiliesOfLine(line);
        if (family.modFamilies.size > 0 && lineFamilies.size > 0) {
          for (const fam of family.modFamilies) {
            if (lineFamilies.has(fam)) return true;
          }
          return false;
        }
        return this.bench.groupsByHash.get(statHashOf(line.statId))?.has(family.groupIdx) ?? false;
      });
    const referenced = draft.stats.filter(
      (stat) => stat.role === 'reference' && !stat.valueless && stat.value > 0,
    );
    const targets = new Map(referenced.map((stat) => [stat.key, stat.value]));
    const thresholds = new Map(
      referenced.map((stat) => [stat.key, Math.min(stat.threshold ?? stat.value, stat.value)]),
    );
    const enabled = draft.properties.filter((property) => property.enabled && property.value > 0);
    const candidates: Candidate[] = [];
    for (const family of this.bench.families) {
      if (!openAffixes.has(family.affix) || isBlockedByExisting(family)) continue;
      const local = localModKind(draft.category, family.statId) ? model : undefined;
      // 工藝台詞綴在範圍內隨機擲值：一律以保證拿到的最小值推算（ADR-0020 只算確定的結果）
      const project = (tier: BenchTier): PlanState => {
        const next = cloneState(base);
        this.addContribution(next, family.statId, tier.min);
        applyLocalChanges(
          next,
          state,
          local,
          [...removed, { statId: family.statId, value: tier.min }],
          draft.properties,
        );
        return next;
      };
      const parts = this.contributionsOf(family.statId).filter(
        (part) => part.weight > 0 && targets.has(part.key),
      );
      const needFor = (goals: ReadonlyMap<string, number>): number =>
        parts.length > 0
          ? Math.max(
              ...parts.map(
                (part) => (goals.get(part.key)! - (base.stats.get(part.key) ?? 0)) / part.weight,
              ),
            )
          : 0;
      const need = needFor(targets);
      // 挑階級以門檻為目標：保證值過門檻的最便宜階級就夠，不為了補滿來源數值選更貴的階級。
      // 目前（含要洗掉的工藝）已經過門檻時，加工只為了補滿來源數值，才以來源數值為目標
      const meetsThreshold = parts.every(
        (part) => (state.stats.get(part.key) ?? 0) >= thresholds.get(part.key)!,
      );
      const goal = meetsThreshold ? need : needFor(thresholds);
      const top = family.tiers[family.tiers.length - 1];
      // 局部工藝只為了屬性（pDPS、能量護盾…）時：挑最便宜、能讓受影響屬性達到原數值的階級
      const affected = local
        ? enabled.filter(
            (property) =>
              (project(top).properties.get(property.id) ?? 0) >
              (base.properties.get(property.id) ?? 0) + IMPROVE_EPSILON,
          )
        : [];
      let tier: BenchTier;
      if (need > 0) {
        tier = family.tiers.find((candidate) => candidate.min >= goal) ?? top;
      } else if (affected.length > 0) {
        tier =
          family.tiers.find((candidate) => {
            const projected = project(candidate);
            return affected.every(
              (property) => (projected.properties.get(property.id) ?? 0) >= property.value,
            );
          }) ?? top;
      } else {
        continue;
      }
      const next = project(tier);
      candidates.push({
        family: 'bench',
        state: next,
        step: {
          kind: 'bench',
          statId: family.statId,
          affix: family.affix,
          value: tier.min,
          min: tier.min,
          max: tier.max,
          ...(replaced ? { fromStatId: replaced.statId } : {}),
          ...(replacedValue !== undefined ? { fromValue: replacedValue } : {}),
          cost: [
            ...(replaced ? REMOVE_CRAFTED_COST.map((cost) => ({ ...cost })) : []),
            ...tier.cost.map((cost) => ({ ...cost })),
          ],
          ...(tier.estimated ? { estimated: true } : {}),
        },
      });
    }
    return candidates;
  }

  /**
   * PoE 1 飾品：Source Item 有催化劑品質、候選物品未上任何催化劑時，計入同種催化劑補到 20%
   * （只放大受影響的詞綴；汙染、鏡像物品在 `plan` 一開始就排除）。
   */
  private catalystCandidates(
    draft: SimilarSearchDraft,
    item: Record<string, unknown>,
    lines: readonly SourceLine[],
    state: PlanState,
  ): Candidate[] {
    const catalyst = draft.catalyst;
    if (!catalyst || !isCatalystJewellery(draft.version, draft.category)) return [];
    if (catalystOfItem(item)) return [];
    const affected = lines.filter((line) =>
      catalystAffects(catalyst.family, line, this.englishStatText, this.bench.catalystTagsOf),
    );
    if (affected.length === 0) return [];
    const next = cloneState(state);
    for (const line of affected) {
      this.addContribution(next, line.statId, (line.value * CATALYST_MAX_QUALITY) / 100);
    }
    return [
      {
        family: 'catalyst',
        state: next,
        step: {
          kind: 'catalyst',
          value: CATALYST_MAX_QUALITY,
          cost: [
            { currency: CATALYST_CURRENCY[catalyst.family], amount: CATALYSTS_PER_FULL_QUALITY },
          ],
          estimated: true,
        },
      },
    ];
  }

  private harvestCandidates(lines: readonly SourceLine[], state: PlanState): Candidate[] {
    const present = new Set(
      lines
        .filter((line) => line.category !== 'implicit' && line.category !== 'enchant')
        .map((line) => statHashOf(line.statId))
        .filter((hash) => (ELEMENT_HASHES as readonly string[]).includes(hash)),
    );
    if (present.size >= ELEMENT_HASHES.length) return [];
    const missing = ELEMENT_HASHES.filter((hash) => !present.has(hash));
    const candidates: Candidate[] = [];
    for (const line of lines) {
      if (line.category !== 'explicit' || line.value <= 0) continue;
      const from = statHashOf(line.statId);
      if (!(ELEMENT_HASHES as readonly string[]).includes(from)) continue;
      for (const to of missing) {
        const next = cloneState(state);
        this.addContribution(next, `explicit.${from}`, -line.value);
        this.addContribution(next, `explicit.${to}`, line.value);
        candidates.push({
          family: 'harvest',
          state: next,
          step: {
            kind: 'harvest',
            fromStatId: `explicit.${from}`,
            statId: `explicit.${to}`,
            value: line.value,
            cost: HARVEST_SWAP_COST.map((cost) => ({ ...cost })),
            estimated: true,
          },
        });
      }
    }
    return candidates;
  }

  /**
   * 品質未滿 20% 時，目前品質下的防禦 / 物理 DPS / 總 DPS（`propertiesAtQuality`，eDPS 不變）；
   * 只有某個啟用的屬性在目前品質下未達門檻、補滿後才達到時回傳（否則品質不影響結果，不列入 Craft Plan）。
   * 回傳時所有受品質影響的屬性一起換成目前品質的數值，讓 DPS 與 pDPS 保持一致。
   */
  private qualityGap(
    draft: SimilarSearchDraft,
    item: Record<string, unknown>,
    truth: PlanState,
  ): { raw: PlanState; restore: Record<string, number> } | undefined {
    const quality = qualityOfItem(item);
    if (quality === undefined || quality >= FULL_QUALITY) return undefined;
    const full = Object.fromEntries(
      [...truth.properties].filter(([, value]) => value > 0),
    ) as Partial<Record<PropertyId, number>>;
    const current = propertiesAtQuality(full, quality);
    const crosses = draft.properties.some((property) => {
      if (!property.enabled || !QUALITY_PROPERTIES.has(property.id)) return false;
      const actual = full[property.id];
      const now = current[property.id];
      const threshold = property.threshold ?? property.value;
      return (
        actual !== undefined &&
        now !== undefined &&
        threshold > 0 &&
        actual >= threshold &&
        now < threshold
      );
    });
    if (!crosses) return undefined;
    const raw = cloneState(truth);
    const restore: Record<string, number> = {};
    for (const [id, value] of Object.entries(current) as [PropertyId, number][]) {
      const actual = full[id];
      if (actual === undefined || Math.abs(actual - value) < IMPROVE_EPSILON) continue;
      raw.properties.set(id, value);
      restore[id] = actual;
    }
    return { raw, restore };
  }

  private qualityCandidate(restore: Record<string, number>, state: PlanState): Candidate {
    const next = cloneState(state);
    for (const [id, value] of Object.entries(restore)) next.properties.set(id, value);
    return {
      family: 'quality',
      state: next,
      step: {
        kind: 'quality',
        value: FULL_QUALITY,
        cost: QUALITY_COST.map((cost) => ({ ...cost })),
        estimated: true,
      },
    };
  }
}

/**
 * 局部工藝改動的屬性：`target` 的屬性 = `reference` 的實際值 + 公式差值（PoB 局部公式，品質 20% 相乘）。
 * 只更新物品上已有或草稿有列的屬性；沒有模型時不動。
 */
function applyLocalChanges(
  target: PlanState,
  reference: PlanState,
  model: LocalItemModel | undefined,
  changes: readonly LocalChange[],
  properties: readonly DraftProperty[],
): void {
  if (!model || changes.length === 0) return;
  const before = model.values();
  const after = model.values(changes);
  const listed = new Set<string>(properties.map((property) => property.id));
  for (const id of Object.keys(after) as PropertyId[]) {
    const delta = (after[id] ?? 0) - (before[id] ?? 0);
    if (Math.abs(delta) < IMPROVE_EPSILON) continue;
    const actual = reference.properties.get(id);
    if (actual === undefined && !listed.has(id)) continue;
    target.properties.set(id, Math.max(0, roundProperty(id, (actual ?? 0) + delta)));
  }
}

/** 放寬後的屬性下限往下取到顯示精度，避免剛好卡在門檻上的物品被擋掉 */
function floorProperty(id: PropertyId, value: number): number {
  const factor = 10 ** propertyDecimals(id);
  return Math.floor(value * factor + IMPROVE_EPSILON) / factor;
}

const pick = (source: Map<string, number>, keys: readonly string[]): Record<string, number> =>
  Object.fromEntries(keys.map((key) => [key, source.get(key) ?? 0]));

function projectionOf(
  original: PlanState,
  state: PlanState,
): Pick<CraftPlan['projection'], 'stats' | 'properties'> {
  const diff = (before: Map<string, number>, after: Map<string, number>) =>
    Object.fromEntries([...after].filter(([key, value]) => (before.get(key) ?? 0) !== value));
  return {
    stats: diff(original.stats, state.stats),
    properties: diff(original.properties, state.properties),
  };
}

const AFFIX_FIELDS = ['explicitMods', 'fracturedMods', 'craftedMods', 'desecratedMods'] as const;

/**
 * 物品目前的前綴 / 後綴數：優先 `extended.prefixes` / `suffixes`，否則依每條詞綴 `mods[].tier`（`P1`、`S3`）去重計算；
 * 工藝詞綴沒有階級代碼時以工藝台池判斷前後綴。有任何詞綴判斷不出位置時回傳 undefined（保守：不建議加工）。
 */
function affixCountsOf(
  item: Record<string, unknown>,
  bench: CraftBench,
): Record<CraftAffix, number> | undefined {
  const extended = isRecord(item.extended) ? item.extended : {};
  if (typeof extended.prefixes === 'number' && typeof extended.suffixes === 'number') {
    return { prefix: extended.prefixes, suffix: extended.suffixes };
  }
  const seen: Record<CraftAffix, Set<string>> = { prefix: new Set(), suffix: new Set() };
  for (const field of AFFIX_FIELDS) {
    const list = item[field];
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!isRecord(entry)) return undefined;
      const hash =
        typeof entry.hash === 'string' ? statHashOf(entry.hash.replace(/^stat\./, '')) : '';
      const mods = Array.isArray(entry.mods) ? entry.mods.filter(isRecord) : [];
      let placed = false;
      for (const mod of mods) {
        const code = parseModTierCode(typeof mod.tier === 'string' ? mod.tier : undefined);
        if (!code) continue;
        seen[code.affixKind].add(`${String(mod.name ?? '')}:${mod.tier}`);
        placed = true;
      }
      if (placed) continue;
      const family = field === 'craftedMods' ? bench.familyByHash.get(hash) : undefined;
      if (!family) return undefined;
      seen[family.affix].add(`crafted:${hash}`);
    }
  }
  return { prefix: seen.prefix.size, suffix: seen.suffix.size };
}

/**
 * 建立 PoE 1 的 CraftPlanner；沒有 tier 資料或該類別沒有任何工藝台詞綴時回傳 undefined（執行流程照常、不加工）。
 */
export function createCraftPlanner(input: CreateCraftPlannerInput): CraftPlanner | undefined {
  if (!input.artifact || !Array.isArray(input.artifact.tiers) || input.allowedTypes.size === 0) {
    return undefined;
  }
  const bench = buildCraftBench(input.artifact, input.allowedTypes);
  return bench
    ? new DeterministicCraftPlanner(
        bench,
        input.englishStatText,
        input.baseStats ?? undefined,
        input.source,
      )
    : undefined;
}
