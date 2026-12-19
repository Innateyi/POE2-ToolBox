/**
 * 在地化遊戲資料分片載入器（Localized Game-Data Bundle Loader）：
 * 統一負責內建 Trade 字典分片、`trade-ui.json` 驗證與解析，以及 Trade 結果列與 `pobb.in` 共用的
 * 遊戲翻譯核心分片載入（`mod-lines`、`stat-text-items`、`stat-text-passives`、`passive-names`、
 * `result-labels`、`items.json` 索引對齊、中英 `trade-stats`/`trade-filters` 對接，與單一三層標籤優先序
 * `result-labels` < `fieldLabels` < `ui`）。
 */
import type { MarketLiveEnglishData } from './market-live-cache';
import type { MarketTradeDictionary } from './market-translation-data';
import type { ModLinePairs } from './market-mod-lines';
import { loadPairedLineShard } from './paired-line-shards';
import { extractPassiveNameMap, readPassiveNames } from './passive-names';
import type {
  MagicAffixNames,
  NameParts,
  PrefixSuffixMap,
  RareNameParts,
} from './market-result-labels';
import type { ResultTranslatorData } from './market-result-translator';
import { getMarketUiAssetPath, type MarketTranslationLocale } from './market-translation';
import type { TradeStatTexts } from './pob-mod-translator';
import {
  getLocaleItemsAssetPath,
  getLocalePassiveNamesAssetPath,
  getLocaleResultLabelsAssetPath,
  getLocaleTradeFiltersAssetPath,
  getLocaleTradeItemsAssetPath,
  getLocaleTradeStaticAssetPath,
  getLocaleTradeStatsAssetPath,
  type PoeVersion,
} from './trade-context';

const MARKET_SCHEMA_VERSION = 1;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const settledValue = <T>(result: PromiseSettledResult<T>): T | undefined =>
  result.status === 'fulfilled' ? result.value : undefined;

function requireMarketShard(data: unknown, locale: string, name: string): Json {
  if (!isRecord(data) || data.schemaVersion !== MARKET_SCHEMA_VERSION || data.locale !== locale) {
    throw new Error(`${name} 的 schemaVersion 或語系不符`);
  }
  return data;
}

/** 驗證 `trade-ui.json` 並取出字串表；格式或語系不符時拋出錯誤。 */
export function parseMarketUiAsset(
  data: unknown,
  locale: MarketTranslationLocale,
): Record<string, string> {
  if (!isRecord(data)) throw new Error('trade-ui.json 不是物件');
  if (data.schemaVersion !== MARKET_SCHEMA_VERSION) {
    throw new Error(`trade-ui.json schemaVersion ${String(data.schemaVersion)} 不支援`);
  }
  if (data.locale !== locale) {
    throw new Error(`trade-ui.json 語系 ${String(data.locale)} ≠ ${locale}`);
  }
  const strings = data.strings;
  if (!isRecord(strings) || !Object.values(strings).every((value) => typeof value === 'string')) {
    throw new Error('trade-ui.json 的 strings 格式錯誤');
  }
  return strings as Record<string, string>;
}

function parseStats(data: unknown, locale: string): MarketTradeDictionary['stats'] {
  const shard = requireMarketShard(data, locale, 'trade-stats.json');
  if (!isRecord(shard.stats) || !isRecord(shard.labels) || !isRecord(shard.options)) {
    throw new Error('trade-stats.json 格式錯誤');
  }
  return shard as unknown as MarketTradeDictionary['stats'];
}

function parseStatic(data: unknown, locale: string): MarketTradeDictionary['static'] {
  const shard = requireMarketShard(data, locale, 'trade-static.json');
  if (!isRecord(shard.entries) || !isRecord(shard.labels)) {
    throw new Error('trade-static.json 格式錯誤');
  }
  return shard as unknown as MarketTradeDictionary['static'];
}

function parseTradeItems(data: unknown, locale: string): MarketTradeDictionary['tradeItems'] {
  const shard = requireMarketShard(data, locale, 'trade-items.json');
  if (!isRecord(shard.discEntries) || !isRecord(shard.discSuffixes)) {
    throw new Error('trade-items.json 格式錯誤');
  }
  return {
    discEntries: shard.discEntries as NonNullable<
      MarketTradeDictionary['tradeItems']
    >['discEntries'],
    discSuffixes: shard.discSuffixes as NonNullable<
      MarketTradeDictionary['tradeItems']
    >['discSuffixes'],
  };
}

