/**
 * Source Item 的詞綴 → 草稿 stat：型態正規化、pseudo 合併、預設角色與門檻。
 */
import type { PoeVersion } from '../trade-context';
import { pseudoContributions } from '../pob-shopping-list';
import { splitStatId, withStatDomain } from '../stat-domain-order';
import { catalystAffects, type CatalystQuality, type StatTagsLookup } from './catalyst';
import { hasStructuredMods, readSourceLines, type SourceLine } from './source-lines';
import { statThresholdFor } from './threshold';
import type { DraftStat, StatDomainChoice } from './types';
import { statHashOf } from './guards';

/** 預設當參考的最差階級（含） */
export const REFERENCE_TIER_LIMIT: Readonly<Record<PoeVersion, number>> = { poe1: 3, poe2: 3 };

/** 以 `explicit.` 搜尋即可涵蓋的型態（ADR-0020 實測：破裂、工藝與 PoE 2 褻瀆） */
const NARROWABLE = new Set<StatDomainChoice>(['fractured', 'crafted', 'desecrated']);
const EXPLICIT_LIKE = new Set(['explicit', ...NARROWABLE]);
const PSEUDO_SOURCES = new Set([...EXPLICIT_LIKE, 'implicit']);

type PseudoContribution = { id: string; weight: number };

const ALL_ATTRIBUTES_PSEUDO = 'pseudo.pseudo_total_all_attributes';
/** `+# to all Attributes` 合成一條，不像 PoB 購物清單那樣拆成力量、敏捷、智慧三條 */
const ALL_ATTRIBUTES_TEMPLATE = /^[+-]?# to all Attributes$/i;

/** 兩個版本官方都有、以 stat hash 對應的 pseudo 總和（只收全域詞綴，`(Local)` 的 hash 不同） */
const SHARED_PSEUDO_BY_HASH: Readonly<Record<string, string>> = {
  stat_1050105434: 'pseudo.pseudo_total_mana',
  stat_3489782002: 'pseudo.pseudo_total_energy_shield',
  stat_2482852589: 'pseudo.pseudo_increased_energy_shield',
  stat_2250533757: 'pseudo.pseudo_increased_movement_speed',
  stat_1379411836: ALL_ATTRIBUTES_PSEUDO,
};

/** 只有 PoE 1 官方提供的攻擊、施法與稀有度 pseudo 總和 */
const POE1_PSEUDO_BY_HASH: Readonly<Record<string, string>> = {
  stat_681332047: 'pseudo.pseudo_total_attack_speed',
  stat_2891184298: 'pseudo.pseudo_total_cast_speed',
  stat_587431675: 'pseudo.pseudo_global_critical_strike_chance',
  stat_737908626: 'pseudo.pseudo_critical_strike_chance_for_spells',
  stat_3556824919: 'pseudo.pseudo_global_critical_strike_multiplier',
  stat_2974417149: 'pseudo.pseudo_increased_spell_damage',
  stat_387439868: 'pseudo.pseudo_increased_elemental_damage_with_attack_skills',
  stat_3917489142: 'pseudo.pseudo_increased_rarity',
};

const PSEUDO_BY_HASH: Readonly<Record<PoeVersion, Readonly<Record<string, string>>>> = {
  poe1: { ...SHARED_PSEUDO_BY_HASH, ...POE1_PSEUDO_BY_HASH },
  poe2: SHARED_PSEUDO_BY_HASH,
};

interface Contribution {
  key: string;
  line: SourceLine;
  value: number;
  /** 催化劑還原到 0% 品質後的數值 */
  baseline: number;
  pseudo: boolean;
  qualifies: boolean;
}

/**
 * 預設帶入的詞綴：工藝詞綴，以及前 N 階的隨機詞綴。結構化詞綴整件都沒有階級資料時
 * （PoB 購物清單的裝備）無從判斷高低階，隨機詞綴一律帶入，交給使用者取捨。
 */
function qualifiesAsReference(line: SourceLine, version: PoeVersion, tiered: boolean): boolean {
  if (!EXPLICIT_LIKE.has(line.category)) return false;
  if (line.category === 'crafted' || !tiered) return true;
  return line.tier !== undefined && line.tier <= REFERENCE_TIER_LIMIT[version];
}

function searchIdOf(category: string, statId: string): string {
  return EXPLICIT_LIKE.has(category) ? withStatDomain(statId, 'explicit') : statId;
}

