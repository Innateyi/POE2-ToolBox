/**
 * PoE 2 1.0 物品屬性與詞綴局部數值抽取器（純函式）。
 *
 * 支援官方 stat hash 與英／繁中／簡中文字回退，自動略過 `Bonded:` / `命定:` 詞條，
 * 涵蓋物理／元素／混沌點傷、攻速、三防百分比與固定值、符文保護、格擋率、精魂、
 * 三種局部增幅放大係數、固定孔數／無孔與可達品質上限。
 */
import type {
  PoE2AugmentType,
  RawItemMod,
  RawItemProperty,
  RawModEntry,
  RawSocketedItem,
} from './types';

export interface DefenceBreakdown {
  armour: number;
  evasion: number;
  energyShield: number;
}

export interface AugmentEffectBreakdown {
  generic: number;
  runeOnly: number;
  soulCoreOnly: number;
}

export function getAugmentMultiplier(
  effects: AugmentEffectBreakdown,
  augmentType: PoE2AugmentType,
): number {
  let pct = effects.generic;
  if (augmentType === 'rune') pct += effects.runeOnly;
  else if (augmentType === 'soul_core') pct += effects.soulCoreOnly;
  return 1 + pct / 100;
}

export function extractRawModText(mod: RawModEntry | unknown): string {
  if (typeof mod === 'string') return mod;
  if (mod && typeof mod === 'object' && typeof (mod as RawItemMod).description === 'string') {
    return (mod as RawItemMod).description as string;
  }
  return '';
}

export function extractStatKey(mod: RawModEntry | unknown): string | undefined {
  if (!mod || typeof mod !== 'object') return undefined;
  const hash = (mod as RawItemMod).hash;
  if (typeof hash !== 'string') return undefined;
  const match = hash.match(/(stat_\d+)/);
  return match ? match[1] : undefined;
}

/** 將官方 `[Key|Display]` 與 `[Key]` 詞彙標記還原為純文字 */
export function unwrapPoeBrackets(text: string): string {
  return text.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1');
}

export function isBondedModLine(line: string): boolean {
  return /^(?:Bonded|命定)\s*[:：]/i.test(line);
}

export function getNonBondedLines(cleanText: string): string[] {
  return cleanText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isBondedModLine(line));
}

function parseFirstSignedPercent(text: string): number | null {
  const match = text.match(/(\d+)%/);
  if (!match) return null;
  const value = parseInt(match[1], 10);
  if (Number.isNaN(value)) return null;
  const isReduced = /\breduced\b|減少|降低/i.test(text);
  return isReduced ? -value : value;
}

function parseFirstSignedInteger(text: string): number | null {
  const match = text.match(/([+-]?\d+)/);
  if (!match) return null;
  const value = parseInt(match[1], 10);
  return Number.isNaN(value) ? null : value;
}

