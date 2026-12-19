/**
 * Sale Mod Analyzer（ADR-0025 §6）：售出紀錄的詞綴分析與顯示翻譯集中在這裡。
 *
 * 只靠注入的 `loadJson` 讀遊戲資料。`prepare(版本, 伺服器, 顯示語言)` 明確載入需要的分片，回傳一個
 * 不可變的分析器：`analyze(record)` 一次算出詞綴的分組代碼、顯示文字、數值、非傳奇的推算階級、
 * 傳奇擲值與瓦詞；`localizer` 是這個帳本的物品文字翻譯。
 *
 * 每個分片各自載入、各自降級：比對器載不到改用文字句型，階級表載不到不顯示階級，傳奇範圍或英文名稱
 * 對照載不到不顯示擲值與瓦詞，譯文載不到顯示原文。載入失敗的分片不留在快取，下一次 `prepare` 會重試。
 */
import { isModsTiersArtifact, type ModsTiersArtifact } from '@/utils/affix-lexicon';
import { alignItemShards, loadItemNameParts } from '@/utils/market-translation-assets';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import {
  createSaleTextLocalizer,
  TRANSLATED_SALE_TEXT_LOCALES,
  UNTRANSLATED_SALE_TEXT,
  type SaleTextLocalizer,
} from '@/utils/market-analytics/sale-text-localizer';
import {
  implicitStatKeysOf,
  indexUniquesByName,
  isUniquesArtifact,
  rollPercent,
  rollRangesOf,
  statKeyOf,
  type EnglishStatMatch,
  type UniqueEntry,
  type UniqueRollRange,
} from '@/utils/market-analytics/unique-rolls';
import { modTypesForTradeCategory } from '@/utils/official-category-resolver';
import { loadModLineTranslator } from '@/utils/pob-mod-translator';
import {
  loadStatMatcher,
  type LocalPreference,
  type StatDomain,
  type StatMatcher,
} from '@/utils/pob-stat-matcher';
import { categoryOfTradeItem } from '@/utils/similar-item-search/category';
import { createStatTierLookup, type StatTierLookup } from '@/utils/similar-item-search/tier-ladder';
import { readTradeItemModLines, unwrapItemMarkup } from '@/utils/trade-item-mods';
import {
  getLocaleItemsAssetPath,
  getModsTiersAssetPath,
  getUniquesAssetPath,
  type PoeVersion,
} from '@/utils/trade-context';
import type { TradeRealmId } from '@/utils/trade-realms';
import {
  displayValueOf,
  modDomainOfCategory,
  normalizeModTemplate,
  type ModDomain,
  type ModTemplate,
  type SaleMod,
} from './mod-comparison';
import { isUniqueItem } from './sales-projections';

type LoadJson = (path: string) => Promise<unknown>;

/** 一個帳本（版本、伺服器、顯示語言）準備好的分析器；資料不再變動，同一筆紀錄的結果會重用 */
export interface PreparedSaleModAnalyzer {
  readonly localizer: SaleTextLocalizer;
  analyze(record: SaleRecord): readonly SaleMod[];
}

export interface SaleModAnalyzer {
  prepare(
    gameVersion: PoeVersion,
    realm: TradeRealmId,
    displayLocale: string,
  ): Promise<PreparedSaleModAnalyzer>;
}

/** 物品快照文字的語系：台服、騰訊服是中文，國際服是英文 */
const ITEM_TEXT_LOCALE: Readonly<Record<TradeRealmId, string>> = {
  international: 'en',
  'garena-tw': 'zh-TW',
  tencent: 'zh-CN',
};

const MATCH_DOMAINS: readonly StatDomain[] = ['explicit', 'implicit', 'crafted', 'enchant'];
/** 只有一般隨機詞綴（含破裂）在 `mods-tiers.json` 的前綴／後綴池裡有階級 */
const TIERED_DOMAINS: ReadonlySet<ModDomain> = new Set(['explicit', 'fractured']);
/** 傳奇擲值能比較的詞綴：固定詞綴與一般詞綴（工藝、附魔不在傳奇的範圍裡） */
const ROLLED_DOMAINS: ReadonlySet<ModDomain> = new Set(['implicit', 'explicit', 'fractured']);

