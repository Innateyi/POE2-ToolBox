/**
 * PoE 2 局部增幅規格表載入器與查詢器（`json/poe2/socketables.json`，ADR-0013 / ADR-0022 / ADR-0027）。
 *
 * 執行期透過 `loadExtensionJson` 讀取（自動吃 Data Update 覆蓋）；
 * 在尚未完成非同步載入或獨立單元測試中，內建 PoE 2 1.0 核心增幅規格作為同步 fallback。
 */
import { loadExtensionJson } from '@/utils/extension-json-cache';
import { translateItemName } from '@/utils/trade-stat-dictionary';
import type {
  PoE2AugmentType,
  PoE2SocketableEffect,
  PoE2SocketableEffectKind,
  PoE2SocketableEntry,
  PoE2SocketablesArtifact,
  RuneBudgetTier,
  SocketAnalysis,
} from './types';

export const POE2_SOCKETABLES_ASSET_PATH = 'json/poe2/socketables.json';

export const AUGMENT_IDS = Object.freeze({
  perfectIron: 'Metadata/Items/SoulCores/RuneEnhancePerfect',
  greaterIron: 'Metadata/Items/SoulCores/RuneEnhanceGreater',
  iron: 'Metadata/Items/SoulCores/RuneEnhance',
  perfectDesert: 'Metadata/Items/SoulCores/RuneFirePerfect',
  greaterDesert: 'Metadata/Items/SoulCores/RuneFireGreater',
  desert: 'Metadata/Items/SoulCores/RuneFire',
  perfectGlacial: 'Metadata/Items/SoulCores/RuneColdPerfect',
  greaterGlacial: 'Metadata/Items/SoulCores/RuneColdGreater',
  glacial: 'Metadata/Items/SoulCores/RuneCold',
  perfectStorm: 'Metadata/Items/SoulCores/RuneLightningPerfect',
  greaterStorm: 'Metadata/Items/SoulCores/RuneLightningGreater',
  storm: 'Metadata/Items/SoulCores/RuneLightning',
  quipolatl: 'Metadata/Items/SoulCores/SoulCoreSpeed',
  citaqualotlChaos: 'Metadata/Items/SoulCores/SoulCoreSpecial14',
  foundations: 'Metadata/Items/SoulCores/RuneOfTheAncients20',
  perfectWard: 'Metadata/Items/SoulCores/RuneWard1Perfect',
  greaterWard: 'Metadata/Items/SoulCores/RuneWard1Greater',
  ward: 'Metadata/Items/SoulCores/RuneWard1Normal',
  wardingReinforcement: 'Metadata/Items/SoulCores/RuneWardSpecial1',
  oxIdol: 'Metadata/Items/SoulCores/TalismanOx',
  rabbitIdol: 'Metadata/Items/SoulCores/TalismanRabbit',
});

export const TIER_AUGMENT_IDS: Readonly<
  Record<
    RuneBudgetTier,
    {
      readonly iron: string;
      readonly desert: string;
      readonly glacial: string;
      readonly storm: string;
      readonly ward: string;
    }
  >
> = Object.freeze({
  perfect: {
    iron: AUGMENT_IDS.perfectIron,
    desert: AUGMENT_IDS.perfectDesert,
    glacial: AUGMENT_IDS.perfectGlacial,
    storm: AUGMENT_IDS.perfectStorm,
    ward: AUGMENT_IDS.perfectWard,
  },
  greater: {
    iron: AUGMENT_IDS.greaterIron,
    desert: AUGMENT_IDS.greaterDesert,
    glacial: AUGMENT_IDS.greaterGlacial,
    storm: AUGMENT_IDS.greaterStorm,
    ward: AUGMENT_IDS.greaterWard,
  },
  normal: {
    iron: AUGMENT_IDS.iron,
    desert: AUGMENT_IDS.desert,
    glacial: AUGMENT_IDS.glacial,
    storm: AUGMENT_IDS.storm,
    ward: AUGMENT_IDS.ward,
  },
});

