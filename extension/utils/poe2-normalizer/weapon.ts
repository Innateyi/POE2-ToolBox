/**
 * PoE 2 1.0 攻擊武器符文覆寫試算與自動最佳配符引擎（ADR-0027）。
 *
 * 支援：
 * - 完整淨底還原（物傷 %、局部物理點傷、元素點傷、混沌點傷、局部攻速 %）
 * - 三種局部增幅放大係數分流（泛用 / 僅符文 / 僅靈魂核心）
 * - 可達品質上限推算（如 Maximum Quality is 40%）
 * - 自動推導模式（`auto_dps` 比較鍛鐵與三元素點傷，排除混沌）＋ 正交 `allowApsCore`／`allowChaosCore`（各上限 1 孔）
 * - 同時輸出 DPS 與單次傷害（DPH / Phys DPH）及補裝／落地總成本
 */
import { computeCompletionCost } from './completion-cost';
import {
  collectSocketedWeaponMods,
  extractAps,
  extractAugmentEffectBreakdown,
  extractIncPhysPercent,
  extractLocalIncAttackSpeedPercent,
  extractQualityPercent,
  extractRuneFlatChaosAvg,
  extractRuneFlatElemAvg,
  extractRuneFlatPhysAvg,
  getAugmentMultiplier,
  type AugmentEffectBreakdown,
} from './mod-extractors';
import {
  collectEquipmentMods,
  getSocketedAugments,
  isSocketBoundAugment,
  resolveTargetQuality,
} from './slot-and-sockets';
import {
  AUGMENT_IDS,
  TIER_AUGMENT_IDS,
  findAugmentById,
  getActivePoE2Socketables,
  getAugmentScalarValue,
  inferAugmentTypeFromItem,
  isAugmentAllowedOnItem,
} from './socketables';
import type {
  AugmentPlanItem,
  NormalizePoe2Options,
  PoE2AugmentType,
  PoE2SocketablesArtifact,
  RawPoeItem,
  RuneBudgetTier,
  RuneOverrideSelection,
  SocketAnalysis,
  WeaponDamageSnapshot,
  WeaponNormalizedStats,
  WeaponRuneSelection,
} from './types';

function roundToTwo(num: number): number {
  return Math.round(num * 100) / 100;
}

/** 武器上一組符文的局部貢獻（現有全部符文或僅鎖定的插槽綁定增幅） */
interface WeaponRuneContribution {
  incPhys: number;
  flatPhys: number;
  flatElem: number;
  flatChaos: number;
  incAps: number;
}

interface WeaponRuneCandidate {
  augmentId: string;
  name: string;
  augmentType: PoE2AugmentType;
  kind: 'phys_percent' | 'flat_elem' | 'flat_chaos';
  value: number;
  limit?: number;
}

interface WeaponPlanEval {
  pdps: number;
  edps: number;
  chaosDps: number;
  dps: number;
  aps: number;
  dph: number;
  pdph: number;
  edph: number;
  afterRune: WeaponDamageSnapshot;
  plan: AugmentPlanItem[];
}

type ManualWeaponMode = Exclude<WeaponRuneSelection['type'], 'none' | 'auto_dps'>;

const MANUAL_WEAPON_EFFECT: Record<
  ManualWeaponMode,
  {
    effectKind: 'phys_percent' | 'flat_fire' | 'flat_cold' | 'flat_lightning' | 'flat_chaos';
    kind: WeaponRuneCandidate['kind'];
  }
> = {
  phys_percent: { effectKind: 'phys_percent', kind: 'phys_percent' },
  flat_fire: { effectKind: 'flat_fire', kind: 'flat_elem' },
  flat_cold: { effectKind: 'flat_cold', kind: 'flat_elem' },
  flat_lightning: { effectKind: 'flat_lightning', kind: 'flat_elem' },
  flat_chaos: { effectKind: 'flat_chaos', kind: 'flat_chaos' },
};

/** 由（手動模式, 預算階級）解析目標增幅 ID；數值一律在試算時由 catalog 讀取 */
function resolveManualWeaponAugmentId(mode: ManualWeaponMode, tier: RuneBudgetTier): string {
  const ids = TIER_AUGMENT_IDS[tier];
  switch (mode) {
    case 'phys_percent':
      return ids.iron;
    case 'flat_fire':
      return ids.desert;
    case 'flat_cold':
      return ids.glacial;
    case 'flat_lightning':
      return ids.storm;
    case 'flat_chaos':
      return AUGMENT_IDS.citaqualotlChaos;
  }
}

