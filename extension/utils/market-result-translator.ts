/**
 * 市集漢化結果列 DOM 層（ADR-0012）。
 *
 * - 詞綴行（`[data-field="stat.<category>.stat_<hash>"]`）用遊戲寫法：先查 `mod-lines.json`，
 *   描述檔查不到的代碼再以市集寫法（中英 trade-stats）備援；若官網將同件物品的 `data-field`
 *   錯位（例如已培育瓦爾傳奇），先比對同物品其餘詞綴代碼（遊戲寫法優先於市集寫法），
 *   仍未命中才退回 `mod-lines.json` 句型表（不取 `extraModLines`，維持 ADR-0015），都查不到保留英文。
 *   沒有 stat 代碼的詞綴行（藥劑、寶石效果）以英文句型在所有遊戲寫法中比對。
 * - 物品名（標題列）查 `items.json`。
 * - 屬性行先整行比對句型模板（如 `Consumes {0} of {1} Charges on use`），再逐節點查標籤；
 *   寶石說明、旗標、DPS、價格標籤、賣家狀態與按鈕逐節點查標籤；刊登時間改成相對時間。
 *
 * 只改既有文字節點的內容、不增刪節點，Vue 的節點對應不受影響。官網重繪把文字換回英文時，
 * MutationObserver 會再翻一次。
 */
import { tradeTextTemplatePairs, translateModLine, type ModLinePairs } from './market-mod-lines';
import { modLineSkeleton, modTemplateSkeleton } from './pob-stat-matcher';
import { PAGE_GUIDE_MOCK_ATTR } from './trade-results-root';
import {
  SKILL_LINE_SELECTOR,
  skillTemplatePairs,
  splitSkillTranslation,
  translateSkillByLabels,
} from './market-skill-lines';
import {
  createLabelLookup,
  normalizeSpace,
  parseAffixTierKinds,
  translateAffixTierName,
  translateListedTime,
  translateMagicItemName,
  translateRareItemName,
  translateResultItemName,
  type AffixTierKind,
  type LabelTemplates,
  type MagicAffixNames,
  type NameParts,
  type RareNameParts,
  type TemplateMatch,
  type TextMap,
} from './market-result-labels';

type TradeStatTexts = Readonly<Record<string, string | readonly string[]>>;

export interface ResultTranslatorData {
  /** stat hash → [英文模板, 譯文模板]（mod-lines.json） */
  modLines: Readonly<Record<string, ModLinePairs>>;
  /** 無 stat 代碼詞綴與星團天賦說明的額外遊戲寫法（stat-text-items.json + stat-text-passives.json） */
  extraModLines?: Readonly<Record<string, ModLinePairs>>;
  /** 按需懶載入的技能寶石詞綴（stat-text-skills.json）；首次遇到無 data-field 且未命中的詞綴時才呼叫 */
  loadSkillModLines?: () => Promise<Readonly<Record<string, ModLinePairs>> | undefined>;
  /** 市集寫法備援：國際服英文與目標語系的 trade-stats（stat id → 文字） */
  tradeStats?: { en: TradeStatTexts; localized: TradeStatTexts };
  /** 英文物品名（小寫）→ 譯名 */
  items: TextMap;
  /** 英文天賦名（小寫）→ 譯名（星團珠寶底部天賦說明） */
  passives?: TextMap;
  /** 標籤（英文 → 譯文） */
  labels: TextMap;
  /** 帶 `{n}` 佔位符的句型（英文, 譯文） */
  templates?: LabelTemplates;
  /** 相對時間的輸出語系 */
  locale?: string;
  /** 傭兵名字的名與稱號 */
  names?: NameParts;
  /** 魔法物品前／後綴譯名 */
  affixes?: MagicAffixNames;
  /** 稀有物品隨機名稱前／後字譯名 */
  rareNames?: RareNameParts;
}

const STAT_SELECTOR = `[data-field^="stat."], ${SKILL_LINE_SELECTOR}`;
const HEADER_SELECTOR = '.item-popup__header-line, .gem-popup__header-line';
/** 整行先比對句型、再逐節點查標籤的行：屬性行與傭兵技能、輔助的每一段 */
const PROPERTY_SELECTOR = '.item-property, .item-mod--mercenary > div > span';
const MOD_SELECTOR = '.item-mod > span.lc:not([data-field]):not(.l):not(.r)';
/** 詞綴右側的官方前／後綴階級名稱（如 `Rhex's (≥16)`、`of the Troll (≥35)`） */
const MOD_TIER_SELECTOR = '.item-mod > span.lc.r';
const TIME_SELECTOR = '[data-field="indexed"] small';
/** 物品與技能寶石說明（PoE 2 內嵌 `<span class="keyword">` 時需先合併整句比對） */
const DESC_SELECTOR = [
  '.item-popup__desc-text',
  '.item-popup__sec-desc-text',
  '.gem-popup__desc-text',
  '.gem-popup__sec-desc-text',
].join(', ');
const LABEL_SELECTOR = [
  '.item-popup__mod--logbook',
  '.item-popup__content > div:not([class]) > .lc',
  '.gem-popup__content > div:not([class]) > .lc',
  '.gem-popup__primary-tag',
  '.gem-popup__tags',
  '.gem-popup__tab',
  '.itemPopupAdditional [data-field]',
  '.price-label',
  '.verifiedStatus',
  '.btns .status',
  '.btns button',
].join(', ');
/** 星團珠寶底部天賦說明（官方 notableProperties 渲染的無 class／style div，含天賦名 span 與 <br> 分隔的效果行） */
const NOTABLE_SELECTOR = '.item-popup__content > div:not([class]):not([style])';
/** 內部子元素重繪時須回溯整塊重比的目標選擇器 */
const RECHECK_PARENT_SELECTOR = [
  PROPERTY_SELECTOR,
  MOD_SELECTOR,
  MOD_TIER_SELECTOR,
  DESC_SELECTOR,
  NOTABLE_SELECTOR,
].join(', ');
const TARGET_SELECTOR = [
  STAT_SELECTOR,
  HEADER_SELECTOR,
  PROPERTY_SELECTOR,
  MOD_SELECTOR,
  MOD_TIER_SELECTOR,
  TIME_SELECTOR,
  DESC_SELECTOR,
  LABEL_SELECTOR,
  NOTABLE_SELECTOR,
].join(', ');
const OWN_NODE_SELECTOR = `[class*="poexd"], [${PAGE_GUIDE_MOCK_ATTR}]`;
/** 我們自己插入的節點（價格比較等）不翻譯 */
const SKIP_SELECTOR = `${STAT_SELECTOR}, ${OWN_NODE_SELECTOR}`;
const MOD_TIER_SUBTITLE_SELECTOR = `${MOD_TIER_SELECTOR}, ${MOD_TIER_SELECTOR} .d`;
const MOD_SUBTITLE_TARGET_SELECTOR = `${STAT_SELECTOR}, ${MOD_SELECTOR}, ${MOD_TIER_SUBTITLE_SELECTOR}`;
const MOD_MARKER_SELECTOR = '.lc.l, .lc.r';
export const RESULT_MOD_ENGLISH_SUBTITLE_CLASS = 'poexd-result-mod-en';
export const RESULT_MOD_TIER_ENGLISH_SUBTITLE_CLASS = `${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}--tier`;
const RESULT_MOD_ENGLISH_STYLE_ID = 'poexd-result-mod-en-style';
const RESULT_MOD_ENGLISH_STYLE_CSS = `
  .${RESULT_MOD_ENGLISH_SUBTITLE_CLASS} {
    display: block;
    font-size: 0.92em;
    line-height: 1.25;
    color: oklch(0.76 0.015 260 / 0.72);
    font-weight: 400;
    white-space: pre-line !important;
    margin-top: 1px;
    margin-bottom: 2px;
  }
  .${RESULT_MOD_TIER_ENGLISH_SUBTITLE_CLASS} {
    text-align: right;
    font-size: 0.88em;
    line-height: 1.15;
    margin-top: 0;
    margin-bottom: 0;
  }
`;
export const RESULT_MOD_TIER_ALIGN_STYLE_ID = 'poexd-result-mod-tier-align-style';
/**
 * 漢化後 `.s.lc` 與 `.lc.r` 含中文字元會觸發系統 CJK 後備字型（行盒較高、基線偏低），
 * 但純 ASCII 的 `.lc.l`（如 `S5 [21—25]`）仍停留在較矮的 `FontinSmallCaps` 並貼齊 top: 0。
 * 以零寬不可見的 CJK 字元作為行內 strut，讓 `.lc.l` 與 `.lc.r > .d` 共用相同的 CJK 行盒高度與基線，
 * 在精簡／沉浸／雙語副標與任意字體縮放、各作業系統下皆自然對齊。
 */