export function extractAps(properties?: RawItemProperty[]): number {
  if (!properties) return 1.0;
  for (const prop of properties) {
    if (
      prop.type === 13 ||
      prop.name.includes('Attacks per Second') ||
      prop.name.includes('每秒攻擊次數') ||
      prop.name.includes('每秒攻击次数')
    ) {
      const valStr = prop.values?.[0]?.[0];
      const parsed = parseFloat(valStr || '');
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
  }
  return 1.0;
}

export function extractQualityPercent(properties?: RawItemProperty[]): number {
  if (!properties) return 0;
  for (const prop of properties) {
    if (
      prop.type === 6 ||
      prop.name.includes('Quality') ||
      prop.name.includes('品質') ||
      prop.name.includes('品质')
    ) {
      const valStr = prop.values?.[0]?.[0];
      const parsed = parseInt(valStr || '', 10);
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
  }
  return 0;
}

export function extractPropertyValue(
  properties: RawItemProperty[] | undefined,
  typeCode: number,
  keywords: readonly string[],
): number {
  if (!properties) return 0;
  for (const prop of properties) {
    const nameMatch = keywords.some((kw) => prop.name.includes(kw));
    if (prop.type === typeCode || nameMatch) {
      const valStr = prop.values?.[0]?.[0];
      const parsed = parseFloat((valStr || '').replace('%', ''));
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
  }
  return 0;
}

export function extractSpiritProperty(properties?: RawItemProperty[]): number {
  return Math.round(extractPropertyValue(properties, 40, ['Spirit', '精魂']));
}

export function extractWardProperty(properties?: RawItemProperty[]): number {
  return Math.round(
    extractPropertyValue(properties, 54, [
      'Runic Ward',
      'Ward',
      '符文保護',
      '保護',
      '结界',
      '符文保护',
    ]),
  );
}

export function extractBlockProperty(properties?: RawItemProperty[]): number {
  return extractPropertyValue(properties, 15, [
    'Block chance',
    'Chance to Block',
    '格擋機率',
    '格擋率',
    '格挡几率',
  ]);
}

interface SignedPercentRule {
  statKey: string;
  enRe: RegExp;
  twRe: RegExp;
  cnRe: RegExp;
}

const INC_PHYS_RULE: SignedPercentRule = {
  statKey: 'stat_1509134228',
  enRe: /^(\d+)%\s+(increased|reduced)\s+Physical\s+Damage(?:\s*\(Local\))?$/i,
  twRe: /^(增加|減少)?\s*(\d+)%\s*物理\s*傷害(?:\s*\((?:部分|局部)\))?$/i,
  cnRe: /^物理伤害(提高|降低)\s*(\d+)%$/i,
};

const INC_APS_RULE: SignedPercentRule = {
  statKey: 'stat_210067635',
  enRe: /^(\d+)%\s+(increased|reduced)\s+Attack\s+Speed(?:\s*\(Local\))?$/i,
  twRe: /^(增加|減少)?\s*(\d+)%\s*攻擊速度(?:\s*\((?:部分|局部)\))?$/i,
  cnRe: /^攻击速度(提高|降低)\s*(\d+)%$/i,
};

const GENERIC_AUGMENT_EFFECT_RULE: SignedPercentRule = {
  statKey: 'stat_2081918629',
  enRe: /^(\d+)%\s+(increased|reduced)\s+effect\s+of\s+Socketed\s+Augment\s+Items$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*(?:鑲嵌的|插槽中|插槽內的?)\s*(?:增幅|輔助)?\s*物品效果$/i,
  cnRe: /^镶嵌的增幅器物品效果(提高|降低)\s*(\d+)%$/i,
};

const RUNE_ONLY_EFFECT_RULE: SignedPercentRule = {
  statKey: 'stat_704409219',
  enRe: /^(\d+)%\s+(increased|reduced)\s+effect\s+of\s+Socketed\s+Runes$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*(?:鑲嵌的|插槽中|插槽內的?)\s*符文效果$/i,
  cnRe: /^镶嵌的符文效果(提高|降低)\s*(\d+)%$/i,
};

const SOUL_CORE_ONLY_EFFECT_RULE: SignedPercentRule = {
  statKey: 'stat_4065505214',
  enRe: /^(\d+)%\s+(increased|reduced)\s+effect\s+of\s+Socketed\s+Soul\s+Cores$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*(?:鑲嵌的|插槽中|插槽內的?)\s*靈魂核心效果$/i,
  cnRe: /^镶嵌的灵魂核心效果(提高|降低)\s*(\d+)%$/i,
};

const INC_WARD_RULE: SignedPercentRule = {
  statKey: 'stat_830161081',
  enRe: /^(\d+)%\s+(increased|reduced)\s+(?:Runic\s+)?Ward(?:\s*\(Local\))?$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*(?:符文)?保護(?:\s*\((?:部分|局部)\))?$/i,
  cnRe: /^(?:符文)?(?:结界|保护)(提高|降低)\s*(\d+)%$/i,
};

const INC_BLOCK_RULE: SignedPercentRule = {
  statKey: 'stat_2481353198',
  enRe: /^(\d+)%\s+(increased|reduced)\s+Block\s+chance(?:\s*\(Local\))?$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*格擋(?:機率|率)(?:\s*\((?:部分|局部)\))?$/i,
  cnRe: /^格挡(?:几率|率)(提高|降低)\s*(\d+)%$/i,
};

const INC_SPIRIT_RULE: SignedPercentRule = {
  statKey: 'stat_3984865854',
  enRe: /^(\d+)%\s+(increased|reduced)\s+Spirit(?:\s*\(Local\))?$/i,
  twRe: /^(增加|減少)\s*(\d+)%\s*精魂(?:\s*\((?:部分|局部)\))?$/i,
  cnRe: /^精魂(提高|降低)\s*(\d+)%$/i,
};

function extractSignedPercentByRule(
  mods: RawModEntry[] | undefined,
  rule: SignedPercentRule,
): number {
  if (!mods) return 0;
  let total = 0;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      if (statKey === rule.statKey) {
        const val = parseFirstSignedPercent(lines.join('\n'));
        if (val !== null) total += val;
      }
      continue;
    }

    for (const line of lines) {
      const enMatch = line.match(rule.enRe);
      if (enMatch) {
        const val = parseInt(enMatch[1], 10);
        total += enMatch[2].toLowerCase() === 'reduced' ? -val : val;
        continue;
      }
      const twMatch = line.match(rule.twRe);
      if (twMatch) {
        const val = parseInt(twMatch[2], 10);
        total += twMatch[1] === '減少' ? -val : val;
        continue;
      }
      const cnMatch = line.match(rule.cnRe);
      if (cnMatch) {
        const val = parseInt(cnMatch[2], 10);
        total += cnMatch[1] === '降低' ? -val : val;
      }
    }
  }
  return total;
}

export function extractIncPhysPercent(mods?: RawModEntry[]): number {
  return extractSignedPercentByRule(mods, INC_PHYS_RULE);
}

export function extractLocalIncAttackSpeedPercent(mods?: RawModEntry[]): number {
  return extractSignedPercentByRule(mods, INC_APS_RULE);
}

export function extractIncWardPercent(mods?: RawModEntry[]): number {
  return extractSignedPercentByRule(mods, INC_WARD_RULE);
}

export function extractIncBlockPercent(mods?: RawModEntry[]): number {
  return extractSignedPercentByRule(mods, INC_BLOCK_RULE);
}

export function extractIncSpiritPercent(mods?: RawModEntry[]): number {
  return extractSignedPercentByRule(mods, INC_SPIRIT_RULE);
}

export function extractAugmentEffectBreakdown(mods?: RawModEntry[]): AugmentEffectBreakdown {
  return {
    generic: extractSignedPercentByRule(mods, GENERIC_AUGMENT_EFFECT_RULE),
    runeOnly: extractSignedPercentByRule(mods, RUNE_ONLY_EFFECT_RULE),
    soulCoreOnly: extractSignedPercentByRule(mods, SOUL_CORE_ONLY_EFFECT_RULE),
  };
}

/** 抽取局部平坦點傷（按元素種類集合或物理／混沌） */
function extractFlatDamageRangeSum(
  mods: RawModEntry[] | undefined,
  statKeys: ReadonlySet<string>,
  enPattern: RegExp,
  twPattern: RegExp,
  cnPattern: RegExp,
): number {
  if (!mods) return 0;
  let totalAvg = 0;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      if (statKeys.has(statKey)) {
        const range = lines.join('\n').match(/(\d+)\s*(?:to|至|-)\s*(\d+)/i);
        if (range) totalAvg += (parseInt(range[1], 10) + parseInt(range[2], 10)) / 2;
      }
      continue;
    }

    for (const line of lines) {
      const m = line.match(enPattern) || line.match(twPattern) || line.match(cnPattern);
      if (m) totalAvg += (parseInt(m[1], 10) + parseInt(m[2], 10)) / 2;
    }
  }
  return totalAvg;
}

