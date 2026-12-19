/**
 * 市集漢化結果列標籤：屬性名稱、物品類別、寶石標籤與說明、介面字樣與帶數值的句型。
 *
 * 標籤來自官方介面字典、篩選器欄位名稱與遊戲資料表（poexd-data result-labels.json）；
 * 句型模板的佔位符為 `{n}`，英文整句比對後把數值依譯文順序填回。
 */
export type TextMap = Readonly<Record<string, string>>;
export type LabelTemplates = ReadonlyArray<readonly [string, string]>;

/** 傭兵名字的兩段：名（Velessa）與稱號（, the Bardiyan-Born），譯文直接相接 */
export interface NameParts {
  first: TextMap;
  suffix: TextMap;
}

/** 前／後段譯名對照（英文小寫 → 譯文，供魔法前後綴與稀有品名共用） */
export interface PrefixSuffixMap {
  prefix: TextMap;
  suffix: TextMap;
}

/** 魔法物品的前／後綴譯名（英文小寫 → 譯文） */
export type MagicAffixNames = PrefixSuffixMap;

/** 稀有物品隨機名稱的前／後字譯名（英文小寫 → 譯文） */
export type RareNameParts = PrefixSuffixMap;

export interface TemplateMatch {
  /** 依佔位符編號的數值 */
  values: string[];
  /** 英文句中佔位符出現順序 */
  englishOrder: number[];
  /** 譯文中佔位符出現順序 */
  localizedOrder: number[];
  /** 譯文的文字段（長度 = 佔位符數 + 1） */
  localizedLiterals: string[];
  translated: string;
}

interface CompiledTemplate {
  regex: RegExp;
  englishOrder: number[];
  localizedOrder: number[];
  localizedLiterals: string[];
  weight: number;
  /** 英文字母很少的模板（如 `{0}s`）只接受數值，避免吃掉一般英文單字 */
  numericOnly: boolean;
}

const PLACEHOLDER = /\{(\d+)\}/;
const NUMBER_WITH_LABEL = /^([+-]?\d[\d.,]*%?)\s+(.+)$/;
const NUMERIC_VALUE = /^[+-]?\d[\d.,]*%?$/;
const MIN_FREE_TEXT_LETTERS = 4;
const TRAILING_COLON = /^(.*?)\s*([:：︰])$/;

export const normalizeSpace = (text: string) => text.replace(/\s+/g, ' ').trim();

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const firstWord = (text: string) => text.split(' ', 1)[0].toLowerCase();

/** `a {0} b {1}` → literals ['a ', ' b ', '']、order [0, 1] */
function splitTemplate(template: string) {
  const parts = template.split(PLACEHOLDER);
  return {
    literals: parts.filter((_, i) => i % 2 === 0),
    order: parts.filter((_, i) => i % 2 === 1).map(Number),
  };
}

function compileTemplate([english, localized]: readonly [string, string]): CompiledTemplate | null {
  const en = splitTemplate(normalizeSpace(english));
  const zh = splitTemplate(localized);
  if (!en.order.length || !/[A-Za-z]/.test(en.literals.join(''))) return null;
  // 兩個佔位符之間只有空白時無法切出數值
  if (en.literals.slice(1, -1).some((literal) => !literal.trim())) return null;
  if ([...en.order].sort().join() !== [...zh.order].sort().join()) return null;
  return {
    regex: new RegExp(`^${en.literals.map(escapeRegex).join('(.+?)')}$`),
    englishOrder: en.order,
    localizedOrder: zh.order,
    localizedLiterals: zh.literals,
    weight: en.literals.join('').length,
    numericOnly: en.literals.join('').replace(/[^A-Za-z]/g, '').length < MIN_FREE_TEXT_LETTERS,
  };
}

export interface LabelLookup {
  /** 單一文字（已去前後空白）的譯文；查不到回傳 null */
  translateText(text: string): string | null;
  /** 單一句型或標籤譯文（不做 `, ` 逗號清單拆段，供合併 `.keyword` 詞組使用） */
  translatePhrase(text: string): string | null;
  /** 整句比對模板 */
  matchTemplate(text: string): TemplateMatch | null;
}

