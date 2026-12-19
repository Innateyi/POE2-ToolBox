import { findPhoneticRun, phoneticKeysOf, type PhoneticIndex } from './smart-search-phonetic';

/**
 * Smart Search（智慧搜尋，ADR-0024）：決定可搜尋下拉要顯示哪些選項。
 * `~` 開頭沿用官方語意；其餘查詢依 Match Tier 由嚴到寬逐級嘗試，
 * 整份清單第一個有命中的級別就是唯一採用的級別（官方下拉逐分組過濾時也共用同一級）。
 */

/** Match Tier 由嚴到寬；`~` 開頭的查詢不屬於任何級別，沿用官方規則 */
export type MatchTier = 'contiguous' | 'words' | 'characters' | 'phonetic';

/** 一次查詢在整份清單上決定好的比對方式；每個選項只要包含全部 `terms` 就命中 */
export interface SmartSearchPlan {
  readonly tier: MatchTier | 'official';
  readonly terms: readonly string[];
  /** 只有第 4 級（拼音／注音）帶著對照表索引 */
  readonly phonetic?: PhoneticIndex;
}

export interface SmartSearchOptions {
  /** 拼音對照表索引；沒有時略過第 4 級 */
  readonly phonetic?: PhoneticIndex | null;
}

const LOOSENING_TIERS = ['contiguous', 'words', 'characters'] as const;

/** 中文逐字成為一個詞；其餘非空白的連續字元（英文單字、`+#`、數字）保持整詞 */
const CHARACTER_TOKEN = /\p{Script=Han}|[^\s\p{Script=Han}]+/gu;

/** 選項的可搜尋文字；多段文字時每個詞在任一段出現即可 */
export type SmartSearchLabel = string | readonly string[];

const normalize = (text: string) => text.toLowerCase();

/** 將查詢文字正規化為統一比對格式（轉小寫並去頭尾空白） */
export const normalizeSmartSearchQuery = (query: string): string => normalize(query).trim();

function termsFor(query: string, tier: (typeof LOOSENING_TIERS)[number]): string[] {
  if (tier === 'contiguous') return [query];
  if (tier === 'words') return query.split(/\s+/).filter(Boolean);
  return query.match(CHARACTER_TOKEN) ?? [];
}

const textsOf = (label: SmartSearchLabel): readonly string[] =>
  typeof label === 'string' ? [label] : label;

/** `texts` 已轉成小寫；比對整份清單時只轉一次 */
function matchesNormalizedTexts(plan: SmartSearchPlan, texts: readonly string[]): boolean {
  const { phonetic } = plan;
  if (phonetic) {
    return texts.some((text) => findPhoneticRun(phonetic, plan.terms[0], text) !== null);
  }
  // 每個詞各自在任一段文字中出現即可（詞綴可混打中文顯示文字與英文 key）
  return plan.terms.every((term) => texts.some((text) => text.includes(term)));
}

export function matchesSmartSearchPlan(plan: SmartSearchPlan, label: SmartSearchLabel): boolean {
  return matchesNormalizedTexts(plan, textsOf(label).map(normalize));
}

/** 已正規化的搜尋項目；呼叫端可預先快取各選項文字避免每次輸入重複轉換 */
export interface PreparedSmartSearchEntry<T> {
  readonly item: T;
  readonly normalizedTexts: readonly string[];
}

export interface SmartSearchMatchResult<T> {
  readonly plan: SmartSearchPlan | null;
  readonly matches: T[];
}