const RESULT_MOD_TIER_ALIGN_STYLE_CSS = `
  .item-mod > .lc.l::before,
  .item-mod > .lc.r > .d::before {
    content: "\\4e00" / "";
    display: inline-block;
    width: 0;
    overflow: clip;
    visibility: hidden;
    pointer-events: none;
  }
`;
/** `stat.<category>.<id>`；id 可能是 `stat_<hash>`、`stat_<hash>|<option>` 或技能代碼 */
const STAT_FIELD = /^stat\.([a-z_]+\.(\S+))$/;
const STAT_HASH = /^stat_(\d+)$/;
/** 只有標點與空白的節點（如「: 」），多節點詞綴以它切段 */
const SEPARATOR_NODE = /^[^\p{L}\p{N}]+$/u;
const LINE_BREAK = /\\n|\n/;

function isRootNode(node: Node): node is Element | Document | ShadowRoot {
  return (
    node instanceof Element ||
    node instanceof Document ||
    (typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot)
  );
}

/** 節點（含）到 root（含）之間是否有符合選擇器的祖先；root 外層不看 */
function hasAncestor(start: Element | null, root: Element, selector: string): boolean {
  for (let el = start; el && el !== root.parentElement; el = el.parentElement) {
    if (el.matches(selector)) return true;
  }
  return false;
}

const isInsideOwnNode = (target: Element, root: Element) =>
  hasAncestor(target, root, OWN_NODE_SELECTOR);
const isInsideKeyword = (node: Text, root: Element) =>
  hasAncestor(node.parentElement, root, '.keyword');
const isSkipped = (node: Text, root: Element) =>
  hasAncestor(node.parentElement, root, SKIP_SELECTOR);

const asList = (value: string | readonly string[] | undefined): readonly string[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : value;

function textNodesOf(element: Element, includeBlank = false): Text[] {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (includeBlank || (node as Text).data.trim()) nodes.push(node as Text);
  }
  return nodes;
}

/** 切出前後空白與中間正文；全空白回傳 null */
function splitPadding(text: string): readonly [string, string, string] | null {
  const match = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match || !match[2]) return null;
  return [match[1], match[2], match[3]];
}

/** 保留前後空白，只換中間的文字 */
function keepPadding(text: string, translate: (core: string) => string | null): string | null {
  const parts = splitPadding(text);
  if (!parts) return null;
  const translated = translate(parts[1]);
  return translated ? `${parts[0]}${translated}${parts[2]}` : null;
}

/** 標題只有一行（普通、魔法、寶石、通貨、未鑑定）；稀有、傳奇的第一行是名稱、第二行才是基底 */
function isSingleLineHeader(line: Element): boolean {
  const parent = line.parentElement;
  if (!parent) return true;
  return Array.from(parent.children).filter((el) => el.matches(HEADER_SELECTOR)).length === 1;
}

/** 魔法物品標題列（排除普通、傳奇、寶石等單行標題，避免誤拆 Superior／Vaal 等字） */
function isMagicHeaderLine(line: Element): boolean {
  return Boolean(line.closest('.item-popup__header--magic, .item-popup--magic'));
}

/** 稀有物品雙行標題的第一行（隨機名稱），不含傳奇與單行標題 */
function isRareFirstHeaderLine(line: Element): boolean {
  const parent = line.parentElement;
  if (!parent || !line.closest('.item-popup__header--rare, .item-popup--rare')) return false;
  const lines = Array.from(parent.children).filter((el) => el.matches(HEADER_SELECTOR));
  return lines.length >= 2 && lines[0] === line;
}

export interface ResultTranslatorOptions {
  /** 結果列詞綴在譯文下方以淡色副標顯示英文原文 */
  resultBilingual?: boolean;
}

export interface ResultTranslator {
  /** 翻譯 root 底下（含 root 本身）所有結果列節點 */
  translate(root: ParentNode): void;
  /** 監看 root 的新增與文字變更；回傳停止函式 */
  observe(root: Node): () => void;
  /** 即時切換結果列詞綴的英文原文副標 */
  setResultBilingual(enabled: boolean): void;
}

