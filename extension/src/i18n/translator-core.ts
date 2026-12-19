/**
 * Clean-room Unified Single-Engine Trilingual i18n Core for POE2 All-in-One Extension.
 * - Consumes `data/poe2_trilingual_dict.json` (1.0.0.5.3 fused CN / official TW / EN)
 * - Supports 4 modes: 'zh_cn' | 'zh_tw' | 'en' | 'bilingual'
 * - Incremental MutationObserver + WeakSet + WeakMap (preserves original text for lossless mode switching)
 * - Strictly skips INPUT, TEXTAREA, [contenteditable], CODE, PRE, SCRIPT, STYLE, and PoeXD Shadow hosts
 * - Provides Chinese / Traditional / Pinyin-initial fuzzy search & Trade2 input mapping
 */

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
  sites: Record<SiteId, SiteConfig>;
}

export const DEFAULT_UNIFIED_I18N_SETTINGS: UnifiedI18nSettings = {
  trade2ChineseInput: true,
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

export interface DictTermEntry {
  en: string;
  zh_cn: string;
  zh_tw: string;
  category: 'base_item' | 'unique' | 'skill' | 'support' | 'passive' | 'keyword' | 'area' | 'stat';
  extraId?: string;
}

export interface TrilingualDictRaw {
  schema_version?: number;
  runtime_compact?: boolean;
  game_version?: string;
  buildid?: string;
  generated_at?: string;
  base_items?: Array<{ en?: string; zh_cn?: string; zh_tw?: string; metadata_path?: string; class?: string } | [string?, string?, string?, string?]>;
  uniques?: Array<{ en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  skills?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  supports?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  passives?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  keywords?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  world_areas?: Array<{ id?: string; en?: string; zh_cn?: string; zh_tw?: string } | [string?, string?, string?]>;
  trade_stats_index?: Record<string, { id?: string; en?: string; zh_cn?: string; zh_tw?: string; type?: string }>;
  /** Runtime schema v2 compact tuples: [sid, isExplicit(0|1), en, zh_cn?, zh_tw?] */
  trade_stats_compact?: Array<[string, number, string, string?, string?]>;
}

export interface SearchCandidate {
  en: string;
  zh_cn: string;
  zh_tw: string;
  category: DictTermEntry['category'];
  extraId?: string;
  score: number;
}

// Common Chinese character -> Pinyin initial lookup for popular PoE2 terms (clean-room minimal phonetic table)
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

const RE_NUM = /[+\-]?\d+(?:\.\d+)?/g;
const RE_SPACES = /\s+/g;

export function normalizeStatForLookup(text: string): { key: string; nums: string[] } {
  const nums: string[] = [];
  const replaced = text
    .trim()
    .replace(/\((?:implicit|enchant|rune|fractured|desecrated|augmented|crafted)\)\s*$/i, '')
    .replace(RE_NUM, (m) => {
      nums.push(m);
      return '#';
    })
    .replace(/\+#/g, '#')
    .replace(/-#/g, '#')
    .replace(RE_SPACES, ' ')
    .trim()
    .toLowerCase();
  return { key: replaced, nums };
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
  // P2 (V5): build guide / economy / filter / crafting ecosystem sites — only the PoE2 sections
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

export class UnifiedTranslatorEngine {
  public readonly meta: { gameVersion: string; buildId: string; generatedAt: string };
  private readonly exactEnMap = new Map<string, DictTermEntry>();
  private readonly statNormEnMap = new Map<string, DictTermEntry>();
  private readonly searchableEntries: Array<DictTermEntry & { enLower: string; cnLower: string; twLower: string; pinyin: string }> = [];
  private readonly processedNodes = new WeakSet<Node>();
  private readonly originalTextMap = new WeakMap<Text, string>();

  constructor(raw: TrilingualDictRaw) {
    this.meta = {
      gameVersion: raw.game_version || '1.0.0c',
      buildId: raw.buildid || '',
      generatedAt: raw.generated_at || '',
    };

    const addTerm = (en: string | undefined, zh_cn: string | undefined, zh_tw: string | undefined, category: DictTermEntry['category'], extraId?: string) => {
      const enTrim = (en || '').trim();
      const cnTrim = (zh_cn || '').trim();
      const twTrim = (zh_tw || '').trim();
      if (!enTrim || (!cnTrim && !twTrim)) return;
      const entry: DictTermEntry = { en: enTrim, zh_cn: cnTrim || twTrim, zh_tw: twTrim || cnTrim, category, extraId };
      const key = enTrim.toLowerCase();
      if (!this.exactEnMap.has(key)) {
        this.exactEnMap.set(key, entry);
      }
      this.searchableEntries.push({
        ...entry,
        enLower: key,
        cnLower: entry.zh_cn.toLowerCase(),
        twLower: entry.zh_tw.toLowerCase(),
        pinyin: toPinyinInitials(entry.zh_cn),
      });
    };

    // Runtime schema v2 compact tuples: positional arrays keep the runtime JSON under 3 MB.
    const tuple3 = (row: { en?: string; zh_cn?: string; zh_tw?: string; id?: string; metadata_path?: string } | [string?, string?, string?, string?] | undefined) => {
      if (!row) return { en: '', cn: '', tw: '', extra: '' };
      if (Array.isArray(row)) return { en: row[0] || '', cn: row[1] || '', tw: row[2] || '', extra: '' };
      return { en: row.en || '', cn: row.zh_cn || '', tw: row.zh_tw || '', extra: row.id || row.metadata_path || '' };
    };
    for (const rawRow of raw.uniques || []) {
      const t = tuple3(rawRow as never);
      addTerm(t.en, t.cn, t.tw, 'unique');
    }
    for (const rawRow of raw.base_items || []) {
      const row = rawRow as { en?: string; zh_cn?: string; zh_tw?: string; metadata_path?: string } | [string?, string?, string?, string?];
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

    const addStatEntry = (sid: string, explicit: boolean, enRaw: string | undefined, cnRaw: string | undefined, twRaw: string | undefined) => {
      if (!enRaw) return;
      const en = enRaw.trim();
      const zh_cn = (cnRaw || '').trim();
      const zh_tw = (twRaw || '').trim();
      if (!zh_cn && !zh_tw) return;
      const entry: DictTermEntry = { en, zh_cn: zh_cn || zh_tw, zh_tw: zh_tw || zh_cn, category: 'stat', extraId: sid };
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
  }

  public get termCount(): number {
    return this.exactEnMap.size + this.statNormEnMap.size;
  }

  public translateText(rawText: string, mode: TranslationMode): string {
    if (!rawText || mode === 'en') return rawText;
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.length > 260) return rawText;

    const lead = rawText.slice(0, rawText.indexOf(trimmed));
    const trail = rawText.slice(rawText.indexOf(trimmed) + trimmed.length);

    // 1. Exact item / unique / skill / passive / area lookup
    const exact = this.exactEnMap.get(trimmed.toLowerCase());
    if (exact) {
      return lead + this.formatOutput(exact.en, exact, mode) + trail;
    }

    // 2. Numeric stat template lookup
    const { key, nums } = normalizeStatForLookup(trimmed);
    const stat = this.statNormEnMap.get(key);
    if (stat) {
      const targetTpl = mode === 'zh_tw' ? stat.zh_tw : stat.zh_cn;
      let idx = 0;
      const filled = targetTpl.replace(/#/g, () => (idx < nums.length ? nums[idx++] : '#'));
      if (mode === 'bilingual') {
        return lead + `${filled} / ${trimmed}` + trail;
      }
      return lead + filled + trail;
    }

    return rawText;
  }

  private formatOutput(en: string, entry: DictTermEntry, mode: TranslationMode): string {
    if (mode === 'zh_tw') return entry.zh_tw;
    if (mode === 'bilingual') return `${entry.zh_cn} / ${en}`;
    return entry.zh_cn;
  }

  /**
   * Search across Simplified CN, Traditional TW, EN, and Pinyin initials.
   * Used by BOTH Trade2 Chinese search input mapping and poe.ninja fuzzy search!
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

  /**
   * P2 docs / filter / crafting sites are form-heavy and display user-authored filter code or craft plans.
   * When true, whole `<form>` subtrees and form controls are skipped so calculator inputs / filter editors /
   * code blocks are never rewritten, while static guide prose, item names and stats outside forms still translate.
   */
  public skipFormsAndCode = false;

  public isExcludedElement(el: Element | null): boolean {
    let cur: Element | null = el;
    while (cur) {
      const tag = cur.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'CODE' ||
        tag === 'PRE' ||
        tag === 'SCRIPT' ||
        tag === 'STYLE' ||
        tag === 'NOSCRIPT'
      ) {
        return true;
      }
      if (
        this.skipFormsAndCode &&
        (tag === 'FORM' || tag === 'SELECT' || tag === 'OPTION' || tag === 'OPTGROUP' || tag === 'BUTTON' || tag === 'DATALIST')
      ) {
        return true;
      }
      if (cur.getAttribute('contenteditable') === 'true' || cur.getAttribute('contenteditable') === '') {
        return true;
      }
      if (cur.hasAttribute('data-poe2-no-i18n') || cur.id === 'poe2-ninja-helper-panel' || cur.id === 'poe2-trade2-cn-dropdown') {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  public translateSubtree(root: Node, mode: TranslationMode, forceReapply = false): number {
    if (!root) return 0;
    const doc = root.ownerDocument || (root as Document);
    if (!doc || typeof doc.createTreeWalker !== 'function') return 0;

    let translatedCount = 0;
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    let node: Node | null = walker.nextNode();
    while (node) {
      const textNode = node as Text;
      const parent = textNode.parentElement;
      if (!parent || this.isExcludedElement(parent)) {
        node = walker.nextNode();
        continue;
      }
      if (!forceReapply && this.processedNodes.has(textNode)) {
        node = walker.nextNode();
        continue;
      }
      const orig = this.originalTextMap.has(textNode) ? this.originalTextMap.get(textNode)! : textNode.nodeValue || '';
      if (!this.originalTextMap.has(textNode)) {
        this.originalTextMap.set(textNode, orig);
      }
      const next = this.translateText(orig, mode);
      if (next !== textNode.nodeValue) {
        textNode.nodeValue = next;
        translatedCount++;
      }
      this.processedNodes.add(textNode);
      node = walker.nextNode();
    }
    return translatedCount;
  }

  public attachObserver(root: Node, getMode: () => TranslationMode): () => void {
    const pendingRoots = new Set<Node>();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      const mode = getMode();
      for (const node of pendingRoots) {
        this.translateSubtree(node, mode, false);
      }
      pendingRoots.clear();
    };

    const schedule = (node: Node) => {
      pendingRoots.add(node);
      if (timer === null) {
        timer = setTimeout(flush, 100);
      }
    };

    // Initial pass
    this.translateSubtree(root, getMode(), false);

    const ObserverCtor = (root.ownerDocument?.defaultView as Window & typeof globalThis)?.MutationObserver || globalThis.MutationObserver;
    if (!ObserverCtor) return () => {};

    const observer = new ObserverCtor((mutations) => {
      for (const m of mutations) {
        for (const added of m.addedNodes) {
          if (added.nodeType === 1 || added.nodeType === 3) {
            schedule(added);
          }
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (timer !== null) clearTimeout(timer);
      pendingRoots.clear();
    };
  }
}