function parseFilters(data: unknown): MarketTradeDictionary['filters'] {
  if (!isRecord(data) || !isRecord(data.groups) || !isRecord(data.fields)) {
    throw new Error('trade-filters.json 格式錯誤');
  }
  const tips =
    isRecord(data.tips) && Object.values(data.tips).every((entry) => typeof entry === 'string')
      ? (data.tips as Record<string, string>)
      : undefined;
  return {
    groups: data.groups as Record<string, string>,
    fields: data.fields as Record<string, string>,
    options: (isRecord(data.options) ? data.options : {}) as Record<string, Record<string, string>>,
    ...(tips && Object.keys(tips).length > 0 ? { tips } : {}),
  };
}

export interface AlignedItemShards {
  englishItems: string[];
  localizedItems: string[];
  items: Record<string, string>;
  exactItems: Map<string, string>;
}

/** 兩份 items.json 以索引對齊；長度不同（或嚴格模式為空）代表無法安全對齊 */
export function alignItemShards(
  english: unknown,
  localized: unknown,
  options: { requireNonEmpty?: boolean; preferFirst?: boolean } = {},
): AlignedItemShards {
  const en = isRecord(english) ? english.items : undefined;
  const zh = isRecord(localized) ? localized.items : undefined;
  if (
    !isStringArray(en) ||
    !isStringArray(zh) ||
    en.length !== zh.length ||
    (options.requireNonEmpty && en.length === 0)
  ) {
    throw new Error('items.json 索引無法對齊');
  }
  // 無原型物件：英文名稱是 constructor、toString 之類時不會撞到 Object 的內建成員
  const items: Record<string, string> = Object.create(null);
  const exactItems = new Map<string, string>();
  en.forEach((name, index) => {
    const translated = zh[index];
    if (!name || !translated) return;
    if (!exactItems.has(name)) exactItems.set(name, translated);
    const lower = name.toLowerCase();
    if (!options.preferFirst || !(lower in items)) items[lower] = translated;
  });
  return { englishItems: en, localizedItems: zh, items, exactItems };
}

export async function loadMarketTradeDictionary(
  loadJson: (path: string) => Promise<unknown>,
  options: { version: PoeVersion; locale: MarketTranslationLocale },
): Promise<Omit<MarketTradeDictionary, 'ui'>> {
  const { version, locale } = options;
  const [stats, statics, filters, items, tradeItems] = await Promise.allSettled([
    loadJson(getLocaleTradeStatsAssetPath(version, locale)).then((data) =>
      parseStats(data, locale),
    ),
    loadJson(getLocaleTradeStaticAssetPath(version, locale)).then((data) =>
      parseStatic(data, locale),
    ),
    loadJson(getLocaleTradeFiltersAssetPath(version, locale)).then(parseFilters),
    Promise.all([
      loadJson(getLocaleItemsAssetPath(version, 'en')),
      loadJson(getLocaleItemsAssetPath(version, locale)),
    ]).then(([en, zh]) => alignItemShards(en, zh).items),
    loadJson(getLocaleTradeItemsAssetPath(version, locale)).then((data) =>
      parseTradeItems(data, locale),
    ),
  ]);

  return {
    stats: settledValue(stats),
    static: settledValue(statics),
    filters: settledValue(filters),
    items: settledValue(items),
    tradeItems: settledValue(tradeItems),
  };
}

/** 傭兵名字的名與稱號（只有 PoE1）；格式不符時略過 */
function parseNameParts(value: unknown): NameParts | undefined {
  if (!isRecord(value) || !isRecord(value.first) || !isRecord(value.suffix)) return undefined;
  return {
    first: value.first as Record<string, string>,
    suffix: value.suffix as Record<string, string>,
  };
}

/** 前／後段譯名對照（英文小寫 → 譯文，供魔法前後綴與稀有品名共用）；格式不符時略過 */
function parsePrefixSuffixMap(value: unknown): PrefixSuffixMap | undefined {
  if (!isRecord(value) || !isRecord(value.prefix) || !isRecord(value.suffix)) return undefined;
  const toLowerMap = (raw: Record<string, unknown>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [key, entry] of Object.entries(raw)) {
      if (typeof entry === 'string' && entry) out[key.toLowerCase()] = entry;
    }
    return out;
  };
  const prefix = toLowerMap(value.prefix);
  const suffix = toLowerMap(value.suffix);
  if (Object.keys(prefix).length === 0 && Object.keys(suffix).length === 0) return undefined;
  return { prefix, suffix };
}