/** 英文市集寫法換成一般詞綴文字後，交給 PoB 清單同一套 pseudo 對照 */
function pseudoOf(
  category: string,
  statId: string,
  englishStatText: (statId: string) => string | undefined,
  version: PoeVersion,
): PseudoContribution[] | undefined {
  if (!PSEUDO_SOURCES.has(category)) return undefined;
  const byHash = PSEUDO_BY_HASH[version][statHashOf(statId)];
  if (byHash) return [{ id: byHash, weight: 1 }];
  const lookupId = category === 'implicit' ? statId : searchIdOf(category, statId);
  const template = englishStatText(lookupId);
  if (!template) return undefined;
  if (ALL_ATTRIBUTES_TEMPLATE.test(template)) return [{ id: ALL_ATTRIBUTES_PSEUDO, weight: 1 }];
  const contributions = pseudoContributions(template.replace(/[+-]?#/g, '1'));
  return contributions && contributions.length > 0 ? contributions : undefined;
}

function contributionsOf(
  line: SourceLine,
  version: PoeVersion,
  englishStatText: (statId: string) => string | undefined,
  catalyst: CatalystQuality | undefined,
  tiered: boolean,
  catalystTagsOf?: StatTagsLookup,
): Contribution[] {
  const qualifies = qualifiesAsReference(line, version, tiered);
  const scale =
    catalyst && catalystAffects(catalyst.family, line, englishStatText, catalystTagsOf)
      ? 1 / (1 + catalyst.quality / 100)
      : 1;
  const pseudo = pseudoOf(line.category, line.statId, englishStatText, version);
  if (pseudo) {
    return pseudo.map(({ id, weight }) => ({
      key: id,
      line,
      value: line.value * weight,
      baseline: line.value * weight * scale,
      pseudo: true,
      qualifies,
    }));
  }
  return [
    {
      key: searchIdOf(line.category, line.statId),
      line,
      value: line.value,
      baseline: line.value * scale,
      pseudo: false,
      qualifies,
    },
  ];
}

function domainsOf(parts: readonly Contribution[]): readonly StatDomainChoice[] | undefined {
  const narrow = [
    ...new Set(
      parts
        .map((part) => part.line.category as StatDomainChoice)
        .filter((category) => NARROWABLE.has(category)),
    ),
  ];
  return narrow.length > 0 ? ['any', ...narrow] : undefined;
}

const roundValue = (value: number): number => Math.round(value * 100) / 100;

function toDraftStat(key: string, parts: readonly Contribution[], tolerance: number): DraftStat {
  const value = roundValue(parts.reduce((sum, part) => sum + part.value, 0));
  const baseline = roundValue(parts.reduce((sum, part) => sum + part.baseline, 0));
  const tiers = parts.flatMap((part) => (part.line.tier !== undefined ? [part.line.tier] : []));
  const pseudo = parts[0].pseudo;
  const valueless = !pseudo && parts.every((part) => part.line.valueless === true);
  const domains = pseudo ? undefined : domainsOf(parts);
  const crafted = parts.some((part) => part.line.category === 'crafted');
  return {
    key,
    id: key,
    text: parts.map((part) => part.line.text).join(' / '),
    value,
    ...(valueless ? { valueless: true } : {}),
    ...(tiers.length > 0 ? { tier: Math.min(...tiers) } : {}),
    role: parts.some((part) => part.qualifies) ? 'reference' : 'ignored',
    domain: 'any',
    ...(domains ? { domains } : {}),
    ...(valueless ? {} : { threshold: statThresholdFor(baseline, tolerance) }),
    customized: false,
    pseudo,
    ...(crafted ? { crafted: true } : {}),
    ...(!valueless && baseline !== value ? { baselineValue: baseline } : {}),
  };
}

export function deriveDraftStats(
  item: Record<string, unknown>,
  options: {
    version: PoeVersion;
    tolerance: number;
    englishStatText: (statId: string) => string | undefined;
    /** PoE 1 飾品的催化劑品質：受影響詞綴的門檻還原到 0% 品質 */
    catalyst?: CatalystQuality;
    /** 可選的官方詞綴標籤查詢器（供催化劑判斷，省略時退回英文寫法） */
    catalystTagsOf?: StatTagsLookup;
  },
): DraftStat[] {
  const groups = new Map<string, Contribution[]>();
  const lines = readSourceLines(item);
  // 結構化詞綴卻完全沒有階級（PoB 購物清單轉出的物品）才全部帶入；舊版字串格式維持只帶工藝詞綴
  const tiered = !hasStructuredMods(item) || lines.some((line) => line.tier !== undefined);
  for (const line of lines) {
    for (const part of contributionsOf(
      line,
      options.version,
      options.englishStatText,
      options.catalyst,
      tiered,
      options.catalystTagsOf,
    )) {
      groups.set(part.key, [...(groups.get(part.key) ?? []), part]);
    }
  }
  return [...groups].map(([key, parts]) => toDraftStat(key, parts, options.tolerance));
}

/**
 * 結果列上一行詞綴（`data-field` 去掉 `stat.` 的代碼）對應到草稿的哪些 stat 鍵：
 * 可合併的詞綴（抗性、屬性、生命、魔力、護盾…，依版本而定）對到 pseudo 總和，
 * 其他對到 `explicit.`（破裂、工藝、褻瀆也一樣）或原本的代碼。
 */
export function draftKeysOfStatId(
  statId: string,
  englishStatText: (statId: string) => string | undefined,
  version: PoeVersion,
): string[] {
  return draftContributionsOfStatId(statId, englishStatText, version).map((entry) => entry.key);
}

/**
 * 一行詞綴（`explicit.stat_…`、`crafted.stat_…`…）的數值會加到草稿哪些 stat 鍵、以什麼倍率
 * （例如全抗對元素抗性總和是 3 倍）；Craft Plan 用它把工藝台詞綴投影到草稿上。
 */
export function draftContributionsOfStatId(
  statId: string,
  englishStatText: (statId: string) => string | undefined,
  version: PoeVersion,
): { key: string; weight: number }[] {
  const parts = splitStatId(statId);
  if (!parts) return [];
  const pseudo = pseudoOf(parts.domain, statId, englishStatText, version);
  return pseudo
    ? pseudo.map((entry) => ({ key: entry.id, weight: entry.weight }))
    : [{ key: searchIdOf(parts.domain, statId), weight: 1 }];
}