function buildManualCandidate(
  weaponRune: WeaponRuneSelection,
  catalog: PoE2SocketablesArtifact,
): WeaponRuneCandidate | null {
  if (weaponRune.type === 'none' || weaponRune.type === 'auto_dps') {
    return null;
  }
  const { effectKind, kind } = MANUAL_WEAPON_EFFECT[weaponRune.type];
  const augmentId = resolveManualWeaponAugmentId(weaponRune.type, weaponRune.tier ?? 'perfect');
  const entry = findAugmentById(catalog, augmentId);
  return {
    augmentId,
    name: entry?.name ?? augmentId,
    augmentType: entry?.augmentType ?? (weaponRune.type === 'flat_chaos' ? 'soul_core' : 'rune'),
    kind,
    value: getAugmentScalarValue(catalog, augmentId, effectKind, 0),
    limit: entry?.limit,
  };
}

function getAutoCandidates(
  tier: RuneBudgetTier,
  catalog: PoE2SocketablesArtifact,
): WeaponRuneCandidate[] {
  const ids = TIER_AUGMENT_IDS[tier];
  const makeCandidate = (
    augmentId: string,
    effectKind: 'phys_percent' | 'flat_fire' | 'flat_cold' | 'flat_lightning',
    kind: WeaponRuneCandidate['kind'],
  ): WeaponRuneCandidate => {
    const entry = findAugmentById(catalog, augmentId);
    return {
      augmentId,
      name: entry?.name ?? augmentId,
      augmentType: entry?.augmentType ?? 'rune',
      kind,
      value: getAugmentScalarValue(catalog, augmentId, effectKind, 0),
    };
  };

  // 比較鍛鐵與三元素點傷（1.0 數值下暴風均傷最高，若未來版本改動火／冰數值會自動改選）
  return [
    makeCandidate(ids.iron, 'phys_percent', 'phys_percent'),
    makeCandidate(ids.storm, 'flat_lightning', 'flat_elem'),
    makeCandidate(ids.desert, 'flat_fire', 'flat_elem'),
    makeCandidate(ids.glacial, 'flat_cold', 'flat_elem'),
  ];
}

