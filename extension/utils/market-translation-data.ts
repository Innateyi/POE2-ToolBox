/**
 * 市集漢化第 3 階段：把國際服四份 data API 的回應改寫成中文（ADR-0012）。
 *
 * 只換顯示用的 `text`／`label`／`title`，`id`、`type`、`name` 等搜尋用欄位一律不動，
 * 所以送出的搜尋與英文頁完全相同。全部是純函式、不改動輸入物件；形狀不符就原樣回傳。
 * 這支會在頁面環境（MAIN world）執行，不能依賴擴充 API。
 */

import { PRICE_EQUIVALENT_OPTION_KEY } from './live-trade-data';

export type TradeDataKind = 'items' | 'stats' | 'static' | 'filters';

type TextMap = Readonly<Record<string, string>>;
type NestedTextMap = Readonly<Record<string, TextMap>>;

/** isolated world 依目標語系組好的字典（各欄位格式同對應的分片） */
export interface MarketTradeDictionary {
  stats?: {
    labels: TextMap;
    stats: Readonly<Record<string, string | readonly string[]>>;
    options: NestedTextMap;
  };
  static?: { labels: TextMap; entries: NestedTextMap };
  filters?: { groups: TextMap; fields: TextMap; options: NestedTextMap; tips?: TextMap };
  /** 英文物品名（小寫）→ 譯名 */
  items?: TextMap;
  /** 官方 /data/items 中以固定代碼為 type 的 disc 條目，與 legacy 等 disc 後綴 */
  tradeItems?: {
    discEntries: NestedTextMap;
    discSuffixes: TextMap;
  };
  /** 官方介面字典，補 filters 裡 id 為 null 的選項（例如「Any」） */
  ui?: TextMap;
}

export interface LocalizeOptions {
  /** 可搜尋的文字（詞綴、通貨、物品）顯示成「中文 (English)」，中英文都搜得到 */
  bilingual: boolean;
}

const DATA_PATH = /^\/api\/trade2?\/data\/(items|stats|static|filters)$/;

export function getTradeDataKind(pathname: string): TradeDataKind | null {
  return (pathname.match(DATA_PATH)?.[1] as TradeDataKind | undefined) ?? null;
}

type Json = Record<string, any>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasResultArray = (data: unknown): data is { result: Json[] } =>
  isRecord(data) && Array.isArray(data.result) && data.result.every(isRecord);

/** 查不到、空字串或與英文相同時保留英文；雙語時把英文放在括號內 */
function combine(translated: string | undefined, english: unknown, bilingual: boolean): unknown {
  if (typeof english !== 'string' || !translated || translated === english) return english;
  return bilingual ? `${translated} (${english})` : translated;
}

const pick = (map: TextMap | undefined, key: unknown): string | undefined =>
  map && (typeof key === 'string' || typeof key === 'number') ? map[String(key)] : undefined;

/** filters API 以 id: null 表示的預設選項中，可改由 trade-filters.json 對應鍵取值（補官方 translate.*.js 缺字） */
const FILTER_NULL_OPTION_KEYS: Readonly<Record<string, string>> = Object.freeze({
  price: PRICE_EQUIVALENT_OPTION_KEY,
});

function localizeOptions(
  entry: Json,
  map: TextMap | undefined,
  ui?: TextMap,
  nullOptionKey?: string,
): Json {
  const options = entry.option?.options;
  if (!Array.isArray(options)) return entry;
  // 與 collectOptions 對稱：只有在單一 null 選項且沒有同名明確 id 時才改用保留鍵，避免誤翻其他 null 選項
  let nullCount = 0;
  let hasExplicitNullKey = false;
  if (nullOptionKey !== undefined) {
    for (const option of options) {
      if (!isRecord(option)) continue;
      if (option.id === null || option.id === undefined) nullCount += 1;
      else if (
        (typeof option.id === 'string' || typeof option.id === 'number') &&
        String(option.id) === nullOptionKey
      ) {
        hasExplicitNullKey = true;
      }
    }
  }
  const resolvedNullKey = !hasExplicitNullKey && nullCount === 1 ? nullOptionKey : undefined;
  return {
    ...entry,
    option: {
      ...entry.option,
      options: options.map((option: Json) => {
        if (!isRecord(option)) return option;
        const text =
          option.id === null || option.id === undefined
            ? (pick(map, resolvedNullKey) ?? pick(ui, option.text))
            : pick(map, option.id);
        return { ...option, text: combine(text, option.text, false) };
      }),
    },
  };
}