function parseResultLabels(data: unknown, locale: string) {
  const shard = requireMarketShard(data, locale, 'result-labels.json');
  if (!isRecord(shard.labels) || !Array.isArray(shard.templates)) {
    throw new Error('result-labels.json 格式錯誤');
  }
  return {
    labels: shard.labels as Record<string, string>,
    templates: shard.templates as Array<[string, string]>,
    names: parseNameParts(shard.names),
    affixes: parsePrefixSuffixMap(shard.affixes),
    rareNames: parsePrefixSuffixMap(shard.rareNames),
  };
}

/** 物品屬性標籤、魔法前後綴與稀有品名的譯名對照（`result-labels.json`），供不經結果列 DOM 的物品翻譯使用 */
export async function loadItemNameParts(
  loadJson: (path: string) => Promise<unknown>,
  version: PoeVersion,
  locale: string,
): Promise<{
  labels: Readonly<Record<string, string>>;
  affixes?: MagicAffixNames;
  rareNames?: RareNameParts;
}> {
  const { labels, affixes, rareNames } = parseResultLabels(
    await loadJson(getLocaleResultLabelsAssetPath(version, locale)),
    locale,
  );
  return { labels, ...(affixes ? { affixes } : {}), ...(rareNames ? { rareNames } : {}) };
}

/** 讀取 `trade-stats.json` 的 `stats` 對照表；有帶 schemaVersion/locale 時一併驗證 */
function parseTradeStatsMap(
  data: unknown,
  locale: string,
): Record<string, string | string[]> | undefined {
  if (!isRecord(data) || !isRecord(data.stats)) return undefined;
  if (data.schemaVersion !== undefined && data.schemaVersion !== MARKET_SCHEMA_VERSION) {
    return undefined;
  }
  if (data.locale !== undefined && data.locale !== locale) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(data.stats).filter(
      (entry): entry is [string, string | string[]] =>
        typeof entry[1] === 'string' || isStringArray(entry[1]),
    ),
  );
}