export function normalizeWeapon(
  raw: RawPoeItem,
  socketAnalysis: SocketAnalysis,
  config: RuneOverrideSelection,
  options?: NormalizePoe2Options,
): WeaponNormalizedStats {
  const catalog = getActivePoE2Socketables(options?.socketables);
  const currentPdps = raw.extended?.pdps ?? 0;
  const currentEdps = raw.extended?.edps ?? 0;
  const currentDps = raw.extended?.dps ?? currentPdps + currentEdps;
  const currentAps = extractAps(raw.properties);
  const currentQuality = extractQualityPercent(raw.properties);
  const isCraftingLocked = socketAnalysis.isCraftingLocked;
  // 官方 extended.pdps / extended.dps 對未鎖定且品質 < 20% 的武器已自動對齊至 20% 品質
  const baselineQuality =
    raw.extended?.dps !== undefined || raw.extended?.pdps !== undefined
      ? isCraftingLocked
        ? currentQuality
        : Math.max(20, currentQuality)
      : currentQuality;
  const { targetQuality } = resolveTargetQuality(raw, currentQuality);

  const equipmentMods = collectEquipmentMods(raw);

  // 1. 裝備自身詞綴：局部物傷 %、局部攻速 %、三種增幅放大係數
  const explicitIncPhys = extractIncPhysPercent(equipmentMods);
  const explicitIncAps = extractLocalIncAttackSpeedPercent(equipmentMods);
  const augmentEffects = extractAugmentEffectBreakdown(equipmentMods);

  // 2. 現有符文詞綴：物傷 %、物理點傷、元素點傷、混沌點傷、局部攻速 %
  const runeIncPhys = extractIncPhysPercent(raw.runeMods);
  const runeFlatPhysAvg = extractRuneFlatPhysAvg(raw.runeMods);
  const runeFlatElemAvg = extractRuneFlatElemAvg(raw.runeMods);
  const runeFlatChaosAvg = extractRuneFlatChaosAvg(raw.runeMods);
  const runeIncAps = extractLocalIncAttackSpeedPercent(raw.runeMods);

  const runeFlatElemDps = roundToTwo(runeFlatElemAvg * currentAps);
  const runeFlatChaosDps = roundToTwo(runeFlatChaosAvg * currentAps);

  // 3. 插槽綁定增幅的固有貢獻（逐顆依其增幅類型計算放大倍率）
  const lockedAugments = getSocketedAugments(raw).filter((aug) =>
    isSocketBoundAugment(aug, catalog),
  );
  let lockedIncPhysRaw = 0;
  let lockedFlatPhysRaw = 0;
  let lockedFlatElemRaw = 0;
  let lockedFlatChaosRaw = 0;
  let lockedIncApsRaw = 0;

  for (const aug of lockedAugments) {
    const augType = inferAugmentTypeFromItem(aug, catalog);
    const mult = getAugmentMultiplier(augmentEffects, augType);
    const augMods = collectSocketedWeaponMods([aug]);
    lockedIncPhysRaw += Math.round(extractIncPhysPercent(augMods) * mult);
    lockedFlatPhysRaw += extractRuneFlatPhysAvg(augMods) * mult;
    lockedFlatElemRaw += extractRuneFlatElemAvg(augMods) * mult;
    lockedFlatChaosRaw += extractRuneFlatChaosAvg(augMods) * mult;
    lockedIncApsRaw += Math.round(extractLocalIncAttackSpeedPercent(augMods) * mult);
  }

  const existingRunes: WeaponRuneContribution = {
    incPhys: runeIncPhys,
    flatPhys: runeFlatPhysAvg,
    flatElem: runeFlatElemAvg,
    flatChaos: runeFlatChaosAvg,
    incAps: runeIncAps,
  };
  // 已複製裝備完全凍結：既有符文（含未綁定）全數視為鎖定（ADR-0027）
  const lockedRunes: WeaponRuneContribution = socketAnalysis.isMirrored
    ? existingRunes
    : {
        incPhys: Math.min(runeIncPhys, lockedIncPhysRaw),
        flatPhys: Math.min(runeFlatPhysAvg, lockedFlatPhysRaw),
        flatElem: Math.min(runeFlatElemAvg, lockedFlatElemRaw),
        flatChaos: Math.min(runeFlatChaosAvg, lockedFlatChaosRaw),
        incAps: Math.min(runeIncAps, lockedIncApsRaw),
      };

  // 4. 攻速與品質倍率基礎
  const totalApsScale = 1 + (explicitIncAps + runeIncAps) / 100;
  const cleanApsScale = 1 + explicitIncAps / 100;
  const cleanApsRatio = totalApsScale > 0 ? cleanApsScale / totalApsScale : 1;
  const cleanAps = roundToTwo(currentAps * cleanApsRatio);

  const baseQualScale = 1 + baselineQuality / 100;
  const targetQualScale = 1 + targetQuality / 100;

  // 5. 物理、元素、混沌淨底子（扣除全部現存符文）
  const totalPhysScale = 1 + (explicitIncPhys + runeIncPhys) / 100;
  const cleanPhysScale = 1 + explicitIncPhys / 100;

  // 推算未含符文物理點傷的「純底子物理均傷（含裝備自身平傷、未乘物傷%與品質）」
  const currentBasePhysAvg =
    currentPdps > 0 && totalPhysScale > 0 && baseQualScale > 0 && currentAps > 0
      ? currentPdps / (totalPhysScale * baseQualScale * currentAps)
      : 0;
  const cleanBasePhysAvg = Math.max(0, currentBasePhysAvg - runeFlatPhysAvg);

  const cleanPdps =
    currentPdps > 0 && totalPhysScale > 0
      ? runeFlatPhysAvg > 0
        ? roundToTwo(
            cleanBasePhysAvg * cleanPhysScale * baseQualScale * (currentAps * cleanApsRatio),
          )
        : roundToTwo(((currentPdps * cleanPhysScale) / totalPhysScale) * cleanApsRatio)
      : 0;

  const baseEdpsWithoutRuneFlat = Math.max(0, currentEdps - runeFlatElemDps);
  const cleanEdps = Math.max(0, roundToTwo(baseEdpsWithoutRuneFlat * cleanApsRatio));

  const currentOtherDps = Math.max(0, roundToTwo(currentDps - currentPdps - currentEdps));
  const baseOtherWithoutRuneChaos = Math.max(0, currentOtherDps - runeFlatChaosDps);
  const cleanOtherDps = Math.max(0, roundToTwo(baseOtherWithoutRuneChaos * cleanApsRatio));
  const cleanDps = roundToTwo(cleanPdps + cleanEdps + cleanOtherDps);

  const currentDph = currentAps > 0 ? roundToTwo(currentDps / currentAps) : 0;
  const currentPdph = currentAps > 0 ? roundToTwo(currentPdps / currentAps) : 0;
  const currentEdph = currentAps > 0 ? roundToTwo(currentEdps / currentAps) : 0;
  const cleanDph = cleanAps > 0 ? roundToTwo(cleanDps / cleanAps) : 0;
  const cleanPdph = cleanAps > 0 ? roundToTwo(cleanPdps / cleanAps) : 0;
  const cleanEdph = cleanAps > 0 ? roundToTwo(cleanEdps / cleanAps) : 0;

  // 0% 品質、無符文的純原始數值（品質僅乘物理，不影響元素／混沌）
  const rawPdps =
    currentPdps > 0 && totalPhysScale > 0 && baseQualScale > 0
      ? runeFlatPhysAvg > 0
        ? roundToTwo(cleanBasePhysAvg * cleanPhysScale * (currentAps * cleanApsRatio))
        : roundToTwo(
            ((currentPdps * cleanPhysScale) / totalPhysScale / baseQualScale) * cleanApsRatio,
          )
      : 0;
  const rawDps = roundToTwo(rawPdps + cleanEdps + cleanOtherDps);
  const rawBase = {
    pdps: rawPdps,
    edps: cleanEdps,
    dps: rawDps,
    aps: cleanAps,
    dph: cleanAps > 0 ? roundToTwo(rawDps / cleanAps) : 0,
    pdph: cleanAps > 0 ? roundToTwo(rawPdps / cleanAps) : 0,
    edph: cleanEdph,
  };

  // 6. 評估任意候選配符組合的函式（支援正交 1 孔攻速核心與 1 孔混沌核心混插）
  const quipolatl = findAugmentById(catalog, AUGMENT_IDS.quipolatl);
  const quipolatlVal = getAugmentScalarValue(catalog, AUGMENT_IDS.quipolatl, 'aps_percent', 0);
  const chaosCore = findAugmentById(catalog, AUGMENT_IDS.citaqualotlChaos);
  const chaosCoreVal = getAugmentScalarValue(
    catalog,
    AUGMENT_IDS.citaqualotlChaos,
    'flat_chaos',
    0,
  );

  const evaluatePlan = (
    apsCoreCount: number,
    chaosCoreCount: number,
    primaryCandidate: WeaponRuneCandidate | null,
    primaryCount: number,
    base = lockedRunes,
  ): WeaponPlanEval => {
    const soulCoreMult = getAugmentMultiplier(augmentEffects, 'soul_core');
    const addedIncAps =
      apsCoreCount > 0 ? Math.round(apsCoreCount * quipolatlVal * soulCoreMult) : 0;

    const potApsScale = 1 + (explicitIncAps + base.incAps + addedIncAps) / 100;
    const potApsRatio = totalApsScale > 0 ? potApsScale / totalApsScale : 1;
    const potApsExact = currentAps * potApsRatio;
    const potAps = roundToTwo(potApsExact);

    let addedIncPhys = 0;
    let addedFlatElem = 0;
    let addedFlatChaos = chaosCoreCount > 0 ? chaosCoreCount * chaosCoreVal * soulCoreMult : 0;

    if (primaryCandidate && primaryCount > 0) {
      const mult = getAugmentMultiplier(augmentEffects, primaryCandidate.augmentType);
      if (primaryCandidate.kind === 'phys_percent') {
        addedIncPhys = Math.round(primaryCount * primaryCandidate.value * mult);
      } else if (primaryCandidate.kind === 'flat_elem') {
        addedFlatElem = primaryCount * primaryCandidate.value * mult;
      } else if (primaryCandidate.kind === 'flat_chaos') {
        addedFlatChaos += primaryCount * primaryCandidate.value * mult;
      }
    }

    const potPhysScale = 1 + (explicitIncPhys + base.incPhys + addedIncPhys) / 100;
    const qualRatio = baseQualScale > 0 ? targetQualScale / baseQualScale : 1;

    let potPdps = 0;
    let unqualPdps = 0;
    if (runeFlatPhysAvg > 0 || base.flatPhys > 0) {
      const unqualBase = (cleanBasePhysAvg + base.flatPhys) * potPhysScale * potApsExact;
      unqualPdps = roundToTwo(unqualBase);
      potPdps = roundToTwo(unqualBase * targetQualScale);
    } else if (currentPdps > 0 && totalPhysScale > 0) {
      const unqualBase =
        baseQualScale > 0
          ? ((currentPdps * potPhysScale) / totalPhysScale / baseQualScale) * potApsRatio
          : 0;
      unqualPdps = roundToTwo(unqualBase);
      potPdps = roundToTwo(
        ((currentPdps * potPhysScale) / totalPhysScale) * qualRatio * potApsRatio,
      );
    }

    const potEdps = Math.max(
      0,
      roundToTwo(
        baseEdpsWithoutRuneFlat * potApsRatio + (base.flatElem + addedFlatElem) * potApsExact,
      ),
    );

    const potChaosAndOtherDps = Math.max(
      0,
      roundToTwo(
        baseOtherWithoutRuneChaos * potApsRatio + (base.flatChaos + addedFlatChaos) * potApsExact,
      ),
    );

    const potDps = roundToTwo(potPdps + potEdps + potChaosAndOtherDps);
    const potDph = potApsExact > 0 ? roundToTwo(potDps / potApsExact) : 0;
    const potPdph = potApsExact > 0 ? roundToTwo(potPdps / potApsExact) : 0;
    const potEdph = potApsExact > 0 ? roundToTwo(potEdps / potApsExact) : 0;
    const unqualDps = roundToTwo(unqualPdps + potEdps + potChaosAndOtherDps);
    const unqualDph = potApsExact > 0 ? roundToTwo(unqualDps / potApsExact) : 0;
    const unqualPdph = potApsExact > 0 ? roundToTwo(unqualPdps / potApsExact) : 0;

    const plan: AugmentPlanItem[] = [];
    if (apsCoreCount > 0) {
      plan.push({
        augmentId: AUGMENT_IDS.quipolatl,
        name: quipolatl?.name ?? 'Soul Core of Quipolatl',
        augmentType: 'soul_core',
        count: apsCoreCount,
      });
    }
    if (chaosCoreCount > 0) {
      plan.push({
        augmentId: AUGMENT_IDS.citaqualotlChaos,
        name: chaosCore?.name ?? "Citaqualotl's Soul Core of Foulness",
        augmentType: 'soul_core',
        count: chaosCoreCount,
      });
    }
    if (primaryCandidate && primaryCount > 0) {
      plan.push({
        augmentId: primaryCandidate.augmentId,
        name: primaryCandidate.name,
        augmentType: primaryCandidate.augmentType,
        count: primaryCount,
      });
    }

    return {
      pdps: potPdps,
      edps: potEdps,
      chaosDps: potChaosAndOtherDps,
      dps: potDps,
      aps: potAps,
      dph: potDph,
      pdph: potPdph,
      edph: potEdph,
      afterRune: {
        pdps: unqualPdps,
        edps: potEdps,
        dps: unqualDps,
        aps: potAps,
        dph: unqualDph,
        pdph: unqualPdph,
        edph: potEdph,
      },
      plan,
    };
  };

  // 7. 依使用者模式決定候選並取最佳解
  const targetSockets = socketAnalysis.overridableSockets;
  const weaponRune = config.weaponRune;
  const budgetTier: RuneBudgetTier = weaponRune.tier ?? 'perfect';
  let best: WeaponPlanEval;

  // 模式不適用或無可替換插槽時保留現有符文，不把既有符文當成被拔除
  const keepCurrent = (): WeaponPlanEval => evaluatePlan(0, 0, null, 0, existingRunes);

  if (weaponRune.type === 'none') {
    best = evaluatePlan(0, 0, null, 0);
  } else if (targetSockets === 0) {
    best = keepCurrent();
  } else {
    const quipolatlAllowed = isAugmentAllowedOnItem(quipolatl, socketAnalysis);
    const chaosCoreAllowed = isAugmentAllowedOnItem(chaosCore, socketAnalysis);
    const allowAps = Boolean(weaponRune.allowApsCore) && quipolatlAllowed;
    const allowChaos =
      Boolean(weaponRune.allowChaosCore) && chaosCoreAllowed && weaponRune.type !== 'flat_chaos';

    const apsOptions = allowAps ? [0, 1] : [0];
    const chaosOptions = allowChaos ? [0, 1] : [0];

    const rawCandidates =
      weaponRune.type === 'auto_dps'
        ? getAutoCandidates(budgetTier, catalog)
        : ([buildManualCandidate(weaponRune, catalog)].filter(Boolean) as WeaponRuneCandidate[]);
    const candidates = rawCandidates.filter((cand) =>
      isAugmentAllowedOnItem(findAugmentById(catalog, cand.augmentId), socketAnalysis),
    );
    const isBetter = (a: WeaponPlanEval, b: WeaponPlanEval): boolean => a.dps > b.dps;

    // 沒有可放的符文時，只放核心的配法要比「保留現有符文」更好才採用
    let chosen: WeaponPlanEval | null = candidates.length === 0 ? keepCurrent() : null;
    for (const apsCount of apsOptions) {
      for (const chaosCount of chaosOptions) {
        const remaining = targetSockets - apsCount - chaosCount;
        if (remaining < 0) continue;
        if (remaining === 0 || candidates.length === 0) {
          // 沒有可放的符文也沒有核心時不算一種配法（交給 keepCurrent 保留現有符文）
          if (apsCount + chaosCount === 0 && remaining > 0) continue;
          const ev = evaluatePlan(apsCount, chaosCount, null, 0);
          if (!chosen || isBetter(ev, chosen)) chosen = ev;
          continue;
        }
        for (const cand of candidates) {
          const count = cand.limit ? Math.min(remaining, cand.limit) : remaining;
          const ev = evaluatePlan(apsCount, chaosCount, cand, count);
          if (!chosen || isBetter(ev, chosen)) chosen = ev;
        }
      }
    }
    best = chosen ?? keepCurrent();
  }

  const diffDps = roundToTwo(best.dps - currentDps);
  const completionCost = computeCompletionCost({
    raw,
    itemKind: 'weapon',
    socketAnalysis,
    currentQuality,
    targetQuality,
    plan: best.plan,
    rates: options?.rates,
    currencyExchangeIds: options?.currencyExchangeIds,
    socketables: catalog,
    listingPrice: options?.listingPrice,
  });

  return {
    type: 'weapon',
    socketsCount: socketAnalysis.currentSockets,
    filledSocketsCount: socketAnalysis.filledSockets,
    emptySocketsCount: socketAnalysis.emptySockets,
    socketAnalysis,
    currentQuality,
    baselineQuality,
    targetQuality,
    plan: best.plan,
    ...(completionCost ? { completionCost } : {}),
    rawBase,
    afterRune: best.afterRune,
    current: {
      pdps: currentPdps,
      edps: currentEdps,
      dps: currentDps,
      aps: currentAps,
      dph: currentDph,
      pdph: currentPdph,
      edph: currentEdph,
    },
    clean: {
      pdps: cleanPdps,
      edps: cleanEdps,
      dps: cleanDps,
      aps: cleanAps,
      dph: cleanDph,
      pdph: cleanPdph,
      edph: cleanEdph,
    },
    potential: {
      pdps: best.pdps,
      edps: best.edps,
      dps: best.dps,
      aps: best.aps,
      dph: best.dph,
      pdph: best.pdph,
      edph: best.edph,
      diffDps,
    },
    runeModifiers: {
      incPhysPercent: runeIncPhys,
      flatPhysAvg: runeFlatPhysAvg,
      flatElemDps: runeFlatElemDps,
      flatChaosDps: runeFlatChaosDps,
      incApsPercent: runeIncAps,
    },
  };
}