/** `items.json` 英文與某個語系依索引對齊後的雙向對照 */
interface ItemNameAlignment {
  /** 英文（小寫）→ 譯名；顯示翻譯用 */
  readonly toLocalized: Readonly<Record<string, string>>;
  /** 英文（原樣）→ 譯名；詞綴譯文的物品名稱用 */
  readonly toLocalizedExact: ReadonlyMap<string, string>;
  /**
   * 譯名 → 英文候選。同一個中文名稱可能是命運卡、寶石與傳奇
   * （王者之刃＝The King's Blade 與 Kingmaker），查傳奇時再挑出 PoB 有的那個
   */
  readonly toEnglish: ReadonlyMap<string, readonly string[]>;
}

interface TierLadder {
  readonly artifact: ModsTiersArtifact;
  /** 依可出現的詞綴類型組合快取的階級查表 */
  readonly lookups: Map<string, StatTierLookup>;
}

function alignItemNames(english: unknown, localized: unknown): ItemNameAlignment {
  const aligned = alignItemShards(english, localized, { preferFirst: true });
  const toEnglish = new Map<string, string[]>();
  aligned.englishItems.forEach((name, index) => {
    const local = aligned.localizedItems[index];
    if (!name || !local) return;
    const candidates = toEnglish.get(local);
    if (!candidates) toEnglish.set(local, [name]);
    else if (!candidates.includes(name)) candidates.push(name);
  });
  return { toLocalized: aligned.items, toLocalizedExact: aligned.exactItems, toEnglish };
}

/** 武器詞綴優先 Local 代碼、防具只有防禦類優先 Local，其餘用全域代碼（與市集分類一致） */
const localPreferenceOf = (category: string | undefined): LocalPreference => {
  if (category?.startsWith('weapon.')) return true;
  if (category?.startsWith('armour.')) return 'defence';
  return false;
};

/** 腐化加上的詞綴所在的分類：PoE 1 是固定詞綴，PoE 2 以附魔呈現 */
const isCorruptionCategory = (version: PoeVersion, category: string): boolean =>
  category === 'implicit' || (version === 'poe2' && category === 'enchant');

/** 準備好的分片；缺少的分片代表那項分析降級 */
interface PreparedShards {
  readonly localizer: SaleTextLocalizer;
  /** 物品文字語系的比對器 */
  readonly matcher?: StatMatcher;
  readonly tiers?: TierLadder;
  /** 傳奇擲值需要的資料：範圍、英文比對器，中文伺服器另外要名稱對照 */
  readonly uniques?: {
    readonly byName: ReadonlyMap<string, readonly UniqueEntry[]>;
    readonly matcher: StatMatcher;
    readonly toEnglish?: ReadonlyMap<string, readonly string[]>;
  };
}

/** 一行詞綴的分組模板：比對得到市集代碼時以代碼分組，否則退回把數字換成 # 的句型 */
function parseModLine(
  matcher: StatMatcher | undefined,
  text: string,
  preferLocal: LocalPreference,
): ModTemplate | undefined {
  const fallback = normalizeModTemplate(text);
  if (!matcher || !fallback) return fallback;
  for (const domain of MATCH_DOMAINS) {
    const match = matcher.match(text, { preferLocal, domain });
    // 網域另外由紀錄的詞綴欄位決定；分組只取代碼本體，讓同一 stat 歸成一組
    if (match)
      return {
        id: statKeyOf(match.statId),
        label: fallback.label,
        statId: match.statId,
        ...(match.value !== undefined ? { value: match.value } : {}),
      };
  }
  return fallback;
}