const RUNE_FLAT_ELEM_KEYS = new Set(['stat_709508406', 'stat_1037193709', 'stat_3336890334']);
const RUNE_FLAT_PHYS_KEYS = new Set(['stat_1940865751']);
const RUNE_FLAT_CHAOS_KEYS = new Set(['stat_2223678961']);

export function extractRuneFlatElemAvg(mods?: RawModEntry[]): number {
  return extractFlatDamageRangeSum(
    mods,
    RUNE_FLAT_ELEM_KEYS,
    /^Adds\s+(\d+)\s+to\s+(\d+)\s+(?:Fire|Cold|Lightning)\s+Damage(?:\s*\(Local\))?$/i,
    /^附加\s*(\d+)\s*至\s*(\d+)\s*(?:火焰|冰冷|閃電)\s*傷害(?:\s*\((?:部分|局部)\))?$/i,
    /^附加\s*(\d+)\s*[-至]\s*(\d+)\s*(?:火焰|冰霜|闪电)\s*伤害(?:\s*\((?:部分|局部)\))?$/i,
  );
}

export function extractRuneFlatPhysAvg(mods?: RawModEntry[]): number {
  return extractFlatDamageRangeSum(
    mods,
    RUNE_FLAT_PHYS_KEYS,
    /^Adds\s+(\d+)\s+to\s+(\d+)\s+Physical\s+Damage(?:\s*\(Local\))?$/i,
    /^附加\s*(\d+)\s*至\s*(\d+)\s*物理\s*傷害(?:\s*\((?:部分|局部)\))?$/i,
    /^附加\s*(\d+)\s*[-至]\s*(\d+)\s*物理\s*伤害(?:\s*\((?:部分|局部)\))?$/i,
  );
}

