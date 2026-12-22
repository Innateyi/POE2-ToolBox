/**
 * Unified Single-Engine Trilingual i18n Core for POE2 All-in-One Extension.
 *
 * Three-layer strict priority translation pipeline:
 * - L1: Line-level full-sentence affix template engine (merges inline tags like <span>Energy Shield</span>
 *       before normalizing numbers/ranges into `#` placeholders and filling back values in order).
 * - L2: Parameterized compound sentence regex layer (Level/Class, League, Item Level, Requires, Source, etc.)
 *       with secondary official Simplified Chinese lookup for embedded entities.
 * - L3: Case-insensitive static UI & entity dictionary (text.trim().toLowerCase()).
 *
 * Safety invariants:
 * - Anti-fragmentation guard: if an L1 mixed-inline affix line does not match a full template, NEVER degrade
 *   to translating isolated inline keywords inside that line (zero half-CN/half-EN corruption).
 * - React SPA safe writeback: NEVER rewrite innerHTML on containers with child elements and NEVER detach/remove
 *   React-managed child nodes. Preserves DOM structure, writes full translation into a host TextNode, empties
 *   sibling TextNodes, and hides emptied inline tags via an independent CSS class.
 * - Loop-safe rAF/microtask-batched MutationObserver with WeakMap original/written fingerprinting.
 * - Optional dev-mode missing-term collector (disabled by default).
 */

import { ATTRIBUTE_CN_MAP, POE_NINJA_UI_GLOSSARY } from './poe-ninja-glossary';

export type TranslationMode = 'zh_cn' | 'zh_tw' | 'en' | 'bilingual';

export type SiteId =
  | 'trade2'
  | 'poe_ninja'
  | 'pobbin'
  | 'poe2scout'
  | 'maxroll'
  | 'mobalytics'
  | 'filterblade'
  | 'craftofexile';

export interface SiteConfig {
  enabled: boolean;
  mode: TranslationMode;
}

export interface UnifiedI18nSettings {
  trade2ChineseInput: boolean;
  /** Developer mode: log deduplicated unmatched affix lines & UI labels to console (default false). */
  debugCollectMissing?: boolean;
  sites: Record<SiteId, SiteConfig>;
}

export const DEFAULT_UNIFIED_I18N_SETTINGS: UnifiedI18nSettings = {
  trade2ChineseInput: true,
  debugCollectMissing: false,
  sites: {
    trade2: { enabled: true, mode: 'zh_cn' },
    poe_ninja: { enabled: true, mode: 'zh_cn' },
    pobbin: { enabled: true, mode: 'zh_cn' },
    poe2scout: { enabled: true, mode: 'zh_cn' },
    maxroll: { enabled: true, mode: 'zh_cn' },
    mobalytics: { enabled: true, mode: 'zh_cn' },
    filterblade: { enabled: true, mode: 'zh_cn' },
    craftofexile: { enabled: true, mode: 'zh_cn' },
  },
};

export const UNIFIED_SETTINGS_STORAGE_KEY = 'poe2AllInOneUnifiedI18nSettings';

const INLINE_STYLE_ID = 'poe2-i18n-inline-style';
const CLASS_EMPTY_INLINE = 'poe2-i18n-empty-inline';
const CLASS_MERGED_INLINE = 'poe2-i18n-merged-inline';

export interface DictTermEntry {
  en: string;
  zh_cn: string;
  zh_tw: string;
  category: 'base_item' | 'unique' | 'skill' | 'support' | 'passive' | 'keyword' | 'area' | 'stat' | 'ui';
  extraId?: string;
}