function localizeStats(
  data: { result: Json[] },
  dict: NonNullable<MarketTradeDictionary['stats']>,
  bilingual: boolean,
) {
  // 同一 id 可能出現多次（例如 Area / Map 兩種說法），分片依 API 出現順序存成陣列
  const seen = new Map<string, number>();
  const textFor = (id: string): string | undefined => {
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);
    const value = dict.stats[id];
    return Array.isArray(value) ? value[index] : index === 0 ? (value as string) : undefined;
  };
  return {
    ...data,
    result: data.result.map((group) => ({
      ...group,
      label: combine(pick(dict.labels, group.id), group.label, false),
      entries: Array.isArray(group.entries)
        ? group.entries.map((entry: Json) => {
            if (!isRecord(entry) || typeof entry.id !== 'string') return entry;
            const localized = { ...entry, text: combine(textFor(entry.id), entry.text, bilingual) };
            return localizeOptions(localized, dict.options[entry.id]);
          })
        : group.entries,
    })),
  };
}

function localizeStatic(
  data: { result: Json[] },
  dict: NonNullable<MarketTradeDictionary['static']>,
  bilingual: boolean,
) {
  return {
    ...data,
    result: data.result.map((group) => {
      const entries = typeof group.id === 'string' ? dict.entries[group.id] : undefined;
      return {
        ...group,
        label: combine(pick(dict.labels, group.id), group.label, false),
        entries: Array.isArray(group.entries)
          ? group.entries.map((entry: Json) =>
              isRecord(entry)
                ? { ...entry, text: combine(pick(entries, entry.id), entry.text, bilingual) }
                : entry,
            )
          : group.entries,
      };
    }),
  };
}

function localizeFilters(
  data: { result: Json[] },
  dict: NonNullable<MarketTradeDictionary['filters']>,
  ui: TextMap | undefined,
) {
  const withText = (target: Json, key: 'title' | 'text' | 'tip', translated: string | undefined) =>
    key in target ? { ...target, [key]: combine(translated, target[key], false) } : target;
  const withInputPlaceholder = (target: Json) => {
    if (!isRecord(target.input) || typeof target.input.placeholder !== 'string') return target;
    const translated = pick(ui, target.input.placeholder);
    const next = combine(translated, target.input.placeholder, false);
    return next === target.input.placeholder
      ? target
      : { ...target, input: { ...target.input, placeholder: next } };
  };
  return {
    ...data,
    result: data.result.map((group) => {
      const titled = withText(group, 'title', pick(dict.groups, group.id));
      if (!Array.isArray(group.filters)) return titled;
      return {
        ...titled,
        filters: group.filters.map((filter: Json) => {
          if (!isRecord(filter)) return filter;
          const labelled = withText(filter, 'text', pick(dict.fields, filter.id));
          const tipped = withText(labelled, 'tip', pick(dict.tips, filter.id));
          const withPlaceholder = withInputPlaceholder(tipped);
          const filterId = typeof filter.id === 'string' ? filter.id : undefined;
          const options = filterId ? dict.options[filterId] : undefined;
          return localizeOptions(
            withPlaceholder,
            options,
            ui,
            filterId ? FILTER_NULL_OPTION_KEYS[filterId] : undefined,
          );
        }),
      };
    }),
  };
}