/** 官方 .lc.l / .lc.r 採 position: absolute 且未設 top，須把 block 副標插在它們之後才不會把 P/S 往下擠 */
function findSubtitleAnchor(element: Element, subtitle: Element): Element {
  let anchor = element;
  for (let next = element.nextElementSibling; next; next = next.nextElementSibling) {
    if (next === subtitle) continue;
    if (!next.matches(MOD_MARKER_SELECTOR)) break;
    anchor = next;
  }
  return anchor;
}

function ensureStyle(element: Element, styleId: string, cssText: string): void {
  const rootNode = element.getRootNode();
  const doc = element.ownerDocument;
  const isShadow = typeof ShadowRoot !== 'undefined' && rootNode instanceof ShadowRoot;
  if (isShadow ? rootNode.querySelector(`#${styleId}`) : doc.getElementById(styleId)) return;
  const style = doc.createElement('style');
  style.id = styleId;
  style.textContent = cssText;
  (isShadow ? rootNode : doc.head || doc.documentElement)?.appendChild(style);
}

function ensureTierAlignStyle(element: Element): void {
  ensureStyle(element, RESULT_MOD_TIER_ALIGN_STYLE_ID, RESULT_MOD_TIER_ALIGN_STYLE_CSS);
}

export function createResultTranslator(
  data: ResultTranslatorData,
  options: ResultTranslatorOptions = {},
): ResultTranslator {
  // 我們寫進去的譯文：節點內容仍等於它時代表已翻譯，不同時代表官網換回了英文
  const written = new WeakMap<Text, string>();
  // 已翻譯詞綴元素 → 英文原文，用於即時切換結果列中英並列副標
  const originalEnglish = new WeakMap<Element, string>();
  const subtitles = new WeakMap<Element, HTMLSpanElement>();
  // 我們寫入標題列的 title 英文提示：DOM 被官網重用為未翻譯名稱時用來清掉舊提示
  const headerTitles = new WeakMap<Element, string>();
  const observedRoots = new Set<WeakRef<Node>>();
  let resultBilingual = options.resultBilingual === true;
  const fallbackPairs = new Map<string, ModLinePairs>();
  const lookup = createLabelLookup(data.labels, data.templates, data.items, data.names);
  let modLinesSkeletonIndex: Map<string, Array<readonly [string, string]>> | null = null;
  let extraSkeletonIndex: Map<string, Array<readonly [string, string]>> | null = null;
  let maxMultilineSpan = 1;
  let skillModLinesState: 'idle' | 'loading' | 'loaded' = 'idle';
  let loadedSkillModLines: Readonly<Record<string, ModLinePairs>> | undefined;
  const pendingSkillElements = new Set<WeakRef<Element>>();

  const tradePairsFor = (statId: string): ModLinePairs => {
    if (!data.tradeStats) return [];
    let fallback = fallbackPairs.get(statId);
    if (!fallback) {
      const en = asList(data.tradeStats.en[statId]);
      const localized = asList(data.tradeStats.localized[statId]);
      fallback =
        en.length === localized.length
          ? en.flatMap((text, i) =>
              statId.startsWith('skill.')
                ? skillTemplatePairs(text, localized[i])
                : tradeTextTemplatePairs(text, localized[i]),
            )
          : [];
      fallbackPairs.set(statId, fallback);
    }
    return fallback;
  };

  const pairsFor = (statId: string, hash: string | undefined): ModLinePairs[] => {
    const lines = hash ? data.modLines[hash] : undefined;
    const fallback = tradePairsFor(statId);
    return [...(lines ? [lines] : []), ...(fallback.length ? [fallback] : [])];
  };

  const buildSentenceIndex = (
    sources: readonly Readonly<Record<string, ModLinePairs>>[],
  ): Map<string, Array<readonly [string, string]>> => {
    const index = new Map<string, Array<readonly [string, string]>>();
    const expanded: Array<readonly [string, string]> = [];
    const add = (pair: readonly [string, string]) => {
      const key = modTemplateSkeleton(pair[0]);
      if (!key) return;
      const bucket = index.get(key);
      if (bucket) bucket.push(pair);
      else index.set(key, [pair]);
    };
    for (const source of sources) {
      for (const pairs of Object.values(source)) {
        for (const pair of pairs) {
          add(pair);
          const englishLines = pair[0].split(LINE_BREAK);
          if (englishLines.length > maxMultilineSpan) maxMultilineSpan = englishLines.length;
          if (englishLines.length >= 2) {
            const localizedLines = pair[1].split(LINE_BREAK);
            if (englishLines.length === localizedLines.length) {
              englishLines.forEach((line, i) => expanded.push([line, localizedLines[i]] as const));
            }
          }
        }
      }
    }
    for (const pair of expanded) add(pair);
    return index;
  };

  /** 英文句型骨架（數值換成 #）索引：拆分 modLines 與 extra/skill 兩表，避免重複儲存 modLines */
  const ensureModLinesSkeletonIndex = () =>
    (modLinesSkeletonIndex ??= buildSentenceIndex([data.modLines]));

  const ensureExtraSkeletonIndex = () =>
    (extraSkeletonIndex ??= buildSentenceIndex([
      ...(data.extraModLines ? [data.extraModLines] : []),
      ...(loadedSkillModLines ? [loadedSkillModLines] : []),
    ]));

  const pairsForSentence = (english: string, modLinesOnly = false): ModLinePairs | undefined => {
    const key = modLineSkeleton(english);
    const primary = ensureModLinesSkeletonIndex().get(key);
    if (modLinesOnly) return primary;
    const extra = ensureExtraSkeletonIndex().get(key);
    if (!primary) return extra;
    return extra ? [...primary, ...extra] : primary;
  };

  /**
   * 物品名套句型（如異變傳奇 `Foulborn {0}` → `穢生 {0}`、品質／追憶 `Superior {0}` → `精良的 {0}`）。
   * 每個佔位值都要是查得到的物品名（先遞迴剝除內層樣板，再於魔法標題接受完整覆蓋的魔法物品名），避免被前綴詞 `Superior` 等搶先誤拆。
   */
  const translateNameTemplate = (name: string, allowMagic: boolean, depth = 0): string | null => {
    if (depth > 2) return null;
    const match = lookup.matchTemplate(name);
    if (!match) return null;
    const values = match.values.map(
      (value) =>
        data.items[value.toLowerCase()] ??
        translateNameTemplate(value, allowMagic, depth + 1) ??
        (allowMagic ? translateMagicItemName(value, data.items, data.affixes) : null),
    );
    if (values.some((value) => !value)) return null;
    return match.localizedLiterals
      .map((literal, i) =>
        i < match.localizedOrder.length ? literal + values[match.localizedOrder[i]] : literal,
      )
      .join('');
  };

  const isCurrent = (node: Text) => written.get(node) === node.data;

  const setText = (node: Text, text: string) => {
    if (node.data !== text) node.data = text;
    written.set(node, text);
  };

  const replace = (node: Text, compute: (english: string) => string | null) => {
    if (isCurrent(node)) return;
    const translated = compute(node.data);
    if (translated === null || translated === node.data) return;
    setText(node, translated);
  };

  /**
   * 合併 PoE 2 內嵌 `<span class="keyword">` 的連續標籤詞組（如 `<span class="keyword">Critical Hit</span> Chance`、
   * `<span class="keyword">Elemental</span> Damage`、`<span class="keyword">Block</span> chance`），
   * 先整段比對模板／完整標籤再交回逐節點翻譯，避免只翻到一半或拆出多餘空白。
   */
  const translateKeywordRuns = (element: Element) => {
    const parents = new Set<Element>();
    for (const kw of Array.from(element.querySelectorAll('.keyword'))) {
      const parent = kw.parentElement;
      if (!parent || hasAncestor(parent, element, SKIP_SELECTOR)) continue;
      parents.add(parent);
    }
    for (const parent of parents) {
      const runs: Text[][] = [];
      let current: Text[] = [];
      let hasKeyword = false;
      const flush = () => {
        if (hasKeyword && current.length > 0) runs.push(current);
        current = [];
        hasKeyword = false;
      };
      for (const child of Array.from(parent.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          current.push(child as Text);
        } else if (
          child instanceof Element &&
          child.matches('.keyword') &&
          !child.matches(SKIP_SELECTOR)
        ) {
          hasKeyword = true;
          for (const text of textNodesOf(child, true)) current.push(text);
        } else {
          flush();
        }
      }
      flush();
      for (const run of runs) {
        const nonBlank = run.filter((node) => node.data.trim());
        if (nonBlank.length <= 1 || nonBlank.every(isCurrent)) continue;
        const spanNodes = run.slice(
          run.indexOf(nonBlank[0]),
          run.indexOf(nonBlank[nonBlank.length - 1]) + 1,
        );
        const joined = spanNodes.map((node) => node.data).join('');
        const match = lookup.matchTemplate(joined);
        if (match && applyLine(spanNodes, match)) continue;
        const translated = keepPadding(joined, lookup.translatePhrase);
        if (translated && translated !== joined) writeLineGroup(parent, spanNodes, translated);
      }
    }
  };

  const translateNodes = (element: Element) => {
    translateKeywordRuns(element);
    for (const node of textNodesOf(element)) {
      if (isSkipped(node, element)) continue;
      replace(node, (text) => keepPadding(text, lookup.translateText));
    }
  };

  /** 數值的滑鼠提示（例如 DPS 數值的「at max Quality」）；譯文不含英文字母，重跑不會再寫 */
  const translateTitles = (element: Element) => {
    const targets = [element, ...Array.from(element.querySelectorAll('[title]'))];
    for (const target of targets) {
      const title = target.getAttribute('title');
      if (!title || isInsideOwnNode(target, element)) continue;
      const translated = keepPadding(title, lookup.translateText);
      if (translated && translated !== title) target.setAttribute('title', translated);
    }
  };

  /** 以「: 」這類分隔節點把單行譯文切回多節點；不適用時回傳 null 交由整段合併寫回 */
  const distributeBySeparator = (nodes: Text[], translated: string): string[] | null => {
    if (nodes.length <= 1) return null;
    const pieces: string[] = [];
    let rest = translated;
    let pending = -1;
    let ok = true;
    nodes.forEach((node, i) => {
      if (!ok) return;
      const separator = node.data.trim();
      if (!SEPARATOR_NODE.test(separator)) {
        pending = i;
        return;
      }
      const at = rest.indexOf(separator);
      if (pending < 0 || at < 0) {
        ok = false;
        return;
      }
      pieces[pending] = rest.slice(0, at).trim();
      pieces[i] = node.data;
      rest = rest.slice(at + separator.length);
      pending = -1;
    });
    if (ok && pending >= 0) {
      pieces[pending] = rest.trim();
      if (nodes.every((_, i) => pieces[i] !== undefined)) return pieces;
    }
    return null;
  };

  const removeSubtitle = (element: Element) => {
    const existing = subtitles.get(element);
    if (!existing) return;
    existing.remove();
    subtitles.delete(element);
  };

  const clearSubtitle = (element: Element) => {
    originalEnglish.delete(element);
    removeSubtitle(element);
  };

  const syncSubtitle = (element: Element) => {
    if (!resultBilingual) {
      removeSubtitle(element);
      return;
    }
    const english = originalEnglish.get(element);
    if (!english || !element.parentElement) {
      removeSubtitle(element);
      return;
    }
    ensureStyle(element, RESULT_MOD_ENGLISH_STYLE_ID, RESULT_MOD_ENGLISH_STYLE_CSS);
    const isTier = element.matches(MOD_TIER_SUBTITLE_SELECTOR);
    let subtitle = subtitles.get(element);
    if (!subtitle) {
      subtitle = element.ownerDocument.createElement('span');
      subtitle.className = isTier
        ? `${RESULT_MOD_ENGLISH_SUBTITLE_CLASS} ${RESULT_MOD_TIER_ENGLISH_SUBTITLE_CLASS}`
        : RESULT_MOD_ENGLISH_SUBTITLE_CLASS;
      subtitles.set(element, subtitle);
    }
    if (subtitle.textContent !== english) subtitle.textContent = english;
    if (isTier) {
      if (subtitle.parentElement !== element || subtitle !== element.lastElementChild) {
        element.append(subtitle);
      }
      return;
    }
    const anchor = findSubtitleAnchor(element, subtitle);
    if (subtitle.previousElementSibling !== anchor) anchor.after(subtitle);
  };

  /** 把元素內被 `<br>` 分隔的文字節點分組（保留 PoE 2 相鄰 `<span class="keyword">` 間的空白節點） */
  const splitModLinesByBr = (element: Element, skipStat = true): Text[][] => {
    const groups: Text[][] = [[]];
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node as Text;
        if (!skipStat || !isSkipped(text, element)) groups[groups.length - 1].push(text);
        return;
      }
      if (!(node instanceof Element)) return;
      if (isInsideOwnNode(node, element)) return;
      if (node.tagName === 'BR') {
        groups.push([]);
        return;
      }
      for (const child of Array.from(node.childNodes)) walk(child);
    };
    for (const child of Array.from(element.childNodes)) walk(child);
    return groups.filter((group) => group.some((node) => node.data.trim()));
  };

  /**
   * 把合併後的單行譯文寫回節點群組：多節點合併時優先寫入 `.keyword` 外的純文字節點，
   * 避免把整句中文塞進第一個 `<span class="keyword">` 而造成整行底線與誤觸發第一個關鍵字說明。
   */
  const writeLineGroup = (element: Element, group: Text[], text: string) => {
    const nonBlank = group.filter((node) => node.data.trim());
    const target =
      (nonBlank.length > 1
        ? (nonBlank.find((node) => !isInsideKeyword(node, element)) ??
          group.find((node) => node.data && !isInsideKeyword(node, element)))
        : undefined) ??
      nonBlank[0] ??
      group[0];
    for (const node of group) setText(node, node === target ? text : '');
  };

  const writeLineGroups = (element: Element, groups: Text[][], translated: string) => {
    const lines = translated.split('\n');
    if (lines.length === groups.length) {
      return groups.forEach((group, i) => writeLineGroup(element, group, lines[i]));
    }
    writeLineGroup(element, groups[0], translated);
    groups.slice(1).forEach((group) => group.forEach((node) => setText(node, '')));
  };

  const parseStatField = (
    element: Element,
  ): { statId: string; hash: string | undefined } | null => {
    const match = element.getAttribute('data-field')?.match(STAT_FIELD);
    return match ? { statId: match[1], hash: match[2].match(STAT_HASH)?.[1] } : null;
  };

  /** 官網將同件物品的 data-field hash 錯位時，先以同物品其餘詞綴代碼比對（先全部遊戲寫法、再市集寫法） */
  const matchSiblingStats = (
    element: Element,
    ownStatId: string,
    tryPairs: (pairs: ModLinePairs) => boolean,
  ): boolean => {
    const scope = element.closest('.item-popup__content, .gem-popup__content');
    if (!scope) return false;
    const seen = new Set<string>([ownStatId]);
    const siblings: Array<{ statId: string; hash: string | undefined }> = [];
    for (const el of Array.from(scope.querySelectorAll('[data-field^="stat."]'))) {
      const parsed = parseStatField(el);
      if (parsed && !seen.has(parsed.statId)) {
        seen.add(parsed.statId);
        siblings.push(parsed);
      }
    }
    return (
      siblings.some(({ hash }) =>
        Boolean(hash && data.modLines[hash] && tryPairs(data.modLines[hash])),
      ) ||
      siblings.some(({ statId }) => {
        const fallback = tradePairsFor(statId);
        return fallback.length > 0 && tryPairs(fallback);
      })
    );
  };

  const translateStat = (element: Element) => {
    const parsed = parseStatField(element);
    const isSkill = parsed
      ? parsed.statId.startsWith('skill.')
      : element.matches(SKILL_LINE_SELECTOR);
    if (!parsed && !isSkill) {
      clearSubtitle(element);
      return;
    }
    const hash = parsed?.hash;
    const candidates = parsed ? pairsFor(parsed.statId, hash) : [];
    const groups = splitModLinesByBr(element, false);
    const allNodes = groups.flat();
    const nodes = allNodes.filter((node) => node.data.trim());
    if (!nodes.length || nodes.every(isCurrent)) {
      syncSubtitle(element);
      return;
    }
    // 保留相鄰 `<span class="keyword">` 或無冒號賦予技能之間的空白節點，僅在 `<br>` 處換行
    const english = groups.map((group) => group.map((node) => node.data).join('')).join('\n');
    const writeTranslated = (translated: string) => {
      if (groups.length > 1) return writeLineGroups(element, groups, translated);
      const parts =
        (isSkill ? splitSkillTranslation(nodes.length, translated) : null) ??
        distributeBySeparator(nodes, translated);
      if (parts) parts.forEach((text, i) => setText(nodes[i], text));
      else writeLineGroup(element, allNodes, translated);
    };
    const commit = (translated: string | null): boolean => {
      if (translated === null) return false;
      writeTranslated(translated);
      const trimmedEnglish = english.trim();
      if (trimmedEnglish && translated.trim() !== trimmedEnglish) {
        ensureTierAlignStyle(element);
        originalEnglish.set(element, trimmedEnglish);
        syncSubtitle(element);
      } else {
        clearSubtitle(element);
      }
      return true;
    };
    for (const pairs of candidates) {
      if (commit(translateModLine(english, pairs))) return;
    }
    if (
      parsed &&
      matchSiblingStats(element, parsed.statId, (pairs) => commit(translateModLine(english, pairs)))
    ) {
      return;
    }
    // 官網錯位或非 stat_<hash> 的代碼未命中時改比對遊戲寫法句型表（有 hash 者不取 extraModLines，維持 ADR-0015）
    if (commit(translateModLine(english, pairsForSentence(english, Boolean(hash))))) return;
    // 尚不在 trade-stats 或無 data-field 的賦予技能退回查 labels（Grants Skill + 技能名）
    if (!hash && isSkill && commit(translateSkillByLabels(english, data.labels))) return;
    clearSubtitle(element);
  };

  const forEachObservedRoot = (visit: (root: Element | Document | ShadowRoot) => void) => {
    for (const ref of Array.from(observedRoots)) {
      const root = ref.deref();
      if (!root) observedRoots.delete(ref);
      else if (isRootNode(root)) visit(root);
    }
  };

  const requestSkillModLines = (element: Element) => {
    if (!data.loadSkillModLines || skillModLinesState === 'loaded') return;
    pendingSkillElements.add(new WeakRef(element));
    if (skillModLinesState === 'loading') return;
    skillModLinesState = 'loading';
    void data
      .loadSkillModLines()
      .then((lines) => {
        skillModLinesState = 'loaded';
        if (!lines || Object.keys(lines).length === 0) {
          pendingSkillElements.clear();
          return;
        }
        loadedSkillModLines = lines;
        extraSkeletonIndex = null;
        const targets = new Set<Element>();
        for (const ref of pendingSkillElements) {
          const el = ref.deref();
          if (el?.isConnected) targets.add(el);
        }
        pendingSkillElements.clear();
        forEachObservedRoot((root) => {
          if (root instanceof Element && root.matches(MOD_SELECTOR)) targets.add(root);
          root.querySelectorAll(MOD_SELECTOR).forEach((el) => targets.add(el));
        });
        for (const el of targets) {
          if (el.isConnected && !el.closest(`[${PAGE_GUIDE_MOCK_ATTR}]`)) translateMod(el);
        }
      })
      .catch(() => {
        skillModLinesState = 'loaded';
        pendingSkillElements.clear();
      });
  };

  const translateModDirect = (text: string): string | null =>
    translateModLine(text, pairsForSentence(text)) ?? data.labels[normalizeSpace(text)] ?? null;

  /**
   * 翻譯無 data-field 詞綴（含 PoE 2 符文／靈魂核心／傳承的 `<部位>: <詞綴>` 或獨立 `<部位>:` 標題行）。
   * 拆前綴時要求前綴在 `labels` 查得到、且冒號後若有詞綴本體也須成功翻譯，避免誤吃一般含冒號的詞綴。
   */
  const translateModSentence = (text: string): string | null => {
    const direct = translateModDirect(text);
    if (direct !== null) return direct;
    const match = text.match(/^([^:\n]+?):(?:[ \t]+([\s\S]+))?$/);
    if (!match) return null;
    const prefix = normalizeSpace(match[1]);
    const prefixLabel =
      data.labels[`${prefix}:`] ?? (data.labels[prefix] ? `${data.labels[prefix]}：` : null);
    if (!prefixLabel) return null;
    const rest = match[2];
    if (!rest) return prefixLabel;
    const translatedRest = translateModDirect(rest);
    return translatedRest === null ? null : `${prefixLabel}${translatedRest}`;
  };

  const translateMod = (element: Element) => {
    const groups = splitModLinesByBr(element);
    const allNodes = groups.flat();
    const nonBlank = allNodes.filter((node) => node.data.trim());
    if (!nonBlank.length || nonBlank.every(isCurrent)) {
      syncSubtitle(element);
      return;
    }
    const hasPriorTranslated = allNodes.some(isCurrent);
    const english = groups
      .map((group) =>
        group
          .map((node) => node.data)
          .join('')
          .trim(),
      )
      .filter(Boolean)
      .join('\n');

    // 先試整段多行句型（例如有 <br> 分行的寶石效果、屍體怪物能力、帶部位前綴的多行符文詞綴）
    if (groups.length > 1 && !hasPriorTranslated) {
      const wholeTranslated = translateModSentence(english);
      if (wholeTranslated !== null && wholeTranslated.trim() !== english) {
        writeLineGroups(element, groups, wholeTranslated);
        originalEnglish.set(element, english);
        syncSubtitle(element);
        return;
      }
    }

    const planned: Array<{ group: Text[]; translated: string }> = [];
    let anyMissed = false;
    for (const group of groups) {
      if (group.every(isCurrent)) continue;
      const raw = group.map((node) => node.data).join('');
      const translated = keepPadding(raw, translateModSentence);
      if (translated === null || translated === raw) anyMissed = true;
      else planned.push({ group, translated });
    }

    // 多行詞綴尚有未命中且技能詞綴表未載入時，先保留完整英文待載入後重試（避免拆壞多行模板或汙染英文副標）
    if (
      anyMissed &&
      groups.length > 1 &&
      data.loadSkillModLines &&
      skillModLinesState !== 'loaded'
    ) {
      requestSkillModLines(element);
      return;
    }

    for (const { group, translated } of planned) writeLineGroup(element, group, translated);
    if (anyMissed) requestSkillModLines(element);
    if (planned.length > 0) {
      if (!hasPriorTranslated && english) originalEnglish.set(element, english);
      syncSubtitle(element);
    } else if (!allNodes.some(isCurrent)) {
      clearSubtitle(element);
    }
  };

  const findSlotSpan = (
    nodes: Text[],
    startAt: number,
    target: string,
  ): [number, number] | null => {
    for (let i = startAt; i < nodes.length; i++) {
      if (normalizeSpace(nodes[i].data) === target) return [i, i];
    }
    for (let start = startAt; start < nodes.length; start++) {
      if (!nodes[start].data.trim()) continue;
      let joined = '';
      for (let end = start; end < nodes.length; end++) {
        joined += nodes[end].data;
        if (!nodes[end].data.trim()) continue;
        if (normalizeSpace(joined) === target) return [start, end];
      }
    }
    return null;
  };

  /**
   * 整行套用模板。每個數值都要對得到自己的節點（或連續數值節點段，如「品名 + 數量」，
   * 避免開頭是佔位符的模板吞掉標籤），整行只有一個文字節點時例外。佔位順序與英文相同且每段文字
   * 都有節點可放時，只換文字段、保留數值節點（數值的顏色樣式不變）；否則整行寫進第一個節點、其餘清空。
   */
  const applyLine = (nodes: Text[], match: TemplateMatch): boolean => {
    const slots: Array<[number, number]> = [];
    let cursor = 0;
    for (const next of match.englishOrder) {
      const span = findSlotSpan(nodes, cursor, match.values[next]);
      if (!span) break;
      slots.push(span);
      cursor = span[1] + 1;
    }
    const complete = slots.length === match.englishOrder.length;
    if (!complete) {
      if (nodes.filter((node) => node.data.trim()).length > 1) return false;
      nodes.forEach((node, i) => setText(node, i === 0 ? match.translated : ''));
      return true;
    }
    const gaps: Text[][] = [];
    let previous = -1;
    for (const [start, end] of slots) {
      gaps.push(nodes.slice(previous + 1, start));
      previous = end;
    }
    gaps.push(nodes.slice(previous + 1));
    if (
      match.localizedOrder.join() === match.englishOrder.join() &&
      gaps.every((gap, i) => gap.length > 0 || !match.localizedLiterals[i].trim())
    ) {
      gaps.forEach((gap, i) =>
        gap.forEach((node, j) => setText(node, j === 0 ? match.localizedLiterals[i] : '')),
      );
      // 數值節點本身可能是「5 Mana」或「品名 + 數量」這類數值加標籤
      slots.forEach(([start, end]) => {
        for (let slot = start; slot <= end; slot++) {
          if (!nodes[slot].data.trim()) continue;
          written.delete(nodes[slot]);
          replace(nodes[slot], (text) => keepPadding(text, lookup.translateText));
          if (!written.has(nodes[slot])) written.set(nodes[slot], nodes[slot].data);
        }
      });
    } else {
      nodes.forEach((node, i) => setText(node, i === 0 ? match.translated : ''));
    }
    return true;
  };

  const translateProperty = (element: Element) => {
    const nodes = textNodesOf(element, true).filter((node) => !isSkipped(node, element));
    if (!nodes.length || nodes.every(isCurrent)) return;
    const match = lookup.matchTemplate(nodes.map((node) => node.data).join(''));
    if (!match || !applyLine(nodes, match)) translateNodes(element);
  };

  const translateTime = (element: Element) => {
    const { locale } = data;
    if (!locale) return;
    const convert = (core: string) => translateListedTime(core, locale, data.labels.listed);
    for (const node of textNodesOf(element)) replace(node, (text) => keepPadding(text, convert));
  };

  /**
   * 辨識官方 ItemPopup 的 `notableProperties` 區塊：
   * `.item-popup__content` 下無 class/style 的 `<div>`，首個子元素是不帶 `.lc` 的 `<span>`（天賦名），
   * 其後以 `<br>` 分隔純文字或 `<em>` 效果行。旗標（內含 `span.lc`）與備註（帶 `style`）皆不匹配。
   */
  const findNotableTitleSpan = (element: Element): Element | null => {
    const first = element.firstElementChild;
    if (
      !first ||
      first.tagName !== 'SPAN' ||
      first.classList.contains('lc') ||
      !element.querySelector('br')
    ) {
      return null;
    }
    return first;
  };

  const collectNotableLines = (
    element: Element,
    titleSpan: Element,
  ): Array<{ node: Text; isEm: boolean }> => {
    const lines: Array<{ node: Text; isEm: boolean }> = [];
    let pastTitle = false;
    for (const child of Array.from(element.childNodes)) {
      if (child === titleSpan) {
        pastTitle = true;
        continue;
      }
      if (!pastTitle) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child as Text;
        if (text.data.trim() || written.has(text)) lines.push({ node: text, isEm: false });
      } else if (
        child instanceof Element &&
        child.tagName === 'EM' &&
        !isInsideOwnNode(child, element)
      ) {
        for (const text of textNodesOf(child, true)) {
          if (text.data.trim() || written.has(text)) lines.push({ node: text, isEm: true });
        }
      }
    }
    return lines;
  };

  const translateNotable = (element: Element) => {
    const titleSpan = findNotableTitleSpan(element);
    if (!titleSpan) return;

    const passives = data.passives;
    if (passives) {
      for (const node of textNodesOf(titleSpan)) {
        replace(node, (text) => keepPadding(text, (core) => passives[core.toLowerCase()] ?? null));
      }
    }

    const lines = collectNotableLines(element, titleSpan);
    if (!lines.length || lines.every((line) => isCurrent(line.node))) return;

    ensureModLinesSkeletonIndex();
    ensureExtraSkeletonIndex();

    for (let i = 0; i < lines.length;) {
      if (isCurrent(lines[i].node)) {
        i += 1;
        continue;
      }
      let maxSpan = 1;
      const limit = Math.min(maxMultilineSpan, lines.length - i);
      while (
        maxSpan < limit &&
        lines[i + maxSpan].isEm === lines[i].isEm &&
        !isCurrent(lines[i + maxSpan].node)
      ) {
        maxSpan += 1;
      }

      let matchedSpan = 0;
      for (let span = maxSpan; span >= 2; span -= 1) {
        const joined = lines
          .slice(i, i + span)
          .map((line) => line.node.data.trim())
          .join('\n');
        const translated = translateModLine(joined, pairsForSentence(joined));
        if (translated === null) continue;
        const translatedLines = translated.split('\n');
        if (translatedLines.length === span) {
          for (let k = 0; k < span; k += 1) setText(lines[i + k].node, translatedLines[k]);
        } else if (translatedLines.length < span) {
          for (let k = 0; k < span; k += 1) setText(lines[i + k].node, translatedLines[k] ?? '');
        } else {
          for (let k = 0; k < span - 1; k += 1) setText(lines[i + k].node, translatedLines[k]);
          setText(lines[i + span - 1].node, translatedLines.slice(span - 1).join('\n'));
        }
        matchedSpan = span;
        break;
      }
      if (matchedSpan > 0) {
        i += matchedSpan;
        continue;
      }

      const { node } = lines[i];
      replace(node, (text) =>
        keepPadding(
          text,
          (core) => translateModLine(core, pairsForSentence(core)) ?? lookup.translateText(core),
        ),
      );
      i += 1;
    }
  };

  /** 物品與寶石說明：多節點（PoE 2 `<span class="keyword">`）先合併整句查表，查不到再逐節點翻 */
  const translateDesc = (element: Element) => {
    const nodes = textNodesOf(element, true).filter((node) => !isSkipped(node, element));
    const nonBlank = nodes.filter((node) => node.data.trim());
    if (!nonBlank.length || nonBlank.every(isCurrent)) {
      translateTitles(element);
      return;
    }
    if (nonBlank.length > 1) {
      const spanNodes = nodes.slice(
        nodes.indexOf(nonBlank[0]),
        nodes.indexOf(nonBlank[nonBlank.length - 1]) + 1,
      );
      const joined = spanNodes.map((node) => node.data).join('');
      const translated = keepPadding(joined, lookup.translateText);
      if (translated && translated !== joined) {
        writeLineGroup(element, spanNodes, translated);
        translateTitles(element);
        return;
      }
    }
    translateNodes(element);
    translateTitles(element);
  };

  /** 翻譯詞綴右側的前／後綴階級名稱（`.item-mod > .lc.r`），並於每個 `.d` 節點獨立掛載中英並列副標 */
  const translateModTier = (element: Element) => {
    if (!data.affixes) return;
    const hasPr = element.classList.contains('pr');
    const hasSu = element.classList.contains('su');
    const kind: AffixTierKind = hasPr && !hasSu ? 'prefix' : hasSu && !hasPr ? 'suffix' : 'any';
    const sibling = element.previousElementSibling;
    const segmentKinds =
      hasPr && hasSu && sibling?.matches('.lc.l')
        ? parseAffixTierKinds(sibling.textContent)
        : undefined;
    const details = Array.from(element.querySelectorAll('.d'));
    const targets = details.length > 0 ? details : [element];
    for (const target of targets) {
      const nodes = textNodesOf(target).filter((node) => !isSkipped(node, target));
      if (!nodes.length || nodes.every(isCurrent)) {
        syncSubtitle(target);
        continue;
      }
      const englishNames: string[] = [];
      let anyTranslated = false;
      for (const node of nodes) {
        if (isCurrent(node)) continue;
        const parts = splitPadding(node.data);
        if (!parts) continue;
        const result = translateAffixTierName(parts[1], data.affixes, kind, segmentKinds);
        if (!result) continue;
        setText(node, `${parts[0]}${result.translated}${parts[2]}`);
        englishNames.push(result.englishName);
        anyTranslated = true;
      }
      if (anyTranslated) {
        ensureTierAlignStyle(element);
        originalEnglish.set(target, englishNames.join('\n'));
        syncSubtitle(target);
      } else if (!nodes.some(isCurrent)) {
        clearSubtitle(target);
      }
    }
  };

  const clearHeaderTitle = (element: Element) => {
    const stale = headerTitles.get(element);
    if (stale === undefined) return;
    if (element.getAttribute('title') === stale) element.removeAttribute('title');
    headerTitles.delete(element);
  };

  /** 翻譯物品／寶石標題列，並於翻譯後附加原生 `title` 英文提示（不更動官網固定高度標題框） */
  const translateHeader = (element: Element) => {
    const nodes = textNodesOf(element);
    if (!nodes.length) {
      clearHeaderTitle(element);
      return;
    }
    if (nodes.every(isCurrent)) return;

    const partial = isSingleLineHeader(element);
    const isRareFirst = !partial && isRareFirstHeaderLine(element);
    const allowMagic = partial && isMagicHeaderLine(element);
    const isSubGemHeader = Boolean(
      element.closest('.item-popup__header--subGem, .item-popup__header--hybrid') ||
      element.matches('.gem-popup__header-line'),
    );

    const englishParts: string[] = [];
    let anyTranslated = false;
    for (const node of nodes) {
      if (isCurrent(node)) continue;
      const raw = node.data;
      const translated = keepPadding(raw, (name) => {
        if (isRareFirst) return translateRareItemName(name, data.rareNames);
        return (
          data.items[name.toLowerCase()] ??
          translateNameTemplate(name, allowMagic) ??
          (allowMagic ? translateMagicItemName(name, data.items, data.affixes) : null) ??
          (partial ? translateResultItemName(name, data.items, true) : null) ??
          (isSubGemHeader ? (data.labels[normalizeSpace(name)] ?? null) : null)
        );
      });
      if (translated === null || translated === raw) continue;
      setText(node, translated);
      const trimmed = raw.trim();
      if (trimmed) englishParts.push(trimmed);
      anyTranslated = true;
    }

    if (anyTranslated && englishParts.length > 0) {
      const original = englishParts.join(' ');
      if (element.getAttribute('title') !== original) element.setAttribute('title', original);
      headerTitles.set(element, original);
    } else if (!nodes.some(isCurrent)) {
      clearHeaderTitle(element);
    }
  };

  const translateElement = (element: Element) => {
    if (element.closest(`[${PAGE_GUIDE_MOCK_ATTR}]`)) return;
    if (element.matches(STAT_SELECTOR)) {
      translateStat(element);
    } else if (element.matches(HEADER_SELECTOR)) {
      translateHeader(element);
    } else if (element.matches(PROPERTY_SELECTOR)) {
      translateProperty(element);
    } else if (element.matches(MOD_SELECTOR)) {
      translateMod(element);
    } else if (element.matches(MOD_TIER_SELECTOR)) {
      translateModTier(element);
    } else if (element.matches(TIME_SELECTOR)) {
      translateTime(element);
    } else if (element.matches(DESC_SELECTOR)) {
      translateDesc(element);
    } else if (element.matches(LABEL_SELECTOR)) {
      translateNodes(element);
      translateTitles(element);
    } else if (element.matches(NOTABLE_SELECTOR)) {
      translateNotable(element);
    }
  };

  const translate = (root: ParentNode) => {
    if (root instanceof Element && root.closest(`[${PAGE_GUIDE_MOCK_ATTR}]`)) return;
    if (root instanceof Element && root.matches(TARGET_SELECTOR)) translateElement(root);
    root.querySelectorAll(TARGET_SELECTOR).forEach(translateElement);
  };

  const observe = (root: Node) => {
    const pending = new Set<Element>();
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      const targets = Array.from(pending);
      pending.clear();
      for (const target of targets) if (target.isConnected) translate(target);
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') {
          const target = record.target.parentElement?.closest(TARGET_SELECTOR);
          if (target) pending.add(target);
        } else if (record.type === 'attributes') {
          // 官網重繪把 title 換回英文
          const target = (record.target as Element).closest?.(TARGET_SELECTOR);
          if (target) pending.add(target);
        } else {
          record.addedNodes.forEach((node) => {
            if (node instanceof Element) {
              if (!node.matches(OWN_NODE_SELECTOR)) {
                pending.add(node);
                if (node.matches(MOD_MARKER_SELECTOR) && record.target instanceof Element) {
                  pending.add(record.target);
                }
              }
            } else if (node.parentElement && !node.parentElement.closest(OWN_NODE_SELECTOR)) {
              pending.add(node.parentElement.closest(TARGET_SELECTOR) ?? node.parentElement);
            }
          });
          // 屬性行與多節點詞綴／說明／星團區塊內部重繪時要整塊重比
          if (!(record.target instanceof Element && record.target.closest(OWN_NODE_SELECTOR))) {
            const container = (record.target as Element).closest?.(RECHECK_PARENT_SELECTOR);
            if (container) pending.add(container);
          }
        }
      }
      if (pending.size && !scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['title'],
    });
    const rootRef = new WeakRef(root);
    observedRoots.add(rootRef);
    if (isRootNode(root)) translate(root);
    return () => {
      observer.disconnect();
      observedRoots.delete(rootRef);
    };
  };

  const setResultBilingual = (enabled: boolean) => {
    if (enabled === resultBilingual) return;
    resultBilingual = enabled;
    forEachObservedRoot((root) => {
      if (enabled) {
        if (
          root instanceof Element &&
          root.matches(MOD_SUBTITLE_TARGET_SELECTOR) &&
          !root.closest(`[${PAGE_GUIDE_MOCK_ATTR}]`)
        ) {
          syncSubtitle(root);
        }
        root.querySelectorAll(MOD_SUBTITLE_TARGET_SELECTOR).forEach((el) => {
          if (!el.closest(`[${PAGE_GUIDE_MOCK_ATTR}]`)) syncSubtitle(el);
        });
      } else {
        root.querySelectorAll(MOD_SUBTITLE_TARGET_SELECTOR).forEach(removeSubtitle);
        root.querySelectorAll(`.${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}`).forEach((el) => el.remove());
      }
    });
  };

  return { translate, observe, setResultBilingual };
}