function resolveAugmentEffect(
  catalog: PoE2SocketablesArtifact,
  augmentId: string,
  kind: PoE2SocketableEffectKind,
): PoE2SocketableEffect | undefined {
  // 載入的規格表缺少該增幅或該效果種類時，退回內建規格，避免靜默退化成空白或 +0
  return (
    getAugmentEffect(findAugmentById(catalog, augmentId), kind) ??
    getAugmentEffect(findAugmentById(FALLBACK_POE2_SOCKETABLES, augmentId), kind)
  );
}

export function formatAugmentEffectText(
  catalog: PoE2SocketablesArtifact,
  augmentId: string,
  kind: PoE2SocketableEffectKind,
): string {
  const effect = resolveAugmentEffect(catalog, augmentId, kind);
  if (!effect) return '';
  if (effect.range) return `${effect.range[0]}–${effect.range[1]}`;
  return String(effect.value ?? '');
}

export function getAugmentScalarValue(
  catalog: PoE2SocketablesArtifact,
  augmentId: string,
  kind: PoE2SocketableEffectKind,
  fallback: number,
): number {
  const effect = resolveAugmentEffect(catalog, augmentId, kind);
  return effect ? getEffectScalarValue(effect) : fallback;
}

/** 內建 PoE 2 1.0 核心局部增幅規格（與 `public/json/poe2/socketables.json` 對齊） */
export const FALLBACK_POE2_SOCKETABLES: PoE2SocketablesArtifact =
  Object.freeze<PoE2SocketablesArtifact>({
    schemaVersion: 1,
    patch: '1.0.0.3.3',
    entries: [
      {
        id: AUGMENT_IDS.perfectIron,
        name: 'Perfect Iron Rune',
        augmentType: 'rune',
        tier: 'perfect',
        requiredLevel: 50,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'phys_percent', value: 20 }] },
          { category: 'Armour', effects: [{ kind: 'def_percent', value: 20 }] },
        ],
      },
      {
        id: AUGMENT_IDS.greaterIron,
        name: 'Greater Iron Rune',
        augmentType: 'rune',
        tier: 'greater',
        requiredLevel: 30,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'phys_percent', value: 18 }] },
          { category: 'Armour', effects: [{ kind: 'def_percent', value: 18 }] },
        ],
      },
      {
        id: AUGMENT_IDS.iron,
        name: 'Iron Rune',
        augmentType: 'rune',
        tier: 'normal',
        requiredLevel: 15,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'phys_percent', value: 16 }] },
          { category: 'Armour', effects: [{ kind: 'def_percent', value: 16 }] },
        ],
      },
      {
        id: AUGMENT_IDS.perfectDesert,
        name: 'Perfect Desert Rune',
        augmentType: 'rune',
        tier: 'perfect',
        requiredLevel: 50,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_fire', range: [17, 20] }] },
        ],
      },
      {
        id: AUGMENT_IDS.greaterDesert,
        name: 'Greater Desert Rune',
        augmentType: 'rune',
        tier: 'greater',
        requiredLevel: 30,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_fire', range: [13, 16] }] },
        ],
      },
      {
        id: AUGMENT_IDS.desert,
        name: 'Desert Rune',
        augmentType: 'rune',
        tier: 'normal',
        requiredLevel: 15,
        targets: [{ category: 'Martial Weapon', effects: [{ kind: 'flat_fire', range: [7, 11] }] }],
      },
      {
        id: AUGMENT_IDS.perfectGlacial,
        name: 'Perfect Glacial Rune',
        augmentType: 'rune',
        tier: 'perfect',
        requiredLevel: 50,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_cold', range: [16, 20] }] },
        ],
      },
      {
        id: AUGMENT_IDS.greaterGlacial,
        name: 'Greater Glacial Rune',
        augmentType: 'rune',
        tier: 'greater',
        requiredLevel: 30,
        targets: [{ category: 'Martial Weapon', effects: [{ kind: 'flat_cold', range: [9, 15] }] }],
      },
      {
        id: AUGMENT_IDS.glacial,
        name: 'Glacial Rune',
        augmentType: 'rune',
        tier: 'normal',
        requiredLevel: 15,
        targets: [{ category: 'Martial Weapon', effects: [{ kind: 'flat_cold', range: [6, 10] }] }],
      },
      {
        id: AUGMENT_IDS.perfectStorm,
        name: 'Perfect Storm Rune',
        augmentType: 'rune',
        tier: 'perfect',
        requiredLevel: 50,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_lightning', range: [1, 40] }] },
        ],
      },
      {
        id: AUGMENT_IDS.greaterStorm,
        name: 'Greater Storm Rune',
        augmentType: 'rune',
        tier: 'greater',
        requiredLevel: 30,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_lightning', range: [1, 30] }] },
        ],
      },
      {
        id: AUGMENT_IDS.storm,
        name: 'Storm Rune',
        augmentType: 'rune',
        tier: 'normal',
        requiredLevel: 15,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_lightning', range: [1, 20] }] },
        ],
      },
      {
        id: AUGMENT_IDS.quipolatl,
        name: 'Soul Core of Quipolatl',
        augmentType: 'soul_core',
        tier: 'special',
        requiredLevel: 0,
        limit: 1,
        targets: [{ category: 'Martial Weapon', effects: [{ kind: 'aps_percent', value: 5 }] }],
      },
      {
        id: AUGMENT_IDS.citaqualotlChaos,
        name: "Citaqualotl's Soul Core of Foulness",
        augmentType: 'soul_core',
        tier: 'special',
        requiredLevel: 50,
        limit: 1,
        targets: [
          { category: 'Martial Weapon', effects: [{ kind: 'flat_chaos', range: [19, 29] }] },
        ],
      },
      {
        id: AUGMENT_IDS.foundations,
        name: 'Rune of Foundations',
        augmentType: 'rune',
        tier: 'special',
        requiredLevel: 15,
        limit: 1,
        targets: [
          {
            category: 'Body Armour',
            effects: [
              { kind: 'flat_armour', value: 30 },
              { kind: 'flat_evasion', value: 30 },
              { kind: 'flat_es', value: 10 },
            ],
          },
        ],
      },
      {
        id: AUGMENT_IDS.perfectWard,
        name: 'Perfect Ward Rune',
        augmentType: 'rune',
        tier: 'perfect',
        requiredLevel: 50,
        targets: [{ category: 'Armour', effects: [{ kind: 'flat_ward', value: 30 }] }],
      },
      {
        id: AUGMENT_IDS.greaterWard,
        name: 'Greater Ward Rune',
        augmentType: 'rune',
        tier: 'greater',
        requiredLevel: 30,
        targets: [{ category: 'Armour', effects: [{ kind: 'flat_ward', value: 25 }] }],
      },
      {
        id: AUGMENT_IDS.ward,
        name: 'Ward Rune',
        augmentType: 'rune',
        tier: 'normal',
        requiredLevel: 15,
        targets: [{ category: 'Armour', effects: [{ kind: 'flat_ward', value: 20 }] }],
      },
      {
        id: AUGMENT_IDS.wardingReinforcement,
        name: 'Warding Rune of Reinforcement',
        augmentType: 'rune',
        tier: 'special',
        requiredLevel: 15,
        targets: [{ category: 'Armour', effects: [{ kind: 'ward_percent', value: 20 }] }],
      },
      {
        id: AUGMENT_IDS.oxIdol,
        name: 'Ox Idol',
        augmentType: 'idol',
        tier: 'special',
        requiredLevel: 0,
        targets: [{ category: 'Shield', effects: [{ kind: 'block_percent', value: 15 }] }],
      },
      {
        id: AUGMENT_IDS.rabbitIdol,
        name: 'Rabbit Idol',
        augmentType: 'idol',
        tier: 'special',
        requiredLevel: 0,
        limit: 1,
        targets: [{ category: 'Sceptre', effects: [{ kind: 'spirit_percent', value: 15 }] }],
      },
    ],
    socketBoundNames: [
      "Atziri's Soul Core of Alacrity",
      "Atziri's Soul Core of Devotion",
      "Atziri's Soul Core of Inoculation",
      "Atziri's Soul Core of Vitality",
      "Astrid's Creativity",
      "Cadigan's Epiphany",
      'Legacy of Aegis Aurora',
      'Legacy of Quill Rain',
      "Legacy of Runeseeker's Call",
      "Legacy of Serle's Grit",
      'Legacy of The Blood Thorn',
      "Serle's Triumph",
    ],
  });