const POSTFIX_SUFFIX = /^[之－-]/;

export function lookupCaseInsensitive(map: TextMap, key: string): string | undefined {
  return map[key] ?? map[key.toLowerCase()];
}

/**
 * 翻譯稀有裝備第一行隨機名稱（`Words.datc64` Wordlist 1 + 2，如 `Storm Nail` → `風暴 寶戒`）。
 * 必須整行切成「前字 ＋ 後字」且兩段都查得到才套用，避免誤翻稀有怪物或未收錄名稱。
 */
export function translateRareItemName(
  name: string,
  rareNames: RareNameParts | undefined,
): string | null {
  if (!rareNames) return null;
  const words = name.split(' ');
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(' ');
    const right = words.slice(i).join(' ');
    const leftZh = lookupCaseInsensitive(rareNames.prefix, left);
    if (!leftZh) continue;
    const rightZh = lookupCaseInsensitive(rareNames.suffix, right);
    if (!rightZh) continue;
    return `${leftZh} ${rightZh}`;
  }
  return null;
}

/**
 * 完整還原魔法物品標題（如 `Rhex's Closed Helm of the Troll` → `雛鳥的食人之緊閉之盔`）。
 * 必須整行所有單字都被「可選前綴 ＋ 基底 ＋ 可選後綴」合法覆蓋才重組，避免誤拆未知詞或基底名中的 `of`。
 * 繁中一般後綴（`XX之`／`XX的`）置於基底前；極少數以 `之`／`－` 開頭的後綴（如 `之修復`、`－動亂`）接在基底後。
 */
export function translateMagicItemName(
  name: string,
  items: TextMap,
  affixes: MagicAffixNames | undefined,
): string | null {
  if (!affixes) return null;
  const words = name.split(' ');
  for (let size = words.length - 1; size > 0; size -= 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      const key = words
        .slice(start, start + size)
        .join(' ')
        .toLowerCase();
      const base = items[key];
      if (!base) continue;
      const left = words.slice(0, start).join(' ');
      const right = words.slice(start + size).join(' ');
      if (!left && !right) continue;
      const prefix = left ? lookupCaseInsensitive(affixes.prefix, left) : '';
      if (left && !prefix) continue;
      const suffix = right ? lookupCaseInsensitive(affixes.suffix, right) : '';
      if (right && !suffix) continue;
      if (suffix && POSTFIX_SUFFIX.test(suffix)) {
        return `${prefix}${base}${suffix}`;
      }
      return `${prefix}${suffix}${base}`;
    }
  }
  return null;
}

/**
 * 物品名查 `items`：整行查不到且允許部分比對時（單行標題），找最長的連續單字段落。
 * 魔法物品的 typeLine 是「前綴 基底 後綴」（如 `Thirsty Vaal Regalia of the Whale`），
 * 品質普通物品帶 `Superior`；基底一定是其中連續的單字。前後綴沒有譯名資料，保留英文。
 * 稀有名稱（雙行標題第一行）不做部分比對，避免隨機名字的單字被誤翻。
 */
export function translateResultItemName(
  name: string,
  items: TextMap,
  partial: boolean,
): string | null {
  const exact = items[name.toLowerCase()];
  if (exact || !partial) return exact ?? null;
  const words = name.split(' ');
  for (let size = words.length - 1; size > 0; size -= 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      const key = words
        .slice(start, start + size)
        .join(' ')
        .toLowerCase();
      const translated = items[key];
      if (!translated) continue;
      return [...words.slice(0, start), translated, ...words.slice(start + size)].join(' ');
    }
  }
  return null;
}

/** 「名, the 稱號」→ 名的譯文接稱號的譯文；任一段查不到回傳 undefined */
function composeName(key: string, names: NameParts | undefined): string | undefined {
  if (!names) return undefined;
  for (let at = key.indexOf(', '); at > 0; at = key.indexOf(', ', at + 1)) {
    const first = names.first[key.slice(0, at)];
    const suffix = names.suffix[key.slice(at)];
    if (first && suffix) return `${first}${suffix}`;
  }
  return undefined;
}