export function extractRuneFlatChaosAvg(mods?: RawModEntry[]): number {
  return extractFlatDamageRangeSum(
    mods,
    RUNE_FLAT_CHAOS_KEYS,
    /^Adds\s+(\d+)\s+to\s+(\d+)\s+Chaos\s+Damage(?:\s*\(Local\))?$/i,
    /^附加\s*(\d+)\s*至\s*(\d+)\s*混沌\s*傷害(?:\s*\((?:部分|局部)\))?$/i,
    /^附加\s*(\d+)\s*[-至]\s*(\d+)\s*混沌\s*伤害(?:\s*\((?:部分|局部)\))?$/i,
  );
}

const DEF_STAT_KEY_TARGETS: Record<string, ReadonlyArray<keyof DefenceBreakdown>> = {
  stat_1062208444: ['armour'],
  stat_124859000: ['evasion'],
  stat_4015621042: ['energyShield'],
  stat_2451402625: ['armour', 'evasion'],
  stat_3321629045: ['armour', 'energyShield'],
  stat_1999113824: ['evasion', 'energyShield'],
  stat_3523867985: ['armour', 'evasion', 'energyShield'],
};

function applyDefenceTargetValue(
  acc: DefenceBreakdown,
  targetText: string,
  signedVal: number,
): boolean {
  const norm = targetText.replace(/\s*\((?:Local|部分|局部)\)\s*$/i, '').trim();
  if (
    /^(?:Armour,\s*Evasion(?:\s+Rating)?\s+and\s+Energy\s+Shield|護甲值?、閃避值?和能量護盾|护甲、闪避(?:值)?和能量护盾)$/i.test(
      norm,
    )
  ) {
    acc.armour += signedVal;
    acc.evasion += signedVal;
    acc.energyShield += signedVal;
    return true;
  }
  if (/^(?:Armour\s+and\s+Evasion(?:\s+Rating)?|護甲值?和閃避值?|护甲与闪避(?:值)?)$/i.test(norm)) {
    acc.armour += signedVal;
    acc.evasion += signedVal;
    return true;
  }
  if (/^(?:Armour\s+and\s+Energy\s+Shield|護甲值?和能量護盾|护甲与能量护盾)$/i.test(norm)) {
    acc.armour += signedVal;
    acc.energyShield += signedVal;
    return true;
  }
  if (
    /^(?:Evasion(?:\s+Rating)?\s+and\s+Energy\s+Shield|閃避值?和能量護盾|闪避(?:值)?与能量护盾)$/i.test(
      norm,
    )
  ) {
    acc.evasion += signedVal;
    acc.energyShield += signedVal;
    return true;
  }
  if (/^(?:Armour|護甲值?|护甲)$/i.test(norm)) {
    acc.armour += signedVal;
    return true;
  }
  if (/^(?:Evasion(?:\s+Rating)?|閃避值?|闪避值?)$/i.test(norm)) {
    acc.evasion += signedVal;
    return true;
  }
  if (/^(?:Energy\s+Shield|能量護盾|能量护盾)$/i.test(norm)) {
    acc.energyShield += signedVal;
    return true;
  }
  return false;
}