/** 內建核心增幅與通貨交易所 ID 對照 fallback（實際載入 `poe2/currency-exchange-ids.json` 後以完整表為主） */
export const FALLBACK_POE2_EXCHANGE_IDS: Readonly<Record<string, string>> = Object.freeze({
  'Metadata/Items/Currency/CurrencyAddEquipmentSocket': 'artificers',
  'Metadata/Items/Currency/CurrencyWeaponQuality': 'whetstone',
  'Metadata/Items/Currency/CurrencyArmourQuality': 'scrap',
  'Metadata/Items/Currency/CurrencyMagicQuality': 'etcher',
  [AUGMENT_IDS.perfectIron]: 'perfect-iron-rune',
  [AUGMENT_IDS.greaterIron]: 'greater-iron-rune',
  [AUGMENT_IDS.iron]: 'iron-rune',
  [AUGMENT_IDS.perfectDesert]: 'perfect-desert-rune',
  [AUGMENT_IDS.greaterDesert]: 'greater-desert-rune',
  [AUGMENT_IDS.desert]: 'desert-rune',
  [AUGMENT_IDS.perfectGlacial]: 'perfect-glacial-rune',
  [AUGMENT_IDS.greaterGlacial]: 'greater-glacial-rune',
  [AUGMENT_IDS.glacial]: 'glacial-rune',
  [AUGMENT_IDS.perfectStorm]: 'perfect-storm-rune',
  [AUGMENT_IDS.greaterStorm]: 'greater-storm-rune',
  [AUGMENT_IDS.storm]: 'storm-rune',
  [AUGMENT_IDS.quipolatl]: 'soul-core-of-quipolatl',
  [AUGMENT_IDS.citaqualotlChaos]: 'citaqualotls-soul-core-of-foulness',
  [AUGMENT_IDS.foundations]: 'rune-of-foundations',
  [AUGMENT_IDS.perfectWard]: 'perfect-ward-rune',
  [AUGMENT_IDS.greaterWard]: 'greater-ward-rune',
  [AUGMENT_IDS.ward]: 'ward-rune',
  [AUGMENT_IDS.wardingReinforcement]: 'warding-rune-of-reinforcement',
  [AUGMENT_IDS.oxIdol]: 'ox-idol',
  [AUGMENT_IDS.rabbitIdol]: 'rabbit-idol',
});