/**
 * @param items 英文物品名（小寫）→ 譯名；標籤查不到時的備援（寶石、符文等名稱）
 * @param names 傭兵名字的名與稱號
 */
export function createLabelLookup(
  labels: TextMap,
  templates: LabelTemplates = [],
  items: TextMap = {},
  names?: NameParts,
): LabelLookup {
  const label = (key: string): string | undefined =>
    labels[key] ?? items[key.toLowerCase()] ?? composeName(key, names);
  // 依英文第一個字分桶；開頭是佔位符的放在 '' 桶。同桶內文字較多（較具體）的先比
  const buckets = new Map<string, CompiledTemplate[]>();
  for (const pair of templates) {
    const compiled = compileTemplate(pair);
    if (!compiled) continue;
    const key = pair[0].trimStart().startsWith('{') ? '' : firstWord(normalizeSpace(pair[0]));
    const bucket = buckets.get(key) ?? [];
    bucket.push(compiled);
    buckets.set(key, bucket);
  }
  for (const bucket of buckets.values()) bucket.sort((a, b) => b.weight - a.weight);

  const translatePlaceholder = (value: string): string => {
    const direct = label(value);
    if (direct) return direct;
    const numbered = value.match(NUMBER_WITH_LABEL);
    const numberedLabel = numbered && label(numbered[2]);
    return numberedLabel ? `${numbered[1]} ${numberedLabel}` : value;
  };

  const matchTemplate = (text: string): TemplateMatch | null => {
    const normalized = normalizeSpace(text);
    if (!normalized) return null;
    const candidates = [...(buckets.get(firstWord(normalized)) ?? []), ...(buckets.get('') ?? [])];
    for (const template of candidates) {
      const match = normalized.match(template.regex);
      if (!match) continue;
      if (template.numericOnly && match.slice(1).some((value) => !NUMERIC_VALUE.test(value))) {
        continue;
      }
      const values: string[] = [];
      template.englishOrder.forEach((index, i) => {
        values[index] = match[i + 1];
      });
      const translated = template.localizedLiterals
        .map((literal, i) =>
          i < template.localizedOrder.length
            ? literal + translatePlaceholder(values[template.localizedOrder[i]])
            : literal,
        )
        .join('');
      return {
        values,
        englishOrder: template.englishOrder,
        localizedOrder: template.localizedOrder,
        localizedLiterals: template.localizedLiterals,
        translated,
      };
    }
    return null;
  };

  const translatePhrase = (text: string): string | null => {
    const key = normalizeSpace(text);
    if (!key || !/[A-Za-z]/.test(key)) return null;
    const direct = label(key);
    if (direct) return direct;
    const colon = key.match(TRAILING_COLON);
    const colonLabel = colon && label(colon[1]);
    if (colonLabel) return `${colonLabel}${colon[2]}`;
    const template = matchTemplate(key);
    if (template) return template.translated;
    const numbered = key.match(NUMBER_WITH_LABEL);
    const numberedLabel = numbered && label(numbered[2]);
    if (numberedLabel) return `${numbered[1]} ${numberedLabel}`;
    return null;
  };

  const translateText = (text: string): string | null => {
    const phrase = translatePhrase(text);
    if (phrase) return phrase;
    const key = normalizeSpace(text);
    if (key.includes(', ')) {
      const parts = key.split(', ').map(label);
      if (parts.every(Boolean)) return parts.join(', ');
    }
    return null;
  };

  return { translateText, translatePhrase, matchTemplate };
}

const RELATIVE_TIME_BODY =
  /^(?:(\d+|an?) (second|minute|hour|day|week|month|year)s? ago|(yesterday)|last (week|month|year)|(just now|a few seconds ago))$/i;

function stripListedPrefix(text: string, listedPrefix?: string): string | null {
  if (/^listed /i.test(text)) return text.slice('listed '.length);
  const normalizedPrefix = listedPrefix ? normalizeSpace(listedPrefix) : '';
  if (normalizedPrefix && text.startsWith(`${normalizedPrefix} `)) {
    return text.slice(normalizedPrefix.length + 1);
  }
  return null;
}

