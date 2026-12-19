/**
 * PoE 2 符文覆寫「補裝成本（Completion Cost）」與「落地總成本（Effective Cost）」計算（ADR-0027）。
 *
 * 只計達成覆寫目標實際缺少的工匠石、品質通貨與目標增幅（既有未鎖定孔若已插相同增幅則不重複計費）；
 * 查無官方 Currency Exchange 報價的項目誠實記錄於 `unpricedItems` 而不猜價。
 */
import {
  resolveReadableConvertedPrice,
  type CurrencyRateSnapshot,
  type ListingPrice,
} from '@/utils/price-comparison';
import {
  FALLBACK_POE2_EXCHANGE_IDS,
  findAugmentByName,
  getActivePoE2Socketables,
} from './socketables';
import {
  getSocketedAugmentDisplayName,
  getSocketedAugments,
  isSocketBoundAugment,
} from './slot-and-sockets';
import type {
  AugmentPlanItem,
  CompletionCostBreakdown,
  CompletionCostLine,
  PoE2SocketablesArtifact,
  RawPoeItem,
  SocketAnalysis,
} from './types';

const ARTIFICER_METADATA_ID = 'Metadata/Items/Currency/CurrencyAddEquipmentSocket';
const WHETSTONE_METADATA_ID = 'Metadata/Items/Currency/CurrencyWeaponQuality';
const SCRAP_METADATA_ID = 'Metadata/Items/Currency/CurrencyArmourQuality';

function resolveRateInPrimary(
  currencyId: string | undefined,
  rates: CurrencyRateSnapshot,
): number | undefined {
  if (!currencyId) return undefined;
  if (currencyId === rates.primary) return 1;
  if (!Object.hasOwn(rates.rates, currencyId)) return undefined;
  const val = rates.rates[currencyId];
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : undefined;
}

/** 掛單標價折合主通貨：主通貨本身直接採用金額，其餘依匯率換算；標價無效（空幣別、≤ 0、非有限數）或無法換算時回傳 undefined */
export function convertListingPriceToPrimary(
  price: ListingPrice | undefined,
  rates: CurrencyRateSnapshot | undefined,
): number | undefined {
  if (!price || !rates) return undefined;
  if (!Number.isFinite(price.amount) || price.amount <= 0) return undefined;
  const rate = resolveRateInPrimary(price.currency, rates);
  if (rate === undefined) return undefined;
  const converted = price.amount * rate;
  return Number.isFinite(converted) && converted > 0 ? converted : undefined;
}

function qualityPerOrbForRarity(rarity: string | undefined): number {
  const lower = (rarity ?? '').toLowerCase();
  if (lower === 'normal') return 5;
  if (lower === 'magic') return 2;
  return 1;
}

function roundCost(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 統計現有未鎖定插槽中已鑲嵌的增幅（以 Metadata ID 計數），避免重複計費 */
function countExistingUnlockedAugmentIds(
  raw: RawPoeItem,
  catalog: PoE2SocketablesArtifact,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const aug of getSocketedAugments(raw)) {
    if (isSocketBoundAugment(aug, catalog)) continue;
    const displayName = getSocketedAugmentDisplayName(aug);
    const entry = findAugmentByName(catalog, displayName);
    if (!entry) continue;
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  }
  return counts;
}

export interface ComputeCompletionCostInput {
  raw: RawPoeItem;
  itemKind: 'weapon' | 'armour' | 'sceptre';
  socketAnalysis: SocketAnalysis;
  currentQuality: number;
  targetQuality: number;
  plan: readonly AugmentPlanItem[];
  rates?: CurrencyRateSnapshot;
  currencyExchangeIds?: Readonly<Record<string, string>>;
  socketables?: PoE2SocketablesArtifact;
  listingPrice?: ListingPrice;
}

