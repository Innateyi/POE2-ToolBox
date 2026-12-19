import { t } from '@/utils/i18n';
import { decodeRepeatedly, parseTradePath, type PoeVersion } from '@/utils/trade-context';
import {
  isLegacyTradeSearchUrl,
  parseTradeSearchUrl,
  stripLiveSuffix,
} from '@/utils/trade-search-identity';
import {
  decodeTradeSearchUrl,
  extractQueryMetadata,
  isGenericTradePageTitle,
} from '@/utils/trade-url-codec';
import { loadTradeDictionaries, translateStatLines } from '@/utils/trade-stat-dictionary';
import type { HistoryEntry } from '@/utils/search-records';

export type HistoryTimeGroupKey = 'today' | 'yesterday' | 'last7Days' | 'older';

export interface HistoryTimeGroup {
  key: HistoryTimeGroupKey;
  entries: HistoryEntry[];
}

export interface HistoryUrlMeta {
  readonly isLive: boolean;
  readonly isLegacy: boolean;
  readonly league: string | null;
  readonly cleanUrl: string;
  readonly identity: ReturnType<typeof parseTradeSearchUrl>;
}

/** 一次解析單一歷史網址的常用屬性（是否 live、是否舊格式、所屬聯盟、正規化網址與搜尋身分），供外層快取重用。 */
export function parseHistoryUrlMeta(urlValue: string): HistoryUrlMeta {
  const cleanUrl = stripLiveSuffix(urlValue);
  return {
    isLive: isLiveTradeSearchUrl(urlValue),
    isLegacy: isLegacyTradeSearchUrl(urlValue),
    league: extractTradeLeagueFromUrl(urlValue),
    cleanUrl,
    identity: parseTradeSearchUrl(cleanUrl),
  };
}

/** 由預先解析好的歷史網址聯盟與目前頁面聯盟決定是否顯示跨聯盟徽章。 */
export function resolveOtherLeagueLabel(
  entryLeague: string | null,
  currentLeague?: string | null,
): string | null {
  const activeLeague = currentLeague?.trim().replace(/\s+/g, ' ');
  if (!entryLeague || !activeLeague) return null;
  if (entryLeague.toLowerCase() === activeLeague.toLowerCase()) return null;
  return entryLeague;
}

/** 以已解析的目前頁面身分比對歷史項目是否為目前頁面，避免每列重複解析網址。 */
export function matchesCurrentHistoryPage(
  meta: HistoryUrlMeta,
  currentCleanUrl: string,
  currentIdentity: ReturnType<typeof parseTradeSearchUrl>,
): boolean {
  if (!meta.cleanUrl || !currentCleanUrl) return false;
  if (meta.identity && currentIdentity) {
    return (
      meta.identity.gameVersion === currentIdentity.gameVersion &&
      meta.identity.league === currentIdentity.league &&
      meta.identity.searchId === currentIdentity.searchId
    );
  }
  return meta.cleanUrl === currentCleanUrl;
}

export interface HistoryRowView {
  readonly entry: HistoryEntry;
  readonly name: string;
  readonly criteriaHint: string;
  readonly isCurrent: boolean;
  readonly isLive: boolean;
  readonly isLegacy: boolean;
  readonly otherLeague: string | null;
  readonly formattedTime: string;
  readonly bookmarked: boolean;
}

export interface HistoryRowGroupView {
  readonly key: HistoryTimeGroupKey;
  readonly rows: readonly HistoryRowView[];
}