export function parsePoE2Socketables(raw: unknown): PoE2SocketablesArtifact | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<PoE2SocketablesArtifact>;
  if (
    candidate.schemaVersion !== 1 ||
    typeof candidate.patch !== 'string' ||
    !Array.isArray(candidate.entries) ||
    candidate.entries.length === 0 ||
    !Array.isArray(candidate.socketBoundNames)
  ) {
    return null;
  }
  const entries: PoE2SocketableEntry[] = [];
  for (const item of candidate.entries) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !item.id ||
      typeof item.name !== 'string' ||
      !item.name ||
      !Array.isArray(item.targets) ||
      item.targets.length === 0
    ) {
      continue;
    }
    entries.push(item as PoE2SocketableEntry);
  }
  if (entries.length === 0) return null;
  return {
    schemaVersion: 1,
    patch: candidate.patch,
    entries,
    socketBoundNames: candidate.socketBoundNames.filter(
      (name): name is string => typeof name === 'string' && name.length > 0,
    ),
  };
}

/**
 * 取得試算使用的局部增幅規格表：呼叫端顯式傳入者優先，否則一律使用內建 bundled fallback。
 * 本模組不持有任何隱性全域快取；執行期載入結果由頁面 Rune Override 執行期保存並顯式傳入。
 */