export function extractIncDefPercentMap(mods?: RawModEntry[]): DefenceBreakdown {
  const acc: DefenceBreakdown = { armour: 0, evasion: 0, energyShield: 0 };
  if (!mods) return acc;

  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      const targets = DEF_STAT_KEY_TARGETS[statKey];
      if (targets) {
        const val = parseFirstSignedPercent(lines.join('\n'));
        if (val !== null) {
          for (const key of targets) acc[key] += val;
        }
      }
      continue;
    }

    for (const line of lines) {
      const enMatch = line.match(/^(\d+)%\s+(increased|reduced)\s+(.+)$/i);
      if (enMatch) {
        const val = parseInt(enMatch[1], 10);
        const signedVal = enMatch[2].toLowerCase() === 'reduced' ? -val : val;
        if (applyDefenceTargetValue(acc, enMatch[3], signedVal)) continue;
      }
      const twMatch = line.match(/^(增加|減少)\s*(\d+)%\s*(.+)$/);
      if (twMatch) {
        const val = parseInt(twMatch[2], 10);
        const signedVal = twMatch[1] === '減少' ? -val : val;
        if (applyDefenceTargetValue(acc, twMatch[3], signedVal)) continue;
      }
      const cnMatch = line.match(/^(.+?)(提高|降低)\s*(\d+)%$/);
      if (cnMatch) {
        const val = parseInt(cnMatch[3], 10);
        const signedVal = cnMatch[2] === '降低' ? -val : val;
        applyDefenceTargetValue(acc, cnMatch[1], signedVal);
      }
    }
  }
  return acc;
}

const FLAT_DEF_STAT_KEY: Record<string, keyof DefenceBreakdown> = {
  stat_3484657501: 'armour',
  stat_53045048: 'evasion',
  stat_4052037485: 'energyShield',
};

/** 抽取局部固定護甲／閃避／能量護盾（如胸甲專屬 Rune of Foundations） */
export function extractFlatDefMap(mods?: RawModEntry[]): DefenceBreakdown {
  const acc: DefenceBreakdown = { armour: 0, evasion: 0, energyShield: 0 };
  if (!mods) return acc;

  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      const target = FLAT_DEF_STAT_KEY[statKey];
      if (target) {
        const val = parseFirstSignedInteger(lines.join('\n'));
        if (val !== null) acc[target] += val;
      }
      continue;
    }

    for (const line of lines) {
      const norm = line.replace(/\s*\((?:Local|部分|局部)\)\s*$/i, '').trim();
      let m =
        norm.match(/^\+?(\d+)\s+to\s+Armour$/i) || norm.match(/^\+?(\d+)\s*(?:護甲值?|护甲)$/);
      if (m) {
        acc.armour += parseInt(m[1], 10);
        continue;
      }
      m =
        norm.match(/^\+?(\d+)\s+to\s+Evasion\s+Rating$/i) ||
        norm.match(/^\+?(\d+)\s*(?:閃避值|闪避值)$/);
      if (m) {
        acc.evasion += parseInt(m[1], 10);
        continue;
      }
      m =
        norm.match(/^\+?(\d+)\s+to\s+maximum\s+Energy\s+Shield$/i) ||
        norm.match(/^\+?(\d+)\s*(?:最大能量護盾|最大能量护盾)$/);
      if (m) {
        acc.energyShield += parseInt(m[1], 10);
      }
    }
  }
  return acc;
}