/**
 * 「listed 4 years ago」或官網 `translate('listed')` 帶在地化前綴（如「清單 2 months ago」、「上架 3 hours ago」）
 * → 目標語系的相對時間；格式不符回傳 null。
 */
export function translateListedTime(
  text: string,
  locale: string,
  listedPrefix?: string,
): string | null {
  const body = stripListedPrefix(normalizeSpace(text), listedPrefix);
  if (!body) return null;
  const match = body.match(RELATIVE_TIME_BODY);
  if (!match) return null;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const [, amount, unit, yesterday, lastUnit, now] = match;
  if (yesterday) return format.format(-1, 'day');
  if (lastUnit) return format.format(-1, lastUnit.toLowerCase() as Intl.RelativeTimeFormatUnit);
  if (now) return format.format(0, 'second');
  const value = /^an?$/i.test(amount) ? 1 : Number(amount);
  return format.format(-value, unit.toLowerCase() as Intl.RelativeTimeFormatUnit);
}

const COMBINED_AFFIX_SEPARATOR = /\s+\+\s+/;

export type AffixTierKind = 'prefix' | 'suffix' | 'any';

/** 前後綴合併（`P# + S#`）時從 `.lc.l` 文字順序推斷各段詞性 */
export function parseAffixTierKinds(text: string | null | undefined): AffixTierKind[] | undefined {
  const trimmed = text?.trim();
  if (!trimmed || !COMBINED_AFFIX_SEPARATOR.test(trimmed)) return undefined;
  return trimmed.split(COMBINED_AFFIX_SEPARATOR).map((part) => {
    const token = part.trim();
    if (/^P\d/i.test(token)) return 'prefix';
    if (/^S\d/i.test(token)) return 'suffix';
    return 'any';
  });
}

function translateSingleAffixTierName(
  text: string,
  affixes: MagicAffixNames,
  kind: AffixTierKind,
): { translated: string; englishName: string } | null {
  const match = text.match(/^(.+?)(\s*\([^()]*\))?$/);
  if (!match) return null;
  const rawName = match[1].trim();
  const tail = match[2] ?? '';
  if (!rawName) return null;
  const localized =
    kind === 'prefix'
      ? lookupCaseInsensitive(affixes.prefix, rawName)
      : kind === 'suffix'
        ? lookupCaseInsensitive(affixes.suffix, rawName)
        : (lookupCaseInsensitive(affixes.prefix, rawName) ??
          lookupCaseInsensitive(affixes.suffix, rawName));
  if (!localized || localized === rawName) return null;
  return { translated: `${localized}${tail}`, englishName: rawName };
}

/** 翻譯單段或 ` + ` 合併的前／後綴階級名稱（如 `Mouflon's (≥33) + Wraith's (≥46)`） */
export function translateAffixTierName(
  text: string,
  affixes: MagicAffixNames | undefined,
  kind: AffixTierKind,
  segmentKinds?: readonly AffixTierKind[],
): { translated: string; englishName: string } | null {
  if (!affixes) return null;
  if (!COMBINED_AFFIX_SEPARATOR.test(text)) {
    return translateSingleAffixTierName(text, affixes, kind);
  }
  const segments = text.split(COMBINED_AFFIX_SEPARATOR);
  const useSegmentKinds = segmentKinds && segmentKinds.length === segments.length;
  const translatedParts: string[] = [];
  const englishParts: string[] = [];
  let anyTranslated = false;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const segKind = useSegmentKinds ? segmentKinds[i] : kind;
    const result =
      translateSingleAffixTierName(seg, affixes, segKind) ??
      (segKind !== 'any' && kind === 'any'
        ? translateSingleAffixTierName(seg, affixes, 'any')
        : null);
    if (result) {
      translatedParts.push(result.translated);
      englishParts.push(result.englishName);
      anyTranslated = true;
    } else {
      translatedParts.push(seg);
      const rawMatch = seg.match(/^(.+?)(\s*\([^()]*\))?$/);
      englishParts.push((rawMatch?.[1] ?? seg).trim());
    }
  }
  if (!anyTranslated) return null;
  return {
    translated: translatedParts.join(' + '),
    englishName: englishParts.join(' + '),
  };
}