function createPrepared(shards: PreparedShards): PreparedSaleModAnalyzer {
  const { localizer, matcher, tiers, uniques } = shards;
  const memo = new WeakMap<SaleRecord, readonly SaleMod[]>();
  /** 每件傳奇的範圍與原本固定詞綴在第一次用到時才算，依 Local 代碼偏好分開快取 */
  const rangeCache = new Map<string, readonly UniqueRollRange[]>();
  const implicitCache = new Map<string, ReadonlySet<string> | null>();

  const tierLookupOf = (
    version: PoeVersion,
    category: string | undefined,
    item: Record<string, unknown>,
  ): StatTierLookup | undefined => {
    if (!tiers || !category) return undefined;
    const baseType = typeof item.baseType === 'string' ? item.baseType : undefined;
    const allowedTypes = modTypesForTradeCategory(version, category, baseType);
    const key = [...allowedTypes].sort().join(',');
    let lookup = tiers.lookups.get(key);
    if (!lookup) {
      lookup = createStatTierLookup(tiers.artifact, allowedTypes);
      tiers.lookups.set(key, lookup);
    }
    return lookup;
  };

  /** 這筆售出的傳奇在 PoB 的條目（中文伺服器先換回英文名稱）；不是已知傳奇時回傳 undefined */
  const uniqueOf = (item: Record<string, unknown>, preferLocal: LocalPreference) => {
    if (!uniques) return undefined;
    const shown = typeof item.name === 'string' ? unwrapItemMarkup(item.name).trim() : '';
    if (!shown) return undefined;
    const english = (uniques.toEnglish ? (uniques.toEnglish.get(shown) ?? []) : [shown])
      .map((name) => name.toLowerCase())
      .find((name) => uniques.byName.has(name));
    if (!english) return undefined;
    const entries = uniques.byName.get(english)!;
    const cacheKey = `${english}|${String(preferLocal)}`;
    const match: EnglishStatMatch = (text, group) => {
      // 固定詞綴的代碼不一定列在市集的 implicit 分類，對不到時改用一般詞綴的句型
      const domains: readonly StatDomain[] =
        group === 'implicit' ? ['implicit', 'explicit'] : ['explicit'];
      for (const domain of domains) {
        const found = uniques.matcher.match(text, { preferLocal, domain });
        if (found)
          return {
            statId: found.statId,
            ...(found.value !== undefined ? { value: found.value } : {}),
          };
      }
      return undefined;
    };
    return {
      ranges() {
        let ranges = rangeCache.get(cacheKey);
        if (!ranges) {
          ranges = rollRangesOf(entries, match);
          rangeCache.set(cacheKey, ranges);
        }
        return ranges;
      },
      /** PoB 記錄的原本固定詞綴；有一條對不到代碼時無法判斷，回傳 undefined */
      implicitKeys() {
        let keys = implicitCache.get(cacheKey);
        if (keys === undefined) {
          keys = implicitStatKeysOf(entries, match) ?? null;
          implicitCache.set(cacheKey, keys);
        }
        return keys ?? undefined;
      },
    };
  };

  const analyzeRecord = (record: SaleRecord): SaleMod[] => {
    const version = record.gameVersion;
    const item = record.item as Record<string, unknown>;
    // 市集類別每筆只算一次：Local 代碼偏好與階級表都用它
    const category = categoryOfTradeItem(item, version);
    const preferLocal = localPreferenceOf(category);
    const isUnique = isUniqueItem(record.item);
    const tierLookup = isUnique ? undefined : tierLookupOf(version, category, item);
    const unique = isUnique ? uniqueOf(item, preferLocal) : undefined;
    const corruptionKeys = unique && item.corrupted === true ? unique.implicitKeys() : undefined;

    const seen = new Set<string>();
    const mods: SaleMod[] = [];
    for (const line of readTradeItemModLines(item)) {
      const domain = modDomainOfCategory(line.category) ?? modDomainOfCategory(line.fieldCategory);
      if (!domain || !line.text) continue;
      const template = parseModLine(matcher, line.text, preferLocal);
      if (!template) continue;
      const key = `${domain}:${template.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // 翻譯只改顯示文字；分組代碼仍以原文比對
      const text = localizer.modLine(line.text);
      const label =
        text === line.text ? template.label : (normalizeModTemplate(text)?.label ?? text);
      const { statId, value: parsed } = template;
      const tier =
        tierLookup &&
        TIERED_DOMAINS.has(domain) &&
        statId?.startsWith('explicit.') &&
        parsed !== undefined
          ? tierLookup(statId, parsed)?.sourceTier
          : undefined;
      const roll =
        unique && ROLLED_DOMAINS.has(domain) && statId !== undefined && parsed !== undefined
          ? rollPercent(
              unique.ranges(),
              domain === 'implicit' ? 'implicit' : 'explicit',
              statId,
              parsed,
            )
          : undefined;
      const value = displayValueOf(line.text, parsed);
      const corruption =
        corruptionKeys !== undefined &&
        isCorruptionCategory(version, line.category) &&
        statId !== undefined &&
        !corruptionKeys.has(statKeyOf(statId));
      mods.push({
        key,
        domain,
        label,
        text,
        ...(tier !== undefined ? { tier } : {}),
        ...(value !== undefined ? { value } : {}),
        ...(roll !== undefined ? { roll } : {}),
        ...(corruption ? { corruption: true as const } : {}),
      });
    }
    return mods;
  };

  return {
    localizer,
    analyze(record) {
      let mods = memo.get(record);
      if (!mods) {
        mods = analyzeRecord(record);
        memo.set(record, mods);
      }
      return mods;
    },
  };
}

/** 沒有遊戲資料的分析器：數字換成 # 的句型分組、不翻譯、不推算階級與擲值（不讀任何檔案） */
export const fallbackSaleModAnalysis = (): PreparedSaleModAnalyzer =>
  createPrepared({ localizer: UNTRANSLATED_SALE_TEXT });

/** 不讀遊戲資料的 Sale Mod Analyzer（測試與資料不可用時） */
export const FALLBACK_SALE_MOD_ANALYZER: SaleModAnalyzer = {
  prepare: async () => fallbackSaleModAnalysis(),
};

/** 載入失敗（或 `keep` 判定不完整）的分片不留在快取，下一次 `prepare` 重新讀取 */
function createShardCache() {
  const entries = new Map<string, Promise<unknown>>();
  return <T>(key: string, load: () => Promise<T>, keep?: (value: T) => boolean): Promise<T> => {
    const cached = entries.get(key) as Promise<T> | undefined;
    if (cached) return cached;
    const evict = () => {
      if (entries.get(key) === loading) entries.delete(key);
    };
    const loading = load();
    entries.set(key, loading);
    loading.then((value) => {
      if (keep && !keep(value)) evict();
    }, evict);
    return loading;
  };
}

/** 可缺的分片：載入失敗時警告並回傳 undefined，讓那項分析降級 */
type Optional = <T>(pending: Promise<T>, what: string) => Promise<T | undefined>;

interface OptionalTracker {
  readonly optional: Optional;
  markIncomplete(): void;
  readonly complete: boolean;
}

/** 一次 `prepare` 用的 `optional`；記下是否有分片缺席，缺分片的結果不快取 */
function optionalTracker(): OptionalTracker {
  let complete = true;
  return {
    optional: (pending, what) =>
      pending.catch((error: unknown) => {
        complete = false;
        console.warn(`[MarketAnalytics] 無法載入${what}:`, error);
        return undefined;
      }),
    markIncomplete() {
      complete = false;
    },
    get complete() {
      return complete;
    },
  };
}

const isItemsShard = (data: unknown): boolean => {
  const items =
    typeof data === 'object' && data !== null && !Array.isArray(data)
      ? (data as { items?: unknown }).items
      : undefined;
  return Array.isArray(items) && items.every((entry) => typeof entry === 'string');
};

export function createSaleModAnalyzer(loadJson: LoadJson): SaleModAnalyzer {
  const shard = createShardCache();

  const statMatcher = (version: PoeVersion, locale: string) =>
    shard(`matcher|${version}|${locale}`, () => loadStatMatcher(loadJson, version, locale));

  const tierLadder = (version: PoeVersion) =>
    shard(`tiers|${version}`, async (): Promise<TierLadder> => {
      const json = await loadJson(getModsTiersAssetPath(version));
      if (!isModsTiersArtifact(json)) throw new Error('mods-tiers.json 格式錯誤');
      return { artifact: json, lookups: new Map() };
    });

  const uniqueRanges = (version: PoeVersion) =>
    shard(`uniques|${version}`, async () => {
      const json = await loadJson(getUniquesAssetPath(version));
      if (!isUniquesArtifact(json)) throw new Error('uniques.json 格式錯誤');
      return indexUniquesByName(json);
    });

  /** 每個（版本、語系）的 `items.json` 原檔只讀一次，跨語系對齊共用英文原檔 */
  const rawItemsJson = (version: PoeVersion, locale: string) =>
    shard(`items-json|${version}|${locale}`, async () => {
      const json = await loadJson(getLocaleItemsAssetPath(version, locale));
      if (!isItemsShard(json)) throw new Error('items.json 格式錯誤');
      return json;
    });

  /** 中文傳奇查詢與顯示翻譯共用同一份 `items.json` 對照 */
  const itemNames = (version: PoeVersion, locale: string) =>
    shard(`items|${version}|${locale}`, async () => {
      const [english, localized] = await Promise.all([
        rawItemsJson(version, 'en'),
        rawItemsJson(version, locale),
      ]);
      return alignItemNames(english, localized);
    });

  /** 詞綴譯文內部的補強分片任一失敗時仍降級回傳，但不留快取，下次 `prepare` 重新載入 */
  const modTranslator = (
    version: PoeVersion,
    locale: string,
    names: ItemNameAlignment,
    tracker: OptionalTracker,
  ) =>
    shard(
      `mod-lines|${version}|${locale}`,
      async () => {
        let complete = true;
        const trackedLoad: LoadJson = (path) =>
          loadJson(path).catch((error: unknown) => {
            complete = false;
            throw error;
          });
        const translator = await loadModLineTranslator(trackedLoad, {
          version,
          locale,
          toLocalizedName: (english) => names.toLocalizedExact.get(english),
        });
        return { translator, complete };
      },
      ({ complete }) => complete,
    ).then((result) => {
      if (!result.complete) tracker.markIncomplete();
      return result.translator;
    });

  const nameParts = (version: PoeVersion, locale: string) =>
    shard(`name-parts|${version}|${locale}`, () => loadItemNameParts(loadJson, version, locale));

  /** 物品名稱對照是必要的；詞綴譯文與前後綴譯名載不到就少翻幾種文字 */
  const localizerOf = async (version: PoeVersion, locale: string, tracker: OptionalTracker) => {
    const { optional } = tracker;
    // 前後綴譯名不依賴物品對照，和物品譯名同時開始載入
    const partsLoad = optional(nameParts(version, locale), '物品前後綴譯名，改顯示原文');
    const names = await optional(itemNames(version, locale), '物品譯名，改顯示原文');
    if (!names) return UNTRANSLATED_SALE_TEXT;
    const [mods, parts] = await Promise.all([
      optional(modTranslator(version, locale, names, tracker), '詞綴譯文，改顯示原文'),
      partsLoad,
    ]);
    return createSaleTextLocalizer({ items: names.toLocalized, mods, ...parts });
  };

  /** 分片全部載入成功的分析器依（版本、文字語系、顯示語言）重用，傳奇範圍與逐筆結果不必重算 */
  const preparedCache = new Map<string, PreparedSaleModAnalyzer>();

  return {
    async prepare(version, realm, displayLocale) {
      const textLocale = ITEM_TEXT_LOCALE[realm];
      // 台服、騰訊服的物品快照本來就是中文，只有英文快照依顯示語言翻譯
      const translate = textLocale === 'en' && TRANSLATED_SALE_TEXT_LOCALES.includes(displayLocale);
      const cacheKey = `${version}|${textLocale}|${translate ? displayLocale : '-'}`;
      const cached = preparedCache.get(cacheKey);
      if (cached) return cached;

      const tracker = optionalTracker();
      const { optional } = tracker;
      const matcherLoad = optional(statMatcher(version, textLocale), '詞綴資料，改用文字句型比對');
      const [localizer, matcher, englishMatcher, tiers, byName, names] = await Promise.all([
        translate ? localizerOf(version, displayLocale, tracker) : UNTRANSLATED_SALE_TEXT,
        matcherLoad,
        textLocale === 'en'
          ? matcherLoad
          : optional(statMatcher(version, 'en'), '英文詞綴資料，不顯示擲值'),
        optional(tierLadder(version), '詞綴階級資料，不顯示階級'),
        optional(uniqueRanges(version), '傳奇詞綴範圍，不顯示擲值'),
        textLocale === 'en'
          ? undefined
          : optional(itemNames(version, textLocale), '傳奇英文名稱，不顯示擲值'),
      ]);
      const canRoll = byName && englishMatcher && (textLocale === 'en' || names);
      const prepared = createPrepared({
        localizer,
        matcher,
        tiers,
        uniques: canRoll
          ? { byName, matcher: englishMatcher, toEnglish: names?.toEnglish }
          : undefined,
      });
      if (tracker.complete) preparedCache.set(cacheKey, prepared);
      return prepared;
    },
  };
}