/** 格式化歷史紀錄時間戳記為相對或精簡時間 */
export function formatHistoryTimestamp(
  timestamp?: number | string,
  nowMs: number = Date.now(),
): string {
  if (!timestamp) return '';
  try {
    const date = new Date(timestamp);
    const diffMs = nowMs - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return t('tools.time.justNow');
    if (diffMins < 60) return t('tools.time.minutesAgo', { count: diffMins });
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return t('tools.time.hoursAgo', { count: diffHours });
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return t('tools.time.daysAgo', { count: diffDays });
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${m}-${d} ${hh}:${mm}`;
  } catch {
    return '';
  }
}

export function buildGroupedHistoryViews(input: {
  groups: readonly HistoryTimeGroup[];
  getUrlMeta: (url: string) => HistoryUrlMeta;
  matchedById: ReadonlyMap<string, { name: string } | undefined>;
  disambiguationIds: ReadonlySet<string>;
  criteriaHintByUrl: Readonly<Record<string, string>>;
  currentPageMeta: HistoryUrlMeta;
  nowMs?: number;
}): HistoryRowGroupView[] {
  const {
    groups,
    getUrlMeta,
    matchedById,
    disambiguationIds,
    criteriaHintByUrl,
    currentPageMeta,
    nowMs = Date.now(),
  } = input;
  return groups.map((group) => ({
    key: group.key,
    rows: group.entries.map((entry) => {
      const meta = getUrlMeta(entry.url);
      const matched = matchedById.get(entry.id);
      return {
        entry,
        name: matched ? matched.name : entry.name,
        criteriaHint: disambiguationIds.has(entry.id) ? (criteriaHintByUrl[entry.url] ?? '') : '',
        isCurrent: matchesCurrentHistoryPage(
          meta,
          currentPageMeta.cleanUrl,
          currentPageMeta.identity,
        ),
        isLive: meta.isLive,
        isLegacy: meta.isLegacy,
        otherLeague: resolveOtherLeagueLabel(meta.league, currentPageMeta.league),
        formattedTime: formatHistoryTimestamp(entry.visitedAt, nowMs),
        bookmarked: Boolean(matched),
      };
    }),
  }));
}

export function isLiveTradeSearchUrl(urlValue: string): boolean {
  if (typeof urlValue !== 'string' || !urlValue) return false;
  try {
    const url = new URL(urlValue);
    const parts = url.pathname.split('/').filter(Boolean);
    return parts.at(-1)?.toLowerCase() === 'live';
  } catch {
    return /\/live\/?(\?.*)?$/i.test(urlValue);
  }
}

export function extractTradeLeagueFromUrl(urlValue: string): string | null {
  if (typeof urlValue !== 'string' || !urlValue) return null;
  try {
    const url = new URL(urlValue);
    const path = parseTradePath(url.pathname, url.hostname);
    if (!path || path.leagueIndex === undefined) return null;
    const raw = decodeRepeatedly(path.parts[path.leagueIndex] || '')
      .trim()
      .replace(/\s+/g, ' ');
    return raw || null;
  } catch {
    return null;
  }
}

export function getOtherLeagueLabel(
  entryUrl: string,
  currentLeague?: string | null,
): string | null {
  const entryLeague = extractTradeLeagueFromUrl(entryUrl);
  const activeLeague = currentLeague?.trim().replace(/\s+/g, ' ');
  if (!entryLeague || !activeLeague) return null;
  if (entryLeague.toLowerCase() === activeLeague.toLowerCase()) return null;
  return entryLeague;
}

export function isCurrentHistoryEntry(entryUrl: string, currentPageUrl: string): boolean {
  if (!entryUrl || !currentPageUrl) return false;
  const entryIdentity = parseTradeSearchUrl(entryUrl);
  const currentIdentity = parseTradeSearchUrl(currentPageUrl);
  if (entryIdentity && currentIdentity) {
    return (
      entryIdentity.gameVersion === currentIdentity.gameVersion &&
      entryIdentity.league === currentIdentity.league &&
      entryIdentity.searchId === currentIdentity.searchId
    );
  }
  return stripLiveSuffix(entryUrl) === stripLiveSuffix(currentPageUrl);
}

export function groupHistoryEntriesByTime(
  entries: readonly HistoryEntry[],
  nowMs: number = Date.now(),
): HistoryTimeGroup[] {
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const startOfLast7Days = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();

  const buckets: Record<HistoryTimeGroupKey, HistoryEntry[]> = {
    today: [],
    yesterday: [],
    last7Days: [],
    older: [],
  };

  for (const entry of entries) {
    const ts = entry.visitedAt;
    if (typeof ts === 'number' && Number.isFinite(ts)) {
      if (ts >= startOfToday) {
        buckets.today.push(entry);
      } else if (ts >= startOfYesterday) {
        buckets.yesterday.push(entry);
      } else if (ts >= startOfLast7Days) {
        buckets.last7Days.push(entry);
      } else {
        buckets.older.push(entry);
      }
    } else {
      buckets.older.push(entry);
    }
  }

  const order: HistoryTimeGroupKey[] = ['today', 'yesterday', 'last7Days', 'older'];
  return order
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, entries: buckets[key] }));
}

export function findDisambiguationEntryIds(
  entries: readonly HistoryEntry[],
  getDisplayName: (entry: HistoryEntry) => string,
  version: PoeVersion,
): Set<string> {
  const nameCounts = new Map<string, number>();
  const resolvedNames = new Map<string, string>();

  for (const entry of entries) {
    const displayName = getDisplayName(entry).trim();
    resolvedNames.set(entry.id, displayName);
    const normalized = displayName.toLowerCase();
    nameCounts.set(normalized, (nameCounts.get(normalized) ?? 0) + 1);
  }

  const result = new Set<string>();
  for (const entry of entries) {
    if (isLegacyTradeSearchUrl(entry.url)) continue;
    const displayName = resolvedNames.get(entry.id) ?? '';
    const count = nameCounts.get(displayName.toLowerCase()) ?? 0;
    if (count > 1 || isGenericTradePageTitle(displayName, version)) {
      result.add(entry.id);
    }
  }
  return result;
}

function formatPriceHint(price: any): string | null {
  if (!price || typeof price !== 'object') return null;
  const min = price.min !== undefined && price.min !== null && price.min !== '' ? price.min : null;
  const max = price.max !== undefined && price.max !== null && price.max !== '' ? price.max : null;
  if (min === null && max === null) return null;
  const currency =
    typeof price.option === 'string' && price.option.trim() ? ` ${price.option.trim()}` : '';
  if (min !== null && max !== null) return `${min}–${max}${currency}`;
  if (max !== null) return `≤ ${max}${currency}`;
  return `≥ ${min}${currency}`;
}

function formatStatHint(
  stat: { id: string; min?: number; max?: number },
  version: PoeVersion,
): string {
  const label = translateStatLines(stat.id, version)[0] ?? stat.id;
  const cleanLabel = label.replace(/#/g, '').replace(/\s+/g, ' ').trim();
  const hasMin = stat.min !== undefined && stat.min !== null;
  const hasMax = stat.max !== undefined && stat.max !== null;
  if (hasMin && hasMax) return `${cleanLabel} (${stat.min}–${stat.max})`;
  if (hasMin) return `${cleanLabel} ≥ ${stat.min}`;
  if (hasMax) return `${cleanLabel} ≤ ${stat.max}`;
  return cleanLabel;
}

function normalizeComparableText(text: string): string {
  return text
    .replace(/[()（）\[\]【】]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function formatHistoryCriteriaHintFromQuery(
  query: unknown,
  version: PoeVersion,
  displayName?: string,
): string {
  const meta = extractQueryMetadata(query, version);
  const parts: string[] = [];

  const priceFilter = meta.filters.find(
    (f) => f.sectionKey === 'trade_filters' && f.fieldKey === 'price',
  );
  const priceHint = priceFilter ? formatPriceHint(priceFilter.value) : null;
  if (priceHint) parts.push(priceHint);

  for (const stat of meta.stats) {
    if (parts.length >= 2) break;
    const hint = formatStatHint(stat, version);
    if (hint) parts.push(hint);
  }

  if (parts.length === 0 && meta.suggestedName?.trim()) {
    const candidate = meta.suggestedName.trim();
    const isSameAsTitle =
      Boolean(displayName) &&
      normalizeComparableText(candidate) === normalizeComparableText(displayName!);
    if (!isSameAsTitle) {
      parts.push(candidate);
    }
  }

  return parts.slice(0, 2).join(' · ');
}

export async function deriveHistoryCriteriaHint(
  url: string,
  version: PoeVersion,
  displayName?: string,
): Promise<string> {
  if (!url) return '';
  const batch = await deriveHistoryCriteriaHintsBatch([{ url, displayName }], version);
  return batch[url] ?? '';
}

export async function deriveHistoryCriteriaHintsBatch(
  items: ReadonlyArray<{ url: string; displayName?: string }>,
  version: PoeVersion,
): Promise<Record<string, string>> {
  const results: Record<string, string> = {};
  const validItems: Array<{ url: string; displayName?: string }> = [];
  for (const item of items) {
    if (!item.url || isLegacyTradeSearchUrl(item.url)) {
      if (item.url) results[item.url] = '';
      continue;
    }
    validItems.push(item);
  }
  if (validItems.length === 0) return results;

  const [, decodedList] = await Promise.all([
    loadTradeDictionaries(version).catch(() => {}),
    Promise.all(validItems.map((item) => decodeTradeSearchUrl(item.url).catch(() => null))),
  ]);

  for (let i = 0; i < validItems.length; i++) {
    const item = validItems[i];
    const decoded = decodedList[i];
    if (!decoded) {
      results[item.url] = '';
      continue;
    }
    try {
      results[item.url] = formatHistoryCriteriaHintFromQuery(
        decoded.query,
        version,
        item.displayName,
      );
    } catch {
      results[item.url] = '';
    }
  }

  return results;
}