export interface TrilingualDictRaw {
  schema_version?: number;
  runtime_compact?: boolean;
  game_version?: string;
  buildid?: string;
  generated_at?: string;
  base_items?: Array<
    { en?: string; zh_cn?: string; zh_tw?: string; metadata_path?: string; class?: string } | [string?, string?, string?, string?]
  >;
  uniques?: Array<{ en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  skills?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  supports?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  passives?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  keywords?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  world_areas?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  gem_tags?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  stats?: Array<{
    en?: string;
    zh_cn?: string;
    zh_tw?: string;
    variants?: Array<{ en?: string; zh_cn?: string; zh_tw?: string }>;
  }>;
  trade_stats_index?: Record<string, { id?: string; en?: string; zh_cn?: string; zh_tw?: string; type?: string }>;
  /** Runtime schema v2 compact tuples: [sid, isExplicit(0|1), en, zh_cn?, zh_tw?] */
  trade_stats_compact?: Array<[string, number, string, string?, string?]>;
  /** Runtime schema v2 compact extra stat variants: [en, zh_cn?, zh_tw?] */
  stats_extra_compact?: Array<[string, string?, string?]>;
}

export interface SearchCandidate {
  en: string;
  zh_cn: string;
  zh_tw: string;
  category: DictTermEntry['category'];
  extraId?: string;
  score: number;
}

interface TextNodeState {
  orig: string;
  written: string;
  mode: TranslationMode;
}

interface ContainerState {
  hostNode: Text;
  nodes: Text[];
  hiddenEls: Element[];
  mergedEl: Element | null;
  translated: string;
  mode: TranslationMode;
}

const PINYIN_INITIAL_MAP: Record<string, string> = {
  神: 's', 圣: 's', 聖: 's', 石: 's', 崇: 'c', 高: 'g', 混: 'h', 沌: 'd', 镜: 'j', 鏡: 'j', 魔: 'm',
  卡: 'k', 兰: 'l', 蘭: 'l', 德: 'd', 剥: 'b', 离: 'l', 剝: 'b', 離: 'l', 瓦: 'w', 尔: 'e', 爾: 'e',
  宝: 'b', 寶: 'b', 珠: 'z', 猎: 'l', 獵: 'l', 首: 's', 冥: 'm', 约: 'y', 約: 'y', 契: 'q', 血: 'x',
  兽: 's', 獸: 's', 树: 's', 脂: 'z', 丝: 's', 线: 'x', 油: 'y', 驱: 'q', 灵: 'l', 仪: 'y', 式: 's',
  拉: 'l', 库: 'k', 终: 'z', 末: 'm', 堡: 'b', 垒: 'l', 冰: 'b', 霜: 's', 射: 's', 击: 'j', 擊: 'j',
  火: 'h', 焰: 'y', 闪: 's', 閃: 's', 电: 'd', 電: 'd', 抗: 'k', 性: 'x', 生: 's', 命: 'm', 上: 's',
  限: 'x', 力: 'l', 量: 'l', 敏: 'm', 捷: 'j', 智: 'z', 慧: 'h', 护: 'h', 護: 'h', 甲: 'j', 盾: 'd',
  能: 'n', 避: 'b', 暴: 'b', 率: 'l', 攻: 'g', 速: 's', 伤: 's', 傷: 's', 害: 'h', 物: 'w', 理: 'l',
  元: 'y', 素: 's', 裂: 'l', 隙: 'x', 痕: 'h', 板: 'b', 碑: 'b', 牌: 'p', 引: 'y', 路: 'l', 换: 'h',
  界: 'j', 弓: 'g', 剑: 'j', 劍: 'j', 锤: 'c', 杖: 'z', 戒: 'j', 指: 'z', 项: 'x', 链: 'l', 腰: 'y',
  带: 'd', 手: 's', 套: 't', 鞋: 'x', 头: 't', 胸: 'x', 药: 'y', 剂: 'j', 精: 'j', 华: 'h', 華: 'h',
  符: 'f', 文: 'w', 预: 'y', 兆: 'z', 催: 'c', 化: 'h', 维: 'w', 金: 'j', 守: 's', 刃: 'r', 者: 'z',
  双: 's', 雙: 's', 子: 'z', 遗: 'y', 孀: 's', 时: 's', 空: 'k', 肌: 'j', 奇: 'q', 思: 's', 妙: 'm',
  想: 'x', 均: 'j', 衡: 'h', 狂: 'k', 热: 'r', 誓: 's', 言: 'y', 幽: 'y', 影: 'y', 强: 'q', 度: 'd',
};

export function toPinyinInitials(text: string): string {
  let out = '';
  for (const ch of text) {
    if (PINYIN_INITIAL_MAP[ch]) {
      out += PINYIN_INITIAL_MAP[ch];
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

const RE_QUALIFIER_SUFFIX = /\s*\((implicit|enchant|rune|fractured|desecrated|augmented|crafted|sanctified)\)\s*$/i;
const RE_RANGE_OR_NUM = /([+\-]?\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)|[+\-]?\d+(?:\.\d+)?/g;
const RE_SPACES = /\s+/g;

const QUALIFIER_ZH_CN: Record<string, string> = {
  implicit: '基底',
  enchant: '附魔',
  rune: '符文',
  fractured: '破裂',
  desecrated: '亵渎',
  augmented: '增幅',
  crafted: '工艺',
  sanctified: '圣化',
};

const QUALIFIER_ZH_TW: Record<string, string> = {
  implicit: '基底',
  enchant: '附魔',
  rune: '符文',
  fractured: '破裂',
  desecrated: '褻瀆',
  augmented: '增幅',
  crafted: '工藝',
  sanctified: '聖化',
};

export function normalizeStatForLookup(text: string): { key: string; nums: string[]; qualifier: string } {
  const nums: string[] = [];
  let working = (text || '').trim();
  let qualifier = '';
  const qm = working.match(RE_QUALIFIER_SUFFIX);
  if (qm) {
    qualifier = qm[1].toLowerCase();
    working = working.slice(0, qm.index).trim();
  }
  // Normalize ranges (e.g. `13-16` -> `#-#`) before standalone signed numbers (`+73`, `-15`, `1.5`),
  // preventing `13-16` from being mis-tokenized as `13` and `-16` (`##`).
  const replaced = working
    .replace(RE_RANGE_OR_NUM, (match, r1: string | undefined, r2: string | undefined) => {
      if (r1 !== undefined && r2 !== undefined) {
        nums.push(r1, r2);
        return '#-#';
      }
      nums.push(match);
      return '#';
    })
    .replace(/\+#/g, '#')
    .replace(/(^|[^#])-#/g, '$1#')
    .replace(RE_SPACES, ' ')
    .trim()
    .toLowerCase();
  return { key: replaced, nums, qualifier };
}

export function detectSiteId(hostname: string, pathname: string): SiteId | null {
  const h = (hostname || '').toLowerCase();
  const p = (pathname || '').toLowerCase();
  if (
    (h.endsWith('pathofexile.com') || h.endsWith('pathofexile2.com') || h.endsWith('pathofexile.tw')) &&
    (p.includes('/trade2') || p.includes('/trade'))
  ) {
    return 'trade2';
  }
  if (h.endsWith('poe.ninja') && (p.startsWith('/poe2') || p === '/')) {
    return 'poe_ninja';
  }
  if (h === 'pobb.in' || h.endsWith('.pobb.in')) {
    return 'pobbin';
  }
  if (h === 'poe2scout.com' || h.endsWith('.poe2scout.com')) {
    return 'poe2scout';
  }
  if ((h === 'maxroll.gg' || h.endsWith('.maxroll.gg')) && (p === '/poe2' || p.startsWith('/poe2/'))) {
    return 'maxroll';
  }
  if ((h === 'mobalytics.gg' || h.endsWith('.mobalytics.gg')) && (p === '/poe-2' || p.startsWith('/poe-2/'))) {
    return 'mobalytics';
  }
  if (h === 'filterblade.xyz' || h.endsWith('.filterblade.xyz')) {
    return 'filterblade';
  }
  if (h === 'craftofexile.com' || h.endsWith('.craftofexile.com')) {
    return 'craftofexile';
  }
  return null;
}

const EXCLUDED_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'CODE',
  'PRE',
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'SVG',
  'MATH',
  'CANVAS',
]);

const FORM_EXCLUDED_TAGS = new Set([
  'FORM',
  'SELECT',
  'OPTION',
  'OPTGROUP',
  'BUTTON',
  'DATALIST',
]);

const STRUCTURAL_NON_SENTENCE_TAGS = new Set([
  'HTML',
  'HEAD',
  'BODY',
  'NAV',
  'HEADER',
  'FOOTER',
  'MAIN',
  'SECTION',
  'ARTICLE',
  'ASIDE',
  'UL',
  'OL',
  'MENU',
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'FORM',
  'FIELDSET',
  'SELECT',
  'OPTGROUP',
  'DIALOG',
]);

const BLOCK_OR_BREAK_TAGS = new Set([
  'DIV',
  'P',
  'LI',
  'UL',
  'OL',
  'DL',
  'DT',
  'DD',
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'TD',
  'TH',
  'SECTION',
  'ARTICLE',
  'NAV',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'MAIN',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'FORM',
  'FIELDSET',
  'BLOCKQUOTE',
  'PRE',
  'HR',
  'BR',
  'DIALOG',
  'DETAILS',
  'SUMMARY',
]);

const INLINE_HIDEABLE_TAGS = new Set([
  'SPAN',
  'A',
  'B',
  'STRONG',
  'EM',
  'I',
  'U',
  'SMALL',
  'MARK',
  'ABBR',
  'BUTTON',
  'SUP',
  'SUB',
  'TIME',
  'CITE',
  'Q',
  'S',
  'DEL',
  'INS',
  'BDI',
  'BDO',
]);

const MEDIA_OR_CONTROL_TAGS = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'INPUT', 'SELECT', 'TEXTAREA']);

// English connecting/sentence words used to distinguish an unmatched multi-inline affix sentence
// from a flex key-value row like `<div><span>Evade chance</span><span>75%</span></div>`.
const RE_SENTENCE_CONNECTOR =
  /\b(?:you|your|have|has|with|when|while|from|for|increased|reduced|more|less|to|of|by|on|if|cannot|grants|adds|deal|deals|gain|gains|per|chance|effect|duration|maximum|minimum|hits|enemies|allies|skills|attacks|spells)\b/i;

const RE_HAS_LATIN = /[A-Za-z]/;
const RE_HAS_CJK = /[\u4e00-\u9fff]/;

// L2 compound sentence regexes (case-insensitive)
const RE_L2_LEVEL_CLASS = /^level\s+(\d+)\s+(.+)$/i;
const RE_L2_LEAGUE = /^(.+?)\s+league$/i;
const RE_L2_ITEM_LEVEL = /^item\s+level\s*:\s*(\d+)$/i;
const RE_L2_REQUIRES = /^requires\s*:\s*(.+)$/i;
const RE_L2_SOURCE = /^source\s*:\s*(.+)$/i;
const RE_L2_ALLOCATES = /^allocates\s+(.+)$/i;
const RE_L2_GRANTS_SKILL = /^grants\s+skill\s*:\s*(?:level\s+(\d+)\s+)?(.+)$/i;
const RE_L2_WAYSTONE_TIER = /^waystone\s+tier\s*:\s*(\d+)$/i;
const RE_L2_AREA_LEVEL = /^area\s+level\s*:\s*(\d+)$/i;
const RE_L2_KV_LINE =
  /^(quality|armour|evasion rating|evasion|energy shield|block chance|spirit|charm slots|sockets|physical damage|elemental damage|fire damage|cold damage|lightning damage|chaos damage|critical hit chance|critical strike chance|attacks per second|reload time|weapon range|allocated|stack size|gem level|mana cost|life cost|cast time|cooldown time|radius)\s*:\s*(.+)$/i;

function fillStatTemplate(tpl: string, nums: string[]): string {
  const cleanedTpl = tpl.trim();
  let idx = 0;
  // Handle `+#` when captured num already starts with `+` or `-` to prevent `++73` or `+-10`.
  return cleanedTpl.replace(/\+#|#/g, (token) => {
    if (idx >= nums.length) return token;
    const rawNum = nums[idx++];
    if (token === '+#') {
      if (rawNum.startsWith('+') || rawNum.startsWith('-')) return rawNum;
      return `+${rawNum}`;
    }
    return rawNum;
  });
}

function ensureInlineStyle(doc: Document): void {
  if (!doc || !doc.head && !doc.documentElement) return;
  if (doc.getElementById(INLINE_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = INLINE_STYLE_ID;
  style.setAttribute('data-poe2-no-i18n', '1');
  style.textContent =
    `.${CLASS_EMPTY_INLINE}{display:none!important;}` +
    `.${CLASS_MERGED_INLINE}{text-decoration:none!important;border-bottom:none!important;}`;
  (doc.head || doc.documentElement).appendChild(style);
}

export class UnifiedTranslatorEngine {
  public readonly meta: { gameVersion: string; buildId: string; generatedAt: string };
  private readonly exactEnMap = new Map<string, DictTermEntry>();
  private readonly statNormEnMap = new Map<string, DictTermEntry>();
  private readonly searchableEntries: Array<
    DictTermEntry & { enLower: string; cnLower: string; twLower: string; pinyin: string }
  > = [];

  /** Per-TextNode original & written text tracking (supports React VDOM reuse & lossless EN restore). */
  private readonly textNodeState = new WeakMap<Text, TextNodeState>();
  /** Per-container L1/L2 merged writeback state (React-safe: zero removeChild/innerHTML). */
  private readonly containerState = new WeakMap<Element, ContainerState>();

  /** Developer-only deduplicated missing-term collector (default OFF). */
  public debugCollectMissing = false;
  private readonly missingCollected = new Set<string>();

  /** P2 docs/filter/craft sites skip forms & code blocks. */
  public skipFormsAndCode = false;

  constructor(raw: TrilingualDictRaw) {
    this.meta = {
      gameVersion: raw.game_version || '1.0.0c',
      buildId: raw.buildid || '',
      generatedAt: raw.generated_at || '',
    };

    const addTerm = (
      en: string | undefined,
      zh_cn: string | undefined,
      zh_tw: string | undefined,
      category: DictTermEntry['category'],
      extraId?: string,
      searchable = true,
    ) => {
      const enTrim = (en || '').trim();
      const cnTrim = (zh_cn || '').trim();
      const twTrim = (zh_tw || '').trim();
      if (!enTrim || (!cnTrim && !twTrim)) return;
      const entry: DictTermEntry = {
        en: enTrim,
        zh_cn: cnTrim || twTrim,
        zh_tw: twTrim || cnTrim,
        category,
        extraId,
      };
      const key = enTrim.toLowerCase();
      if (!this.exactEnMap.has(key)) {
        this.exactEnMap.set(key, entry);
      }
      if (searchable) {
        this.searchableEntries.push({
          ...entry,
          enLower: key,
          cnLower: entry.zh_cn.toLowerCase(),
          twLower: entry.zh_tw.toLowerCase(),
          pinyin: toPinyinInitials(entry.zh_cn),
        });
      }
    };

    const tuple3 = (
      row:
        | { en?: string; zh_cn?: string; zh_tw?: string; id?: string; metadata_path?: string }
        | [string?, string?, string?, string?]
        | undefined,
    ) => {
      if (!row) return { en: '', cn: '', tw: '', extra: '' };
      if (Array.isArray(row)) return { en: row[0] || '', cn: row[1] || '', tw: row[2] || '', extra: '' };
      return { en: row.en || '', cn: row.zh_cn || '', tw: row.zh_tw || '', extra: row.id || row.metadata_path || '' };
    };

    for (const rawRow of raw.uniques || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'unique');
    }
    for (const rawRow of raw.base_items || []) {
      const row = rawRow as
        | { en?: string; zh_cn?: string; zh_tw?: string; metadata_path?: string }
        | [string?, string?, string?, string?];
      if (Array.isArray(row)) addTerm(row[1], row[2], row[3], 'base_item', row[0]);
      else addTerm(row?.en, row?.zh_cn, row?.zh_tw, 'base_item', row?.metadata_path);
    }
    for (const rawRow of raw.skills || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'skill', t.extra);
    }
    for (const rawRow of raw.supports || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'support', t.extra);
    }
    for (const rawRow of raw.passives || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'passive', t.extra);
    }
    for (const rawRow of raw.keywords || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'keyword', t.extra);
    }
    for (const rawRow of raw.world_areas || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'area', t.extra);
    }
    for (const rawRow of raw.gem_tags || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'keyword', t.extra, false);
    }

    // Load official Simplified Chinese UI / Stats / Gear-slot / Class / League glossary into L3 map
    for (const [keyLower, entry] of POE_NINJA_UI_GLOSSARY.entries()) {
      if (!this.exactEnMap.has(keyLower)) {
        this.exactEnMap.set(keyLower, {
          en: keyLower,
          zh_cn: entry.zh_cn,
          zh_tw: entry.zh_tw,
          category: 'ui',
        });
      }
    }

    const addStatEntry = (
      sid: string,
      explicit: boolean,
      enRaw: string | undefined,
      cnRaw: string | undefined,
      twRaw: string | undefined,
    ) => {
      if (!enRaw) return;
      const en = enRaw.trim();
      const zh_cn = (cnRaw || '').trim();
      const zh_tw = (twRaw || '').trim();
      if (!zh_cn && !zh_tw) return;
      const entry: DictTermEntry = {
        en,
        zh_cn: zh_cn || zh_tw,
        zh_tw: zh_tw || zh_cn,
        category: 'stat',
        extraId: sid,
      };
      const norm = normalizeStatForLookup(en).key;
      if (norm && !this.statNormEnMap.has(norm)) {
        this.statNormEnMap.set(norm, entry);
      }
      if (explicit) {
        this.searchableEntries.push({
          ...entry,
          enLower: en.toLowerCase(),
          cnLower: entry.zh_cn.toLowerCase(),
          twLower: entry.zh_tw.toLowerCase(),
          pinyin: toPinyinInitials(entry.zh_cn),
        });
      }
    };

    if (Array.isArray(raw.trade_stats_compact) && raw.trade_stats_compact.length > 0) {
      for (const row of raw.trade_stats_compact) {
        if (!Array.isArray(row) || row.length < 3) continue;
        addStatEntry(String(row[0] || ''), Number(row[1]) === 1, row[2], row[3], row[4]);
      }
    } else {
      const tsi = raw.trade_stats_index || {};
      for (const [sid, st] of Object.entries(tsi)) {
        if (!st || !st.en) continue;
        addStatEntry(st.id || sid, st.type === 'explicit', st.en, st.zh_cn, st.zh_tw);
      }
    }

    if (Array.isArray(raw.stats_extra_compact)) {
      for (const row of raw.stats_extra_compact) {
        if (!Array.isArray(row) || row.length < 2) continue;
        addStatEntry('', false, row[0], row[1], row[2]);
      }
    }

    // When loaded from full poe2_trilingual_dict.json, also index CSD stats & reduced/less variants
    if (Array.isArray(raw.stats)) {
      for (const st of raw.stats) {
        if (!st) continue;
        if (st.en && (st.zh_cn || st.zh_tw) && !st.en.includes('\n')) {
          addStatEntry('', false, st.en, st.zh_cn, st.zh_tw);
        }
        if (Array.isArray(st.variants)) {
          for (const v of st.variants) {
            if (v && v.en && (v.zh_cn || v.zh_tw) && !v.en.includes('\n')) {
              addStatEntry('', false, v.en, v.zh_cn, v.zh_tw);
            }
          }
        }
      }
    }
  }

  public get termCount(): number {
    return this.exactEnMap.size + this.statNormEnMap.size;
  }

  public getMissingTermsSnapshot(): string[] {
    return Array.from(this.missingCollected);
  }

  public clearMissingTerms(): void {
    this.missingCollected.clear();
  }

  private isDebugMissingActive(): boolean {
    if (this.debugCollectMissing) return true;
    try {
      return Boolean((globalThis as Record<string, unknown>).__POE2_I18N_DEBUG__);
    } catch {
      return false;
    }
  }

  private recordMissing(kind: 'affix' | 'ui', raw: string): void {
    if (!this.isDebugMissingActive()) return;
    const text = raw.replace(RE_SPACES, ' ').trim();
    if (!text || text.length < 2 || text.length > 220) return;
    if (!RE_HAS_LATIN.test(text) || RE_HAS_CJK.test(text)) return;
    const dedupKey = `${kind}:${text.toLowerCase()}`;
    if (this.missingCollected.has(dedupKey)) return;
    this.missingCollected.add(dedupKey);
    try {
      console.debug(`[POE2 汉化 · 漏词采集][${kind}] ${text}`);
    } catch {
      // ignore console errors
    }
  }

  private lookupExactEntry(raw: string): DictTermEntry | undefined {
    const key = raw.replace(RE_SPACES, ' ').trim().toLowerCase();
    if (!key) return undefined;
    const hit = this.exactEnMap.get(key);
    if (hit) return hit;
    const uiHit = POE_NINJA_UI_GLOSSARY.get(key);
    if (uiHit) {
      return { en: raw.trim(), zh_cn: uiHit.zh_cn, zh_tw: uiHit.zh_tw, category: 'ui' };
    }
    return undefined;
  }

  private formatValue(en: string, zhCn: string, zhTw: string, mode: TranslationMode): string {
    if (mode === 'zh_tw') return zhTw;
    if (mode === 'bilingual') return `${zhCn} / ${en}`;
    return zhCn;
  }

  private formatOutput(en: string, entry: DictTermEntry, mode: TranslationMode): string {
    return this.formatValue(en, entry.zh_cn, entry.zh_tw, mode);
  }

  /**
   * L1: Full-line affix template lookup (normalizes numbers, signs & ranges to `#` / `#-#`).
   */
  public translateStatLine(trimmed: string, mode: TranslationMode): string | null {
    if (!trimmed || mode === 'en') return null;
    const { key, nums, qualifier } = normalizeStatForLookup(trimmed);
    if (!key) return null;

    let stat = this.statNormEnMap.get(key);
    if (!stat && key.includes('#-#')) {
      stat = this.statNormEnMap.get(key.replace(/#-#/g, '# to #'));
    }
    if (!stat && key.includes('# to #')) {
      stat = this.statNormEnMap.get(key.replace(/# to #/g, '#-#'));
    }
    if (!stat) return null;

    const targetTpl = mode === 'zh_tw' ? stat.zh_tw : stat.zh_cn;
    let filled = fillStatTemplate(targetTpl, nums);
    if (qualifier) {
      const qMap = mode === 'zh_tw' ? QUALIFIER_ZH_TW : QUALIFIER_ZH_CN;
      const qLabel = qMap[qualifier];
      if (qLabel) filled = `${filled} (${qLabel})`;
    }
    if (mode === 'bilingual') {
      return `${filled} / ${trimmed}`;
    }
    return filled;
  }

  private translateLeagueName(rawLeague: string, mode: TranslationMode): string | null {
    const clean = rawLeague.replace(RE_SPACES, ' ').trim();
    if (!clean) return null;
    const direct = this.lookupExactEntry(clean);
    if (direct) return mode === 'zh_tw' ? direct.zh_tw : direct.zh_cn;

    // Handle Hardcore / Solo Self-Found / SSF / HC prefixes
    const prefixRules: Array<[RegExp, string, string]> = [
      [/^hardcore\s+solo\s+self-found\s+(.+)$/i, '专家独狼 ', '專家自力 '],
      [/^hc\s+ssf\s+(.+)$/i, '专家独狼 ', '專家自力 '],
      [/^hardcore\s+ssf\s+(.+)$/i, '专家独狼 ', '專家自力 '],
      [/^solo\s+self-found\s+(.+)$/i, '独狼 ', '自力 '],
      [/^ssf\s+(.+)$/i, '独狼 ', '自力 '],
      [/^hardcore\s+(.+)$/i, '专家 ', '專家 '],
      [/^hc\s+(.+)$/i, '专家 ', '專家 '],
    ];
    for (const [re, cnPre, twPre] of prefixRules) {
      const m = clean.match(re);
      if (m) {
        const inner = this.translateLeagueName(m[1], mode);
        if (inner) return (mode === 'zh_tw' ? twPre : cnPre) + inner;
      }
    }
    return null;
  }

  private translateRequiresBody(body: string, mode: TranslationMode): string | null {
    const parts = body
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;
    let matchedAny = false;
    const outParts = parts.map((part) => {
      const mLvl = part.match(/^level\s+(\d+)$/i);
      if (mLvl) {
        matchedAny = true;
        return mode === 'zh_tw' ? `等級 ${mLvl[1]}` : `等级 ${mLvl[1]}`;
      }
      const mAttr = part.match(/^(\d+)\s+([a-z]+)$/i);
      if (mAttr) {
        const attr = ATTRIBUTE_CN_MAP.get(mAttr[2].toLowerCase());
        if (attr) {
          matchedAny = true;
          return `${mAttr[1]} ${mode === 'zh_tw' ? attr.zh_tw : attr.zh_cn}`;
        }
      }
      const mClass = part.match(/^class\s+(.+)$/i);
      if (mClass) {
        const clsHit = this.lookupExactEntry(mClass[1]);
        if (clsHit) {
          matchedAny = true;
          return `${mode === 'zh_tw' ? '職業' : '职业'} ${mode === 'zh_tw' ? clsHit.zh_tw : clsHit.zh_cn}`;
        }
      }
      const exact = this.lookupExactEntry(part);
      if (exact) {
        matchedAny = true;
        return mode === 'zh_tw' ? exact.zh_tw : exact.zh_cn;
      }
      return part;
    });
    return matchedAny ? outParts.join(', ') : null;
  }

  /**
   * L2: Parameterized compound sentence regex layer.
   */
  public translateCompoundLine(trimmed: string, mode: TranslationMode): string | null {
    if (!trimmed || mode === 'en') return null;

    // 1. `Level 98 Acolyte of Chayula`
    const mLvlCls = trimmed.match(RE_L2_LEVEL_CLASS);
    if (mLvlCls) {
      const lvl = mLvlCls[1];
      const clsRaw = mLvlCls[2].trim();
      const clsHit = this.lookupExactEntry(clsRaw);
      if (clsHit) {
        const cn = `等级 ${lvl} ${clsHit.zh_cn}`;
        const tw = `等級 ${lvl} ${clsHit.zh_tw}`;
        return this.formatValue(trimmed, cn, tw, mode);
      }
    }

    // 2. `CONQUERORS OF WRAECLAST LEAGUE`
    const mLeague = trimmed.match(RE_L2_LEAGUE);
    if (mLeague) {
      const leagueCn = this.translateLeagueName(mLeague[1], 'zh_cn');
      const leagueTw = this.translateLeagueName(mLeague[1], 'zh_tw');
      if (leagueCn && leagueTw) {
        return this.formatValue(trimmed, `${leagueCn} 赛季`, `${leagueTw} 聯盟`, mode);
      }
    }

    // 3. `Item Level: 80`
    const mIlvl = trimmed.match(RE_L2_ITEM_LEVEL);
    if (mIlvl) {
      return this.formatValue(trimmed, `物品等级: ${mIlvl[1]}`, `物品等級: ${mIlvl[1]}`, mode);
    }

    // 4. `Requires: Level 80, 115 Intelligence`
    const mReq = trimmed.match(RE_L2_REQUIRES);
    if (mReq) {
      const cnBody = this.translateRequiresBody(mReq[1], 'zh_cn');
      const twBody = this.translateRequiresBody(mReq[1], 'zh_tw');
      if (cnBody && twBody) {
        return this.formatValue(trimmed, `需求: ${cnBody}`, `需求: ${twBody}`, mode);
      }
    }

    // 5. `Source: Core Drop Pool`
    const mSrc = trimmed.match(RE_L2_SOURCE);
    if (mSrc) {
      const segments = mSrc[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      let anyHit = false;
      const cnSegs = segments.map((seg) => {
        const hit = this.lookupExactEntry(seg);
        if (hit) {
          anyHit = true;
          return hit.zh_cn;
        }
        return seg;
      });
      const twSegs = segments.map((seg) => {
        const hit = this.lookupExactEntry(seg);
        return hit ? hit.zh_tw : seg;
      });
      if (anyHit) {
        return this.formatValue(trimmed, `来源: ${cnSegs.join(', ')}`, `來源: ${twSegs.join(', ')}`, mode);
      }
    }

    // 6. `Allocates <Passive>`
    const mAlloc = trimmed.match(RE_L2_ALLOCATES);
    if (mAlloc) {
      const hit = this.lookupExactEntry(mAlloc[1]);
      if (hit) {
        return this.formatValue(trimmed, `配置 ${hit.zh_cn}`, `配置 ${hit.zh_tw}`, mode);
      }
    }

    // 7. `Grants Skill: Level 20 Ice Shot` / `Grants Skill: Blink`
    const mGrant = trimmed.match(RE_L2_GRANTS_SKILL);
    if (mGrant) {
      const hit = this.lookupExactEntry(mGrant[2]);
      if (hit) {
        const lvlCn = mGrant[1] ? `等级 ${mGrant[1]} ` : '';
        const lvlTw = mGrant[1] ? `等級 ${mGrant[1]} ` : '';
        return this.formatValue(trimmed, `赋予技能: ${lvlCn}${hit.zh_cn}`, `賦予技能: ${lvlTw}${hit.zh_tw}`, mode);
      }
    }

    // 8. `Waystone Tier: 15` / `Area Level: 80`
    const mWs = trimmed.match(RE_L2_WAYSTONE_TIER);
    if (mWs) {
      return this.formatValue(trimmed, `引路石阶位: ${mWs[1]}`, `換界石階級: ${mWs[1]}`, mode);
    }
    const mArea = trimmed.match(RE_L2_AREA_LEVEL);
    if (mArea) {
      return this.formatValue(trimmed, `区域等级: ${mArea[1]}`, `區域等級: ${mArea[1]}`, mode);
    }

    // 9. Item property `Key: Value` lines (`Quality: +20%`, `Energy Shield: 412`, etc.)
    const mKv = trimmed.match(RE_L2_KV_LINE);
    if (mKv) {
      const keyHit = this.lookupExactEntry(mKv[1]);
      if (keyHit) {
        const valRaw = mKv[2].trim();
        const valHit = this.lookupExactEntry(valRaw);
        const valCn = valHit ? valHit.zh_cn : valRaw;
        const valTw = valHit ? valHit.zh_tw : valRaw;
        return this.formatValue(trimmed, `${keyHit.zh_cn}: ${valCn}`, `${keyHit.zh_tw}: ${valTw}`, mode);
      }
    }

    return null;
  }

  /**
   * Full 3-layer translation for a single string:
   * L1 (stat template) -> L2 (compound sentence regex) -> L3 (case-insensitive UI / entity dict).
   */
  public translateText(rawText: string, mode: TranslationMode): string {
    if (!rawText || mode === 'en') return rawText;
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.length > 280) return rawText;

    const idx = rawText.indexOf(trimmed);
    const lead = rawText.slice(0, idx);
    const trail = rawText.slice(idx + trimmed.length);

    // L1: Full-line affix template (only when it looks like a numeric/stat template or exact stat)
    const statHit = this.translateStatLine(trimmed, mode);
    if (statHit !== null) {
      return lead + statHit + trail;
    }

    // L2: Parameterized compound sentence regex
    const compoundHit = this.translateCompoundLine(trimmed, mode);
    if (compoundHit !== null) {
      return lead + compoundHit + trail;
    }

    // L3: Case-insensitive static UI / entity dictionary
    const exact = this.lookupExactEntry(trimmed);
    if (exact) {
      return lead + this.formatOutput(trimmed, exact, mode) + trail;
    }

    return rawText;
  }

  /**
   * Search across Simplified CN, Traditional TW, EN, and Pinyin initials.
   * Used by Trade2 Chinese search input mapping.
   */
  public search(query: string, limit = 12, categories?: Array<DictTermEntry['category']>): SearchCandidate[] {
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    const catSet = categories ? new Set(categories) : null;
    const scored: SearchCandidate[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < this.searchableEntries.length; i++) {
      const e = this.searchableEntries[i];
      if (catSet && !catSet.has(e.category)) continue;
      let score = 0;
      if (e.cnLower === q || e.twLower === q || e.enLower === q) score = 100;
      else if (/^[a-z0-9]+$/.test(q) && q.length >= 2 && e.pinyin === q) score = 92;
      else if (e.cnLower.startsWith(q) || e.twLower.startsWith(q) || e.enLower.startsWith(q)) score = 85;
      else if (/^[a-z0-9]+$/.test(q) && q.length >= 2 && e.pinyin.startsWith(q)) score = 75;
      else if (e.cnLower.includes(q) || e.twLower.includes(q)) score = 70;
      else if (e.enLower.includes(q)) score = 60;
      else if (/^[a-z0-9]+$/.test(q) && q.length >= 2 && e.pinyin.includes(q)) score = 50;
      if (score <= 0) continue;

      const dedupKey = `${e.category}:${e.enLower}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      scored.push({
        en: e.en,
        zh_cn: e.zh_cn,
        zh_tw: e.zh_tw,
        category: e.category,
        extraId: e.extraId,
        score,
      });
    }

    scored.sort((a, b) => b.score - a.score || a.en.length - b.en.length);
    return scored.slice(0, limit);
  }

  public isExcludedElement(el: Element | null): boolean {
    let cur: Element | null = el;
    while (cur) {
      const tag = cur.tagName;
      if (EXCLUDED_TAGS.has(tag)) return true;
      if (this.skipFormsAndCode && FORM_EXCLUDED_TAGS.has(tag)) return true;
      const ce = cur.getAttribute('contenteditable');
      if (ce === 'true' || ce === '') return true;
      if (cur.hasAttribute('data-poe2-no-i18n') || cur.id === 'poe2-trade2-cn-dropdown') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  private getOriginalForTextNode(node: Text): string {
    const curVal = node.nodeValue || '';
    const state = this.textNodeState.get(node);
    if (state && curVal === state.written) {
      return state.orig;
    }
    return curVal;
  }

  private writeTextNode(node: Text, orig: string, next: string, mode: TranslationMode): boolean {
    this.textNodeState.set(node, { orig, written: next, mode });
    if (node.nodeValue !== next) {
      node.nodeValue = next;
      return true;
    }
    return false;
  }

  private restoreContainer(el: Element, prev: ContainerState): number {
    let changed = 0;
    for (const node of prev.nodes) {
      const st = this.textNodeState.get(node);
      if (st && node.nodeValue === st.written) {
        if (node.nodeValue !== st.orig) {
          node.nodeValue = st.orig;
          changed++;
        }
        this.textNodeState.set(node, { orig: st.orig, written: st.orig, mode: 'en' });
      }
    }
    for (const h of prev.hiddenEls) {
      h.classList.remove(CLASS_EMPTY_INLINE);
    }
    if (prev.mergedEl) {
      prev.mergedEl.classList.remove(CLASS_MERGED_INLINE);
    }
    this.containerState.delete(el);
    return changed;
  }

  private hasBlockOrBreakDescendant(el: Element): boolean {
    const stack: Element[] = [];
    for (let i = 0; i < el.children.length; i++) {
      stack.push(el.children[i]);
    }
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (BLOCK_OR_BREAK_TAGS.has(cur.tagName)) return true;
      if (EXCLUDED_TAGS.has(cur.tagName) && cur.tagName !== 'SVG') return true;
      for (let i = 0; i < cur.children.length; i++) {
        stack.push(cur.children[i]);
      }
    }
    return false;
  }

  private collectContainerTextNodes(el: Element): Text[] {
    const out: Text[] = [];
    const walk = (parent: Node) => {
      for (let child = parent.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          out.push(child as Text);
        } else if (child.nodeType === 1) {
          const cel = child as Element;
          if (EXCLUDED_TAGS.has(cel.tagName) || cel.hasAttribute('data-poe2-no-i18n')) continue;
          if (this.skipFormsAndCode && FORM_EXCLUDED_TAGS.has(cel.tagName)) continue;
          walk(cel);
        }
      }
    };
    walk(el);
    return out;
  }

  private hasDirectNonWhitespaceText(el: Element): boolean {
    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const orig = this.getOriginalForTextNode(child as Text);
        if (orig.trim().length > 0) return true;
      }
    }
    return false;
  }

  private isInlineSentenceCandidate(el: Element): boolean {
    if (STRUCTURAL_NON_SENTENCE_TAGS.has(el.tagName)) return false;
    if (this.isExcludedElement(el)) return false;
    if (el.children.length === 0) return false;
    if (this.hasBlockOrBreakDescendant(el)) return false;

    const hasDirectText = this.hasDirectNonWhitespaceText(el);
    // Avoid treating a link/button toolbar (`<div><a>Economy</a><a>Builds</a></div>`) as one sentence.
    if (!hasDirectText) {
      let interactiveChildCount = 0;
      for (let i = 0; i < el.children.length; i++) {
        const tag = el.children[i].tagName;
        if (tag === 'A' || tag === 'BUTTON') interactiveChildCount++;
      }
      if (interactiveChildCount >= 2) return false;
    }
    return true;
  }

  /**
   * Determines whether an unmatched inline-mixed container is a single prose/affix sentence
   * (which MUST be locked against partial keyword translation to prevent half-CN/half-EN)
   * vs. a flex key-value row like `<div><span>Evade chance</span><span>75%</span></div>`.
   */
  private shouldLockAgainstFragmentation(el: Element, fullOriginal: string): boolean {
    const trimmed = fullOriginal.replace(RE_SPACES, ' ').trim();
    if (!trimmed || !RE_HAS_LATIN.test(trimmed)) return false;

    // Any direct text mixed with inline keyword tags (e.g. `42% unknown <span>Energy Shield</span>`
    // or `<span>Remnants</span> you create do something unknown`) is a single sentence!
    if (this.hasDirectNonWhitespaceText(el)) {
      let hasTextInlineChild = false;
      for (let i = 0; i < el.children.length; i++) {
        const c = el.children[i];
        if (MEDIA_OR_CONTROL_TAGS.has(c.tagName)) continue;
        const cNodes = this.collectContainerTextNodes(c);
        if (cNodes.some((n) => this.getOriginalForTextNode(n).trim().length > 0)) {
          hasTextInlineChild = true;
          break;
        }
      }
      if (hasTextInlineChild) return true;
    }

    // Multiple adjacent inline spans forming a sentence (`<span>Remnants</span><span> you create ...</span>`)
    const textChildren: string[] = [];
    for (let i = 0; i < el.children.length; i++) {
      const c = el.children[i];
      if (MEDIA_OR_CONTROL_TAGS.has(c.tagName)) continue;
      const piece = this.collectContainerTextNodes(c)
        .map((n) => this.getOriginalForTextNode(n))
        .join('');
      if (piece.trim().length > 0) textChildren.push(piece);
    }
    if (textChildren.length >= 2) {
      const hasEdgeJoinSpace = textChildren.some((s) => /^\s|\s$/.test(s));
      if (hasEdgeJoinSpace && RE_SENTENCE_CONNECTOR.test(trimmed)) return true;
    }
    return false;
  }

  private containsMediaOrControl(el: Element): boolean {
    if (MEDIA_OR_CONTROL_TAGS.has(el.tagName)) return true;
    for (let i = 0; i < el.children.length; i++) {
      if (this.containsMediaOrControl(el.children[i])) return true;
    }
    return false;
  }

  /**
   * Evaluate one inline-sentence container via strict L1 -> L2 -> L3 priority.
   * Returns `{ handled, changed }` where `handled === true` means descendants MUST NOT be visited individually.
   */
  private processInlineContainer(
    el: Element,
    mode: TranslationMode,
    forceReapply: boolean,
  ): { handled: boolean; changed: number } {
    const prev = this.containerState.get(el);
    const nodes = this.collectContainerTextNodes(el);
    if (nodes.length === 0) {
      if (prev) this.restoreContainer(el, prev);
      return { handled: false, changed: 0 };
    }

    // Fast-path idempotency check: if container was already translated in this mode
    // and every tracked TextNode still holds our exact written string (and node list unchanged), skip with 0 writes!
    if (
      !forceReapply &&
      prev &&
      prev.mode === mode &&
      prev.nodes.length === nodes.length &&
      prev.nodes.every((n, i) => {
        if (n !== nodes[i]) return false;
        const st = this.textNodeState.get(n);
        return Boolean(st && n.nodeValue === st.written);
      })
    ) {
      return { handled: true, changed: 0 };
    }

    // Reconstruct true original per-node strings (accurately handling React VDOM partial updates)
    const origPieces = nodes.map((n) => this.getOriginalForTextNode(n));
    const fullOriginal = origPieces.join('');
    const trimmed = fullOriginal.trim();

    if (mode === 'en') {
      const restored = prev ? this.restoreContainer(el, prev) : 0;
      return { handled: prev != null, changed: restored };
    }

    if (!trimmed || trimmed.length > 280) {
      if (prev) this.restoreContainer(el, prev);
      return { handled: false, changed: 0 };
    }

    // Normalize whitespace inside joined inline pieces while preserving leading/trailing edge whitespace
    const normalizedJoined = fullOriginal.replace(/\s+/g, ' ');
    const leadWsMatch = fullOriginal.match(/^\s*/);
    const trailWsMatch = fullOriginal.match(/\s*$/);
    const leadWs = leadWsMatch ? leadWsMatch[0] : '';
    const trailWs = trailWsMatch ? trailWsMatch[0] : '';
    const trimmedNorm = normalizedJoined.trim();

    // Strict 3-layer order: L1 (stat template) -> L2 (compound regex) -> L3 (static UI/entity)
    const translatedCore =
      this.translateStatLine(trimmedNorm, mode) ??
      this.translateCompoundLine(trimmedNorm, mode) ??
      (() => {
        const hit = this.lookupExactEntry(trimmedNorm);
        return hit ? this.formatOutput(trimmedNorm, hit, mode) : null;
      })();

    if (translatedCore === null) {
      // Did not match full line: restore any stale prior container writeback FIRST!
      let changed = prev ? this.restoreContainer(el, prev) : 0;
      if (this.shouldLockAgainstFragmentation(el, normalizedJoined)) {
        // Anti-fragmentation guard: keep entire line intact English, never translate inner keyword spans!
        this.recordMissing('affix', trimmedNorm);
        return { handled: true, changed };
      }
      return { handled: false, changed };
    }

    const translated = leadWs + translatedCore + trailWs;

    // Pick React-safe host TextNode (never inserts/removes any DOM node!):
    // Prefer first direct child TextNode with non-empty text (or first direct TextNode when direct text exists),
    // otherwise fall back to first descendant TextNode with non-empty text.
    let hostNode: Text | null = null;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].parentNode === el && origPieces[i].trim().length > 0) {
        hostNode = nodes[i];
        break;
      }
    }
    if (!hostNode) {
      for (let i = 0; i < nodes.length; i++) {
        if (origPieces[i].trim().length > 0) {
          hostNode = nodes[i];
          break;
        }
      }
    }
    if (!hostNode) hostNode = nodes[0];

    // Clear previous helper classes cleanly before re-applying
    if (prev) {
      for (const h of prev.hiddenEls) h.classList.remove(CLASS_EMPTY_INLINE);
      if (prev.mergedEl) prev.mergedEl.classList.remove(CLASS_MERGED_INLINE);
    }

    let changed = 0;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const nextVal = n === hostNode ? translated : '';
      if (this.writeTextNode(n, origPieces[i], nextVal, mode)) {
        changed++;
      }
    }

    // Style neutralization if hostNode lives inside an inline child tag (e.g. dotted keyword span)
    let mergedEl: Element | null = null;
    if (hostNode.parentElement && hostNode.parentElement !== el) {
      mergedEl = hostNode.parentElement;
      mergedEl.classList.add(CLASS_MERGED_INLINE);
    }

    // Hide now-empty inline child elements via CSS class (never removeChild — 100% React unmount safe!)
    const hiddenEls: Element[] = [];
    const markEmptyInlines = (parent: Element) => {
      for (let i = 0; i < parent.children.length; i++) {
        const child = parent.children[i];
        if (!INLINE_HIDEABLE_TAGS.has(child.tagName)) continue;
        if (child.contains(hostNode)) {
          markEmptyInlines(child);
          continue;
        }
        if (this.containsMediaOrControl(child)) continue;
        if ((child.textContent || '').length === 0) {
          child.classList.add(CLASS_EMPTY_INLINE);
          hiddenEls.push(child);
        }
      }
    };
    markEmptyInlines(el);

    if (el.ownerDocument) {
      ensureInlineStyle(el.ownerDocument);
    }

    this.containerState.set(el, {
      hostNode,
      nodes,
      hiddenEls,
      mergedEl,
      translated,
      mode,
    });

    return { handled: true, changed };
  }

  public translateSubtree(root: Node, mode: TranslationMode, forceReapply = false): number {
    if (!root) return 0;
    const doc = root.ownerDocument || (root as Document);
    if (!doc || typeof doc.createTreeWalker !== 'function') return 0;

    if (mode !== 'en') {
      ensureInlineStyle(doc);
    }

    let translatedCount = 0;
    const lockedSubtrees = new Set<Element>();

    const isInsideLocked = (el: Element | null): boolean => {
      let cur = el;
      while (cur) {
        if (lockedSubtrees.has(cur)) return true;
        if (cur === root) break;
        cur = cur.parentElement;
      }
      return false;
    };

    // Pass 1: Line-level inline-mixed container evaluation (L1 -> L2 -> L3 + anti-fragmentation lock)
    const inspectElement = (el: Element) => {
      if (lockedSubtrees.has(el) || isInsideLocked(el.parentElement)) return;
      if (!this.isInlineSentenceCandidate(el)) return;
      const res = this.processInlineContainer(el, mode, forceReapply);
      translatedCount += res.changed;
      if (res.handled) {
        lockedSubtrees.add(el);
      }
    };

    if (root.nodeType === 1) {
      inspectElement(root as Element);
    }
    const elWalker = doc.createTreeWalker(root, 1 /* NodeFilter.SHOW_ELEMENT */);
    let elNode: Node | null = elWalker.nextNode();
    while (elNode) {
      inspectElement(elNode as Element);
      elNode = elWalker.nextNode();
    }

    // Pass 2: Standalone TextNodes (outside locked L1/L2 containers)
    if (root.nodeType === 3) {
      translatedCount += this.processStandaloneTextNode(root as Text, mode, forceReapply);
      return translatedCount;
    }

    const textWalker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    let node: Node | null = textWalker.nextNode();
    while (node) {
      const textNode = node as Text;
      const parent = textNode.parentElement;
      if (!parent || isInsideLocked(parent) || this.isExcludedElement(parent)) {
        node = textWalker.nextNode();
        continue;
      }
      translatedCount += this.processStandaloneTextNode(textNode, mode, forceReapply);
      node = textWalker.nextNode();
    }
    return translatedCount;
  }

  private processStandaloneTextNode(textNode: Text, mode: TranslationMode, forceReapply: boolean): number {
    const curVal = textNode.nodeValue || '';
    const state = this.textNodeState.get(textNode);

    if (!forceReapply && state && state.mode === mode && curVal === state.written) {
      return 0;
    }

    const orig = state && curVal === state.written ? state.orig : curVal;
    const next = mode === 'en' ? orig : this.translateText(orig, mode);

    if (mode !== 'en' && next === orig && orig.trim().length >= 2) {
      this.recordMissing('ui', orig);
    }

    if (this.writeTextNode(textNode, orig, next, mode)) {
      return 1;
    }
    return 0;
  }

  private findClosestCandidateAncestor(node: Node, root: Node): Node {
    let cur: Node | null = node.nodeType === 3 ? node.parentElement : node;
    let best: Node = node;
    while (cur && cur !== root && cur.nodeType === 1) {
      const el = cur as Element;
      if (this.isInlineSentenceCandidate(el) || this.containerState.has(el)) {
        best = el;
      }
      if (BLOCK_OR_BREAK_TAGS.has(el.tagName)) {
        break;
      }
      cur = el.parentElement;
    }
    return best;
  }

  public attachObserver(root: Node, getMode: () => TranslationMode): () => void {
    const pendingRoots = new Set<Node>();
    let scheduled = false;
    let rafId: number | null = null;
    let disposed = false;
    let isApplying = false;

    const win = root.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const ObserverCtor =
      (win as (Window & typeof globalThis) | null)?.MutationObserver || globalThis.MutationObserver;
    if (!ObserverCtor) {
      this.translateSubtree(root, getMode(), false);
      return () => {};
    }

    let observer: MutationObserver | null = null;

    const flush = () => {
      scheduled = false;
      rafId = null;
      if (disposed || pendingRoots.size === 0) return;

      const batch = Array.from(pendingRoots);
      pendingRoots.clear();

      const mode = getMode();
      isApplying = true;
      try {
        for (const target of batch) {
          if (!target.isConnected) continue;
          this.translateSubtree(target, mode, false);
        }
      } finally {
        // Drain any synchronous mutation records generated by our own writes to prevent observer feedback loops!
        if (observer) {
          try {
            observer.takeRecords();
          } catch {
            // ignore
          }
        }
        isApplying = false;
      }
    };

    const scheduleFlush = () => {
      if (scheduled || disposed) return;
      scheduled = true;
      const canUseRaf =
        win &&
        typeof win.requestAnimationFrame === 'function' &&
        root.ownerDocument?.visibilityState !== 'hidden';
      if (canUseRaf) {
        rafId = win.requestAnimationFrame(flush);
      } else {
        queueMicrotask(flush);
      }
    };

    const queueNode = (node: Node) => {
      if (!node || !node.isConnected) return;
      if (node.nodeType === 1 && (node as Element).id === INLINE_STYLE_ID) return;
      const target = this.findClosestCandidateAncestor(node, root);
      pendingRoots.add(target);
      scheduleFlush();
    };

    // Initial full scan (guarded against observer recursion)
    isApplying = true;
    try {
      this.translateSubtree(root, getMode(), false);
    } finally {
      isApplying = false;
    }

    observer = new ObserverCtor((mutations) => {
      if (isApplying || disposed) return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          if (m.target) queueNode(m.target);
        } else if (m.type === 'childList') {
          if (m.target && m.target.nodeType === 1 && m.target !== root) {
            queueNode(m.target);
          }
          for (const added of m.addedNodes) {
            if (added.nodeType === 1 || added.nodeType === 3) {
              queueNode(added);
            }
          }
        }
      }
    });

    observer.observe(root, { childList: true, subtree: true, characterData: true });

    return () => {
      disposed = true;
      observer?.disconnect();
      if (rafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
      }
      pendingRoots.clear();
    };
  }
}