export function getActivePoE2Socketables(
  override?: PoE2SocketablesArtifact,
): PoE2SocketablesArtifact {
  return override ?? FALLBACK_POE2_SOCKETABLES;
}

/** 讀取（可被 Data Update 覆蓋的）局部增幅規格表；解析失敗時回傳內建 fallback。不做模組層快取。 */
export async function loadPoE2Socketables(
  loader: (path: string) => Promise<unknown> = loadExtensionJson,
): Promise<PoE2SocketablesArtifact> {
  try {
    return (
      parsePoE2Socketables(await loader(POE2_SOCKETABLES_ASSET_PATH)) ?? FALLBACK_POE2_SOCKETABLES
    );
  } catch {
    return FALLBACK_POE2_SOCKETABLES;
  }
}

export function findAugmentByName(
  catalog: PoE2SocketablesArtifact,
  name: string | undefined,
): PoE2SocketableEntry | undefined {
  if (!name) return undefined;
  const lower = name.trim().toLowerCase();
  if (!lower) return undefined;
  const direct = catalog.entries.find((e) => e.name.toLowerCase() === lower);
  if (direct) return direct;
  // 台服／簡中服 `socketedItems` 的 `baseType` 為在地化名稱：比對當前 Display Locale 的 items.json 譯名
  return catalog.entries.find(
    (e) => translateItemName(e.name, 'poe2').trim().toLowerCase() === lower,
  );
}

export function findAugmentById(
  catalog: PoE2SocketablesArtifact,
  id: string | undefined,
): PoE2SocketableEntry | undefined {
  if (!id) return undefined;
  return catalog.entries.find((e) => e.id === id);
}

/** 檢查該增幅是否允許鑲嵌於已汙染或已聖化裝備上（對應 `socketables.json` 的 `canSocketInCorruptedSanctified`） */
export function isAugmentAllowedOnItem(
  entry: PoE2SocketableEntry | undefined,
  socketAnalysis: Pick<SocketAnalysis, 'isCorrupted' | 'isSanctified'>,
): boolean {
  if (!entry) return true;
  if (
    (socketAnalysis.isCorrupted || socketAnalysis.isSanctified) &&
    entry.canSocketInCorruptedSanctified === false
  ) {
    return false;
  }
  return true;
}

export function getEffectScalarValue(effect: PoE2SocketableEffect): number {
  if (effect.range) return (effect.range[0] + effect.range[1]) / 2;
  return effect.value ?? 0;
}

export function getAugmentEffect(
  entry: PoE2SocketableEntry | undefined,
  kind: PoE2SocketableEffectKind,
): PoE2SocketableEffect | undefined {
  if (!entry) return undefined;
  for (const target of entry.targets) {
    const found = target.effects.find((ef) => ef.kind === kind);
    if (found) return found;
  }
  return undefined;
}

export function isKnownSocketBoundName(
  catalog: PoE2SocketablesArtifact,
  name: string | undefined,
): boolean {
  if (!name) return false;
  const lower = name.trim().toLowerCase();
  if (!lower) return false;
  return catalog.socketBoundNames.some((n) => n.toLowerCase() === lower);
}

export function inferAugmentTypeFromItem(
  item: { baseType?: string; typeLine?: string; name?: string },
  catalog: PoE2SocketablesArtifact,
): PoE2AugmentType {
  const candidateName = item.baseType || item.typeLine || item.name || '';
  const entry = findAugmentByName(catalog, candidateName);
  if (entry) return entry.augmentType;
  const lower = candidateName.toLowerCase();
  if (lower.includes('soul core') || lower.includes('靈魂核心') || lower.includes('灵魂核心')) {
    return 'soul_core';
  }
  if (lower.includes('idol') || lower.includes('魔偶') || lower.includes('神像')) {
    return 'idol';
  }
  if (lower.includes('gaze') || lower.includes('abyssal')) return 'abyssal_eye';
  return 'rune';
}