const FLAT_WARD_STAT_KEYS = new Set(['stat_774059442']);

/** 抽取局部固定符文保護（Ward Rune 等） */
export function extractFlatWard(mods?: RawModEntry[]): number {
  if (!mods) return 0;
  let total = 0;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      if (FLAT_WARD_STAT_KEYS.has(statKey)) {
        const val = parseFirstSignedInteger(lines.join('\n'));
        if (val !== null) total += val;
      }
      continue;
    }

    for (const line of lines) {
      const norm = line.replace(/\s*\((?:Local|部分|局部)\)\s*$/i, '').trim();
      const m =
        norm.match(/^\+?(\d+)\s+to\s+maximum\s+(?:Runic\s+)?Ward$/i) ||
        norm.match(/^\+?(\d+)\s*最大(?:符文)?(?:保護|结界|保护)$/);
      if (m) total += parseInt(m[1], 10);
    }
  }
  return total;
}

const FLAT_BLOCK_STAT_KEYS = new Set(['stat_1702195217']);

/** 抽取局部固定格擋率（如 Legacy of Aegis Aurora +5% Chance to Block） */
export function extractFlatBlock(mods?: RawModEntry[]): number {
  if (!mods) return 0;
  let total = 0;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey) {
      if (FLAT_BLOCK_STAT_KEYS.has(statKey)) {
        const val = parseFirstSignedPercent(lines.join('\n'));
        if (val !== null) total += val;
      }
      continue;
    }

    for (const line of lines) {
      const norm = line.replace(/\s*\((?:Local|部分|局部)\)\s*$/i, '').trim();
      const m =
        norm.match(/^\+?(\d+)%\s+(?:Chance\s+to\s+Block|to\s+Block\s+chance)$/i) ||
        norm.match(/^\+?(\d+)%\s*格擋(?:機率|率)$/);
      if (m) total += parseInt(m[1], 10);
    }
  }
  return total;
}

/** 抽取可達最大品質上限（如 `Maximum Quality is 40%`、`+10% to Maximum Quality`） */
export function extractReachableQualityCap(mods?: RawModEntry[]): number | null {
  if (!mods) return null;
  let overrideCap: number | null = null;
  let bonusCap = 0;

  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    const lines = getNonBondedLines(unwrapPoeBrackets(rawText));
    if (lines.length === 0) continue;

    const statKey = extractStatKey(mod);
    if (statKey === 'stat_275498888') {
      const val = parseFirstSignedPercent(lines.join('\n'));
      if (val !== null && val > 0 && val <= 60) overrideCap = Math.max(overrideCap ?? 0, val);
      continue;
    }
    if (statKey === 'stat_2039822488') {
      const val = parseFirstSignedPercent(lines.join('\n'));
      if (val !== null && val > 0 && val <= 40) bonusCap += val;
      continue;
    }

    for (const line of lines) {
      const mOverride =
        line.match(/^Maximum\s+Quality\s+is\s+(\d+)%$/i) ||
        line.match(/^最大品質為\s*(\d+)%$/) ||
        line.match(/^最大品质为\s*(\d+)%$/);
      if (mOverride) {
        const val = parseInt(mOverride[1], 10);
        if (val > 0 && val <= 60) overrideCap = Math.max(overrideCap ?? 0, val);
        continue;
      }
      const mBonus =
        line.match(/^\+?(\d+)%\s+to\s+Maximum\s+Quality$/i) ||
        line.match(/^\+?(\d+)%\s*最大品質$/) ||
        line.match(/^\+?(\d+)%\s*最大品质$/);
      if (mBonus) {
        const val = parseInt(mBonus[1], 10);
        if (val > 0 && val <= 40) bonusCap += val;
      }
    }
  }

  if (overrideCap !== null) return overrideCap + bonusCap;
  return bonusCap > 0 ? 20 + bonusCap : null;
}