function readFilterFieldsMap(data: unknown): Record<string, string> | undefined {
  if (!isRecord(data) || !isRecord(data.fields)) return undefined;
  return Object.fromEntries(
    Object.entries(data.fields).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** 篩選器欄位名稱（英文 → 譯文），以 id 對接 */
function buildFieldLabels(
  englishFields: Readonly<Record<string, string>> | undefined,
  localizedFields: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const labels: Record<string, string> = {};
  if (!englishFields || !localizedFields) return labels;
  for (const [id, text] of Object.entries(englishFields)) {
    if (localizedFields[id]) labels[text] = localizedFields[id];
  }
  return labels;
}

/** 合併多份 stat 文字（hash → 句型對）；同一 hash 依傳入順序串接 */
function mergeModLineRecords(
  ...sources: Array<Readonly<Record<string, ModLinePairs>> | undefined>
): Record<string, ModLinePairs> | undefined {
  const present = sources.filter(
    (source): source is Readonly<Record<string, ModLinePairs>> => source !== undefined,
  );
  if (present.length === 0) return undefined;
  if (present.length === 1) return { ...present[0] };
  const merged: Record<string, ModLinePairs> = {};
  for (const source of present) {
    for (const [hash, pairs] of Object.entries(source)) {
      if (!Array.isArray(pairs)) continue;
      merged[hash] = merged[hash] ? [...merged[hash], ...pairs] : pairs;
    }
  }
  return merged;
}

type LocalizedShardSource =
  | {
      kind: 'provided';
      stats?: TradeStatTexts;
      filterFields?: Readonly<Record<string, string>>;
      ui: Readonly<Record<string, string>>;
    }
  | { kind: 'bundled' };

interface CoreGameTranslationOptions {
  version: PoeVersion;
  locale: MarketTranslationLocale;
  requireModLines: boolean;
  localizedSource: LocalizedShardSource;
  liveEn?: MarketLiveEnglishData;
}

interface CoreGameTranslationResult {
  modLines: Record<string, ModLinePairs>;
  extraModLines?: Record<string, ModLinePairs>;
  tradeStats?: { en: TradeStatTexts; localized: TradeStatTexts };
  passives: Record<string, string>;
  labels: Record<string, string>;
  templates: Array<[string, string]>;
  names?: NameParts;
  affixes?: MagicAffixNames;
  rareNames?: RareNameParts;
}

/**
 * 共用的遊戲翻譯核心分片載入：
 * 統一處理 `mod-lines`、`stat-text-items` + `stat-text-passives` 順序合併、
 * `passive-names` 與天賦名抽取、`result-labels`、中英 `trade-stats` / `trade-filters` 對接，
 * 以及單一三層標籤優先序（`result-labels` < `fieldLabels` < `ui`）。
 */
async function loadCoreGameTranslationShards(
  loadJson: (path: string) => Promise<unknown>,
  options: CoreGameTranslationOptions,
): Promise<CoreGameTranslationResult> {
  const { version, locale, requireModLines, localizedSource, liveEn } = options;

  const [
    modLinesRes,
    itemStatTextRes,
    passiveStatTextRes,
    passiveNamesRes,
    englishStatsRes,
    localizedStatsRes,
    englishFiltersRes,
    localizedFiltersRes,
    resultLabelsRes,
    uiStringsRes,
  ] = await Promise.allSettled([
    loadPairedLineShard(loadJson, 'mod-lines', version, locale).then((shard) => shard.lines),
    loadPairedLineShard(loadJson, 'stat-text-items', version, locale).then((shard) => shard.lines),
    loadPairedLineShard(loadJson, 'stat-text-passives', version, locale).then(
      (shard) => shard.lines,
    ),
    loadJson(getLocalePassiveNamesAssetPath(version, locale)),
    loadJson(getLocaleTradeStatsAssetPath(version, 'en')).then((data) =>
      parseTradeStatsMap(data, 'en'),
    ),
    localizedSource.kind === 'provided'
      ? Promise.resolve(localizedSource.stats)
      : loadJson(getLocaleTradeStatsAssetPath(version, locale)).then((data) =>
          parseTradeStatsMap(data, locale),
        ),
    loadJson(getLocaleTradeFiltersAssetPath(version, 'en')).then(readFilterFieldsMap),
    localizedSource.kind === 'provided'
      ? Promise.resolve(localizedSource.filterFields)
      : loadJson(getLocaleTradeFiltersAssetPath(version, locale)).then(readFilterFieldsMap),
    loadJson(getLocaleResultLabelsAssetPath(version, locale)).then((data) =>
      parseResultLabels(data, locale),
    ),
    localizedSource.kind === 'provided'
      ? Promise.resolve(localizedSource.ui)
      : loadJson(getMarketUiAssetPath(locale)).then((data) => parseMarketUiAsset(data, locale)),
  ]);

  const rawModLines = settledValue(modLinesRes);
  if (requireModLines && !isRecord(rawModLines)) {
    throw new Error('mod-lines.json 格式錯誤');
  }
  const resolvedModLines = (isRecord(rawModLines) ? rawModLines : {}) as Record<
    string,
    ModLinePairs
  >;
  const resolvedItemStatText = settledValue(itemStatTextRes);
  const resolvedPassiveStatText = settledValue(passiveStatTextRes);
  const extraModLines = mergeModLineRecords(resolvedItemStatText, resolvedPassiveStatText);

  const bundledEnStats = settledValue(englishStatsRes);
  const enStats = liveEn?.stats ? { ...bundledEnStats, ...liveEn.stats } : bundledEnStats;
  const localizedStats = settledValue(localizedStatsRes);
  const tradeStats =
    enStats && localizedStats ? { en: enStats, localized: localizedStats } : undefined;

  const bundledEnFields = settledValue(englishFiltersRes);
  const mergedEnFields = liveEn?.fields
    ? { ...bundledEnFields, ...liveEn.fields }
    : bundledEnFields;
  const localizedFields = settledValue(localizedFiltersRes);
  const gameLabels = settledValue(resultLabelsRes);
  const uiStrings = settledValue(uiStringsRes) ?? {};

  const passives = {
    ...readPassiveNames(settledValue(passiveNamesRes)),
    ...extractPassiveNameMap({
      tradeStats: tradeStats
        ? { english: tradeStats.en, localized: tradeStats.localized }
        : undefined,
      modLines: [
        resolvedModLines,
        ...(resolvedItemStatText ? [resolvedItemStatText] : []),
        ...(resolvedPassiveStatText ? [resolvedPassiveStatText] : []),
      ],
    }),
  };

  // 官方介面字典優先於篩選器欄位名稱，遊戲資料表標籤最後：result-labels < fieldLabels < ui
  const labels: Record<string, string> = {
    ...gameLabels?.labels,
    ...buildFieldLabels(mergedEnFields, localizedFields),
    ...uiStrings,
  };

  return {
    modLines: resolvedModLines,
    ...(extraModLines ? { extraModLines } : {}),
    tradeStats,
    passives,
    labels,
    templates: gameLabels?.templates ?? [],
    names: gameLabels?.names,
    affixes: gameLabels?.affixes,
    rareNames: gameLabels?.rareNames,
  };
}

/**
 * Trade 結果列翻譯資料載入（容錯模式）：
 * 沿用已合併的 Trade 字典與 UI 字串、疊加即時英文快取，並提供按需懶載入 `stat-text-skills.json`。
 */
export async function loadResultTranslatorData(
  loadJson: (path: string) => Promise<unknown>,
  options: {
    version: PoeVersion;
    locale: MarketTranslationLocale;
    dictionary: Omit<MarketTradeDictionary, 'ui'>;
    ui: Record<string, string>;
    liveEn?: MarketLiveEnglishData;
  },
): Promise<ResultTranslatorData> {
  const { version, locale, dictionary, ui, liveEn } = options;
  const core = await loadCoreGameTranslationShards(loadJson, {
    version,
    locale,
    requireModLines: false,
    localizedSource: {
      kind: 'provided',
      stats: dictionary.stats?.stats,
      filterFields: dictionary.filters?.fields,
      ui,
    },
    liveEn,
  });

  let skillModLinesPromise: Promise<Readonly<Record<string, ModLinePairs>> | undefined> | null =
    null;
  const loadSkillModLines = () => {
    if (!skillModLinesPromise) {
      skillModLinesPromise = loadPairedLineShard(loadJson, 'stat-text-skills', version, locale)
        .then((shard) => shard.lines)
        .catch(() => undefined);
    }
    return skillModLinesPromise;
  };

  return {
    modLines: core.modLines,
    ...(core.extraModLines ? { extraModLines: core.extraModLines } : {}),
    loadSkillModLines,
    tradeStats: core.tradeStats,
    items: dictionary.items ?? {},
    ...(Object.keys(core.passives).length > 0 ? { passives: core.passives } : {}),
    labels: core.labels,
    templates: core.templates,
    names: core.names,
    affixes: core.affixes,
    rareNames: core.rareNames,
    locale,
  };
}

export interface PobbinGameDataBundle {
  modLines: Record<string, ModLinePairs>;
  extraModLines?: Record<string, ModLinePairs>;
  tradeStats?: { english: TradeStatTexts; localized: TradeStatTexts };
  englishItems: string[];
  localizedItems: string[];
  items: Record<string, string>;
  exactItems: ReadonlyMap<string, string>;
  passives: Record<string, string>;
  labels: Record<string, string>;
  templates: Array<[string, string]>;
  names?: NameParts;
}

/**
 * `pobb.in` 翻譯資料載入（嚴格模式）：
 * 直接讀取打包分片並回傳對齊後的中英物品陣列供名稱目錄使用；
 * `mod-lines.json` 或 `items.json` 索引對齊失敗時拋出錯誤。
 */
export async function loadPobbinGameDataBundle(
  loadJson: (path: string) => Promise<unknown>,
  options: { version: PoeVersion; locale: MarketTranslationLocale },
): Promise<PobbinGameDataBundle> {
  const { version, locale } = options;
  const [core, enItemsRaw, zhItemsRaw] = await Promise.all([
    loadCoreGameTranslationShards(loadJson, {
      version,
      locale,
      requireModLines: true,
      localizedSource: { kind: 'bundled' },
    }),
    loadJson(getLocaleItemsAssetPath(version, 'en')),
    loadJson(getLocaleItemsAssetPath(version, locale)),
  ]);

  const aligned = alignItemShards(enItemsRaw, zhItemsRaw, {
    requireNonEmpty: true,
    preferFirst: true,
  });

  return {
    modLines: core.modLines,
    ...(core.extraModLines ? { extraModLines: core.extraModLines } : {}),
    ...(core.tradeStats
      ? {
          tradeStats: {
            english: core.tradeStats.en,
            localized: core.tradeStats.localized,
          },
        }
      : {}),
    englishItems: aligned.englishItems,
    localizedItems: aligned.localizedItems,
    items: aligned.items,
    exactItems: aligned.exactItems,
    passives: core.passives,
    labels: core.labels,
    templates: core.templates,
    names: core.names,
  };
}