function itemText(entry: Json, dictionary: MarketTradeDictionary): string | undefined {
  if (typeof entry.disc === 'string' && entry.disc) {
    const direct = dictionary.tradeItems?.discEntries[entry.disc]?.[entry.type];
    if (direct) return direct;
  }
  const items = dictionary.items;
  if (!items) return undefined;
  const lookup = (value: unknown) =>
    typeof value === 'string' ? items[value.trim().toLowerCase()] : undefined;

  if (typeof entry.name === 'string' && entry.name) {
    const type = lookup(entry.type);
    const name = lookup(entry.name);
    if (!name || !type) return undefined;
    const base = `${name} ${type}`;
    if (typeof entry.disc === 'string' && entry.disc) {
      const suffix = dictionary.tradeItems?.discSuffixes[entry.disc];
      if (suffix) return `${base}${suffix}`;
      // 缺 tradeItems 時仍保留 Legacy 標記，避免與非舊版傳奇混在一起
      if (
        entry.disc === 'legacy' &&
        typeof entry.text === 'string' &&
        entry.text.endsWith(' (Legacy)')
      ) {
        return `${base} (Legacy)`;
      }
    }
    return base;
  }

  // 變異寶石等以 text 區分同 type 的條目（如 Animate Weapon of Ranged Arms、Vaal X (Y)）：
  // 查不到完整 text 時維持英文，不可退回只用 type 蓋掉後綴
  if (typeof entry.text === 'string' && entry.text && entry.text !== entry.type) {
    const exact = lookup(entry.text);
    if (exact) return exact;
    const prefix = `${entry.type} (`;
    if (entry.text.startsWith(prefix) && entry.text.endsWith(')')) {
      const type = lookup(entry.type);
      const inner = lookup(entry.text.slice(prefix.length, -1));
      if (type && inner) return `${type} (${inner})`;
    }
    return undefined;
  }
  return lookup(entry.type);
}

function localizeItems(
  data: { result: Json[] },
  dictionary: MarketTradeDictionary,
  bilingual: boolean,
) {
  return {
    ...data,
    result: data.result.map((group) => ({
      ...group,
      entries: Array.isArray(group.entries)
        ? group.entries.map((entry: Json) => {
            if (!isRecord(entry) || typeof entry.type !== 'string') return entry;
            const translated = itemText(entry, dictionary);
            if (!translated) return entry;
            // 基底原本沒有 text：官網顯示時以 text 優先、沒有才用 type
            const english = typeof entry.text === 'string' ? entry.text : entry.type;
            return { ...entry, text: combine(translated, english, bilingual) };
          })
        : group.entries,
    })),
  };
}

/** 官網 knownItem.uniques 收集傳奇名的類別（與官網篩選器元件相同） */
const UNIQUE_CATEGORIES = ['weapon', 'armour', 'accessory', 'gem', 'jewel', 'flask', 'map'];

/**
 * 官網把 `option.knownItem` 欄位（最後通牒的需求物品、傳奇獎勵）的選項在執行期由 items API 組出：
 * 傳奇以 `name` 同時當 id 與顯示文字，所以改寫 items 的 `text` 翻不到。這裡依同樣規則預先展開成
 * `option.options`，id 不變（傳奇為英文 name，命運卡與通貨為 type），只換顯示文字。
 * items 形狀不符時原樣回傳。
 */