/** 抽取固定插槽數詞綴（如 `Has 3 Sockets` / `有 3 個插槽`） */
export function extractFixedSocketsCount(mods?: RawModEntry[]): number | null {
  if (!mods) return null;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    for (const line of getNonBondedLines(unwrapPoeBrackets(rawText))) {
      const m =
        line.match(/^Has\s+(\d+)\s+Sockets?$/i) ||
        line.match(/^有\s*(\d+)\s*個插槽$/) ||
        line.match(/^有\s*(\d+)\s*个插槽$/);
      if (m) {
        const val = parseInt(m[1], 10);
        if (Number.isInteger(val) && val >= 0) return val;
      }
    }
  }
  return null;
}

/** 偵測 `Has no Sockets` / `沒有插槽` / `Cadigan's Epiphany`（摧毀所有增幅插槽） */
export function hasNoSocketsMod(mods?: RawModEntry[]): boolean {
  if (!mods) return false;
  for (const mod of mods) {
    const rawText = extractRawModText(mod);
    if (!rawText) continue;
    for (const line of getNonBondedLines(unwrapPoeBrackets(rawText))) {
      if (
        /^Has\s+no\s+Sockets$/i.test(line) ||
        /^沒有插槽$/.test(line) ||
        /^没有插槽$/.test(line) ||
        /destroys\s+all\s+augment\s+sockets/i.test(line) ||
        /摧毀此物品上的所有增幅插槽/.test(line)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function collectSocketedModsForTarget(
  augments: RawSocketedItem[],
  includePrefixRe: RegExp,
  excludePrefixRe: RegExp,
): RawModEntry[] {
  const collected: RawModEntry[] = [];
  for (const aug of augments) {
    for (const mod of [...(aug.explicitMods || []), ...(aug.runeMods || [])]) {
      const text = unwrapPoeBrackets(extractRawModText(mod));
      if (!text) continue;
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || isBondedModLine(line)) continue;
        const prefixMatch = line.match(includePrefixRe);
        if (prefixMatch) {
          collected.push(prefixMatch[1].trim());
        } else if (!excludePrefixRe.test(line)) {
          collected.push(line);
        }
      }
    }
  }
  return collected;
}

export function collectSocketedWeaponMods(augments: RawSocketedItem[]): RawModEntry[] {
  return collectSocketedModsForTarget(
    augments,
    /^(?:Martial\s+Weapon|Weapon|武器|近戰武器|武術武器)\s*[:：]\s*(.+)$/i,
    /^(?:Wand|Staff|Sceptre|Armour|Shield|Focus|法杖|長杖|權杖|防具|護甲|盾牌)/i,
  );
}

export function collectSocketedArmourMods(augments: RawSocketedItem[]): RawModEntry[] {
  return collectSocketedModsForTarget(
    augments,
    /^(?:Armour|Shield|Body\s+Armour|防具|護甲|盾牌|胸甲)\s*[:：]\s*(.+)$/i,
    /^(?:Martial\s+Weapon|Weapon|Wand|Staff|Sceptre|武器|法杖|長杖|權杖)/i,
  );
}

export function collectSocketedSceptreMods(augments: RawSocketedItem[]): RawModEntry[] {
  return collectSocketedModsForTarget(
    augments,
    /^(?:Sceptre|Caster\s+Weapon|權杖|权杖|法術武器)\s*[:：]\s*(.+)$/i,
    /^(?:Martial\s+Weapon|Armour|Shield|Focus|Body\s+Armour|防具|護甲|盾牌)/i,
  );
}