function sameTerms(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function collectEntryMatches<T>(
  plan: SmartSearchPlan,
  entries: readonly PreparedSmartSearchEntry<T>[],
): T[] {
  const matches: T[] = [];
  for (const entry of entries) {
    if (matchesNormalizedTexts(plan, entry.normalizedTexts)) {
      matches.push(entry.item);
    }
  }
  return matches;
}

function officialPlanFor(q: string): SmartSearchPlan {
  // 與官方相同：去掉 `~` 後以單一空白切詞、各自 trim
  return {
    tier: 'official',
    terms: q
      .slice(1)
      .split(' ')
      .map((term) => term.trim()),
  };
}

/**
 * 共用的 Match Tier 決策迴圈：由嚴到寬嘗試各級別（相同 terms 跳過不重複掃描），
 * 由呼叫端提供的 `acceptPlan` 決定是否命中並可順帶收集命中清單。
 */
function resolveSmartSearchPlan(
  query: string,
  acceptPlan: (plan: SmartSearchPlan) => boolean,
  options: SmartSearchOptions,
): SmartSearchPlan | null {
  const q = normalize(query).trim();
  if (!q) return null;
  if (q.startsWith('~')) {
    const plan = officialPlanFor(q);
    acceptPlan(plan);
    return plan;
  }
  let plan: SmartSearchPlan = { tier: 'contiguous', terms: [q] };
  let prevTerms: readonly string[] | null = null;
  for (const tier of LOOSENING_TIERS) {
    const terms = termsFor(q, tier);
    plan = { tier, terms };
    if (prevTerms && sameTerms(prevTerms, terms)) continue;
    prevTerms = terms;
    if (acceptPlan(plan)) return plan;
  }
  const keys = options.phonetic ? phoneticKeysOf(q) : null;
  if (options.phonetic && keys) {
    const phoneticPlan: SmartSearchPlan = {
      tier: 'phonetic',
      terms: [keys],
      phonetic: options.phonetic,
    };
    if (acceptPlan(phoneticPlan)) return phoneticPlan;
  }
  return plan;
}

export function planSmartSearch(
  query: string,
  labels: Iterable<SmartSearchLabel>,
  options: SmartSearchOptions = {},
): SmartSearchPlan | null {
  if (!normalize(query).trim()) return null;
  const normalizedLabels = Array.from(labels, (label) => textsOf(label).map(normalize));
  return resolveSmartSearchPlan(
    query,
    (candidate) => normalizedLabels.some((texts) => matchesNormalizedTexts(candidate, texts)),
    options,
  );
}

/** 對已預先正規化的項目以單次走訪決定級別並收集命中項目 */
export function filterPreparedSmartSearch<T>(
  query: string,
  entries: readonly PreparedSmartSearchEntry<T>[],
  options: SmartSearchOptions = {},
): SmartSearchMatchResult<T> {
  if (!normalize(query).trim()) {
    return { plan: null, matches: entries.map((entry) => entry.item) };
  }
  let matches: T[] = [];
  const plan = resolveSmartSearchPlan(
    query,
    (candidate) => {
      const found = collectEntryMatches(candidate, entries);
      if (found.length === 0) return false;
      matches = found;
      return true;
    },
    options,
  );
  return { plan, matches };
}

export function filterBySmartSearch<T>(
  query: string,
  items: readonly T[],
  getLabel: (item: T) => SmartSearchLabel,
  options: SmartSearchOptions = {},
): T[] {
  if (!normalize(query).trim()) return [...items];
  const entries: PreparedSmartSearchEntry<T>[] = items.map((item) => ({
    item,
    normalizedTexts: textsOf(getLabel(item)).map(normalize),
  }));
  return filterPreparedSmartSearch(query, entries, options).matches;
}

export type HighlightRange = readonly [start: number, end: number];

/**
 * 每個詞第一次出現的位置，依文字順序排序並合併相鄰或重疊的範圍（與官方 underline 相同）。
 * 只要有詞沒出現在這段文字就不標示。
 */
export function smartSearchHighlightRanges(
  plan: SmartSearchPlan | null,
  text: string,
): HighlightRange[] {
  if (!plan) return [];
  if (plan.phonetic) {
    const run = findPhoneticRun(plan.phonetic, plan.terms[0], text);
    return run ? [run] : [];
  }
  const normalized = normalize(text);
  const found: Array<[number, number]> = [];
  for (const term of plan.terms) {
    if (!term) continue;
    const start = normalized.indexOf(term);
    if (start === -1) return [];
    found.push([start, start + term.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}