export function expandKnownItemFilters(
  filtersData: unknown,
  itemsData: unknown,
  dictionary: MarketTradeDictionary,
  options: LocalizeOptions,
): unknown {
  if (!hasResultArray(filtersData) || !hasResultArray(itemsData)) return filtersData;
  const items = dictionary.items ?? {};
  const category = (id: string): Json[] => {
    const entries = itemsData.result.find((group) => group.id === id)?.entries;
    return Array.isArray(entries) ? entries.filter(isRecord) : [];
  };
  const uniques = () => {
    const seen = new Set<string>();
    const result: Json[] = [];
    for (const id of UNIQUE_CATEGORIES) {
      for (const entry of category(id)) {
        const name = entry.name;
        if (!entry.flags?.unique || typeof name !== 'string' || !name || seen.has(name)) continue;
        seen.add(name);
        result.push({
          id: name,
          text: combine(items[name.trim().toLowerCase()], name, options.bilingual),
        });
      }
    }
    return result;
  };
  const byType = (id: string) =>
    category(id)
      .filter((entry) => typeof entry.type === 'string')
      .map((entry) => {
        const english = typeof entry.text === 'string' ? entry.text : entry.type;
        return {
          id: entry.type,
          text: combine(itemText(entry, dictionary), english, options.bilingual),
        };
      });
  const anyText = dictionary.ui?.Any ?? 'Any';

  let changed = false;
  const result = filtersData.result.map((group) => {
    if (!Array.isArray(group.filters)) return group;
    return {
      ...group,
      filters: group.filters.map((filter: Json) => {
        const known = isRecord(filter) ? filter.option?.knownItem : undefined;
        if (!isRecord(known)) return filter;
        const list: Json[] = [];
        const ids = new Set<unknown>();
        const add = (entries: Json[]) => {
          for (const entry of entries) {
            if (ids.has(entry.id)) continue;
            ids.add(entry.id);
            list.push(entry);
          }
        };
        if (known.uniques) add(uniques());
        if (known.cards) add(byType('card'));
        if (known.currency) add(byType('currency'));
        if (!list.length) return filter;
        changed = true;
        const { knownItem: _knownItem, ...option } = filter.option;
        return {
          ...filter,
          option: { ...option, options: [{ id: null, text: anyText }, ...list] },
        };
      }),
    };
  });
  return changed ? { ...filtersData, result } : filtersData;
}

/**
 * 從官方 `/data/stats` 回應與目標語系群組標題推導缺少的詞綴分類小寫 UI 標籤
 * （例如 PoE 2 的 `augment` → `增幅`、`desecrated` → `褻瀆`、`sanctum` → `聖域`、`skill` → `技能`），
 * 全部來自官方 API 與語系分片，零手寫字典（ADR-0012）。
 */
export function extractStatCategoryUiStrings(
  data: unknown,
  dict: NonNullable<MarketTradeDictionary['stats']>,
): Record<string, string> {
  if (!hasResultArray(data)) return {};
  const result: Record<string, string> = {};
  for (const group of data.result) {
    const label = pick(dict.labels, group.id);
    if (!label) continue;
    if (typeof group.id === 'string' && group.id && !(group.id in result)) {
      result[group.id] = label;
    }
    if (typeof group.label === 'string' && group.label) {
      const lower = group.label.toLowerCase();
      if (!(lower in result)) result[lower] = label;
    }
    if (Array.isArray(group.entries)) {
      for (const entry of group.entries) {
        if (!isRecord(entry) || typeof entry.type !== 'string' || !entry.type) continue;
        if (!(entry.type in result)) result[entry.type] = label;
      }
    }
  }
  return result;
}

export function localizeTradeData(
  kind: TradeDataKind,
  data: unknown,
  dictionary: MarketTradeDictionary,
  options: LocalizeOptions,
): unknown {
  if (!hasResultArray(data)) return data;
  switch (kind) {
    case 'stats':
      return dictionary.stats ? localizeStats(data, dictionary.stats, options.bilingual) : data;
    case 'static':
      return dictionary.static ? localizeStatic(data, dictionary.static, options.bilingual) : data;
    case 'filters':
      return dictionary.filters ? localizeFilters(data, dictionary.filters, dictionary.ui) : data;
    case 'items':
      return dictionary.items || dictionary.tradeItems
        ? localizeItems(data, dictionary, options.bilingual)
        : data;
  }
}