export function computeCompletionCost(
  input: ComputeCompletionCostInput,
): CompletionCostBreakdown | undefined {
  const { rates } = input;
  if (!rates) return undefined;

  const catalog = getActivePoE2Socketables(input.socketables);
  const idMap = input.currencyExchangeIds ?? FALLBACK_POE2_EXCHANGE_IDS;
  const items: CompletionCostLine[] = [];
  const unpricedItems: string[] = [];
  let totalPrimary = 0;

  const pushLine = (
    kind: CompletionCostLine['kind'],
    name: string,
    count: number,
    metadataId: string | undefined,
  ) => {
    if (count <= 0) return;
    const currencyId = metadataId
      ? (idMap[metadataId] ?? FALLBACK_POE2_EXCHANGE_IDS[metadataId])
      : undefined;
    const unitPrimary = resolveRateInPrimary(currencyId, rates);
    if (unitPrimary !== undefined) {
      const subtotal = roundCost(unitPrimary * count);
      totalPrimary = roundCost(totalPrimary + subtotal);
      items.push({
        kind,
        currencyId,
        name,
        count,
        unitPrimary: roundCost(unitPrimary),
        totalPrimary: subtotal,
      });
    } else {
      unpricedItems.push(name);
      items.push({ kind, currencyId, name, count });
    }
  };

  // 1. 補孔（工匠石）
  const missingSockets = input.socketAnalysis.canAddSockets
    ? Math.max(0, input.socketAnalysis.targetSockets - input.socketAnalysis.currentSockets)
    : 0;
  pushLine('socket', "Artificer's Orb", missingSockets, ARTIFICER_METADATA_ID);

  // 2. 補品質（武器用磨刀石、防具用護甲片；權杖品質不影響精魂故不計入補裝成本）
  const qualityDiff =
    input.itemKind === 'sceptre' ? 0 : Math.max(0, input.targetQuality - input.currentQuality);
  const missingQualityOrbs =
    !input.socketAnalysis.isCraftingLocked && qualityDiff > 0
      ? Math.ceil(qualityDiff / qualityPerOrbForRarity(input.raw.rarity))
      : 0;
  if (missingQualityOrbs > 0) {
    const qualityMeta =
      input.itemKind === 'weapon'
        ? { name: "Blacksmith's Whetstone", id: WHETSTONE_METADATA_ID }
        : { name: "Armourer's Scrap", id: SCRAP_METADATA_ID };
    pushLine('quality', qualityMeta.name, missingQualityOrbs, qualityMeta.id);
  }

  // 3. 補／換目標增幅（扣除未鎖定孔上已經插著的同款目標增幅）
  const existingCounts = countExistingUnlockedAugmentIds(input.raw, catalog);
  for (const slot of input.plan) {
    if (slot.count <= 0) continue;
    const alreadyHave = existingCounts.get(slot.augmentId) ?? 0;
    const needed = Math.max(0, slot.count - alreadyHave);
    if (alreadyHave > 0) {
      existingCounts.set(slot.augmentId, Math.max(0, alreadyHave - slot.count));
    }
    pushLine('augment', slot.name, needed, slot.augmentId);
  }

  const listedPrimary = convertListingPriceToPrimary(input.listingPrice, rates);
  const effectivePrimary =
    listedPrimary !== undefined ? roundCost(listedPrimary + totalPrimary) : undefined;

  const toReadableHint = (
    amount: number | undefined,
  ): { amount: number; currency: string } | undefined => {
    if (amount === undefined || amount <= 0 || amount >= 1) return undefined;
    const readable = resolveReadableConvertedPrice(amount, rates.primary, rates, 'poe2');
    if (readable.currency === rates.primary) return undefined;
    return { amount: readable.amount, currency: readable.currency };
  };
  const readableEffective = toReadableHint(effectivePrimary);
  const readableTotal = toReadableHint(totalPrimary);

  return {
    primaryCurrency: rates.primary,
    missingSockets,
    missingQualityOrbs,
    items,
    totalPrimary,
    unpricedItems,
    ...(listedPrimary !== undefined ? { listedPrimary: roundCost(listedPrimary) } : {}),
    ...(effectivePrimary !== undefined ? { effectivePrimary } : {}),
    ...(readableEffective ? { readableEffective } : {}),
    ...(readableTotal ? { readableTotal } : {}),
  };
}
