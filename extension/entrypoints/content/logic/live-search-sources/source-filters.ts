import { buildFolderTree, type FolderTreeNode } from '@/utils/bookmark-folder-tree';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  getTradeSearchCanonicalKey,
  isLegacySearchId,
  isLegacyTradeSearchUrl,
  parseTradeSearchUrl,
  stripLiveSuffix,
  type ParsedTradeSearchIdentity,
} from '@/utils/trade-search-identity';
import type { LiveSearchSubscriptionStatus } from '@/utils/live-search-contract';
import {
  buildTradeRootUrl,
  DEFAULT_TRADE_ORIGIN,
  getSupportedTradeOrigin,
} from '@/utils/trade-realms';
import {
  PREVIOUS_SOURCE_ID_PREFIX,
  SESSION_SOURCE_ID_PREFIX,
  type LiveSearchPrimaryContext,
  type LiveSearchSourceCompatibility,
  type LiveSearchSourceFilterOptions,
  type LiveSearchSourceGroup,
  type LiveSearchSourceItem,
  type LiveSearchSourceStatusFilter,
} from './types';

export function sameLeague(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

export function formatLiveSearchDisplayVersion(version: PoeVersion): string {
  return version === 'poe2' ? 'PoE 2' : 'PoE 1';
}

export function formatLiveSearchDisplayLeague(league: string): string {
  const trimmed = league.trim();
  if (!trimmed) return trimmed;
  if (/^[a-z0-9\s-]+$/.test(trimmed)) {
    return trimmed.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return trimmed;
}

export function buildCanonicalTradeSearchUrl(
  gameVersion: PoeVersion,
  league: string,
  searchId: string,
  origin?: string,
): string {
  const currentOrigin = getSupportedTradeOrigin(origin) ?? DEFAULT_TRADE_ORIGIN;
  const cleanLeague = encodeURIComponent(league.trim());
  const cleanSearchId = encodeURIComponent(searchId.trim());
  const realmSegment = gameVersion === 'poe2' ? '/poe2' : '';
  return `${buildTradeRootUrl(currentOrigin, gameVersion)}/search${realmSegment}/${cleanLeague}/${cleanSearchId}`;
}

/**
 * 依據來源 Canonical Identity 與 PrimaryViewSnapshot 判定來源相容性
 * 屬於 preflight / presentation projection，最終權威仍由 LiveSearchPrimaryRuntime 持有
 */
export function evaluateLiveSearchSourceCompatibility(
  parsed: ParsedTradeSearchIdentity | null | undefined,
  primaryContext: LiveSearchPrimaryContext,
  /** 來源網址（已去除 /live）；提供時只對 `/search/` 路由判定舊式短碼，避免誤判通貨兌換。 */
  sourceUrl?: string,
): {
  compatibility: LiveSearchSourceCompatibility;
  compatibilityMessage?: string;
} {
  if (!parsed) {
    return {
      compatibility: 'invalid-url',
      compatibilityMessage: t('liveSearch.error.bookmarkInvalidUrl'),
    };
  }

  const isLegacy =
    sourceUrl === undefined ? isLegacySearchId(parsed.searchId) : isLegacyTradeSearchUrl(sourceUrl);
  if (isLegacy) {
    return {
      compatibility: 'invalid-url',
      compatibilityMessage: t('liveSearch.error.legacyShortCode'),
    };
  }

  if (parsed.gameVersion !== primaryContext.gameVersion) {
    return {
      compatibility: 'wrong-version',
      compatibilityMessage: t('liveSearch.error.wrongVersion', {
        searchVersion: formatLiveSearchDisplayVersion(parsed.gameVersion),
        consoleVersion: formatLiveSearchDisplayVersion(primaryContext.gameVersion),
      }),
    };
  }

  const lockedLeague = primaryContext.runtimeLeague?.trim();
  if (lockedLeague && !sameLeague(parsed.league, lockedLeague)) {
    return {
      compatibility: 'wrong-league',
      compatibilityMessage: t('liveSearch.error.lockedLeagueMismatch', {
        consoleLeague: formatLiveSearchDisplayLeague(lockedLeague),
        searchLeague: formatLiveSearchDisplayLeague(parsed.league),
      }),
    };
  }

  return {
    compatibility: 'compatible',
  };
}

export function matchesLiveSearchSourceStatusFilter(
  status: LiveSearchSubscriptionStatus | undefined,
  statusFilter: LiveSearchSourceStatusFilter = 'all',
): boolean {
  if (statusFilter === 'all') return true;
  if (statusFilter === 'enabled') {
    return status === 'connecting' || status === 'active' || status === 'reconnecting';
  }
  if (statusFilter === 'error') {
    return status === 'error';
  }
  if (statusFilter === 'disabled') {
    return !status || status === 'idle' || status === 'closed';
  }
  return true;
}

/** 依與篩選完全一致的規則統計各狀態頁籤的連線數 */
export function countLiveSearchSourceStatuses(
  groups: readonly LiveSearchSourceGroup[],
): Record<LiveSearchSourceStatusFilter, number> {
  const counts: Record<LiveSearchSourceStatusFilter, number> = {
    all: 0,
    enabled: 0,
    disabled: 0,
    error: 0,
  };
  for (const group of groups) {
    for (const item of group.items) {
      counts.all += 1;
      if (matchesLiveSearchSourceStatusFilter(item.status, 'error')) {
        counts.error += 1;
      } else if (matchesLiveSearchSourceStatusFilter(item.status, 'enabled')) {
        counts.enabled += 1;
      } else if (matchesLiveSearchSourceStatusFilter(item.status, 'disabled')) {
        counts.disabled += 1;
      }
    }
  }
  return counts;
}

export function filterLiveSearchConnectionItems(
  items: readonly LiveSearchSourceItem[],
  options?: LiveSearchSourceFilterOptions,
): LiveSearchSourceItem[] {
  const query = options?.query?.trim().toLowerCase() ?? '';
  const statusFilter = options?.statusFilter ?? 'all';
  return items.filter((item) => {
    const status = item.status;
    if (!matchesLiveSearchSourceStatusFilter(status, statusFilter)) {
      return false;
    }
    if (!query) return true;
    const nameMatches = item.name.toLowerCase().includes(query);
    const groupNameMatches = (item.groupName ?? '').toLowerCase().includes(query);
    const urlMatches = item.url.toLowerCase().includes(query);
    const searchIdMatches = item.canonicalIdentity?.searchId.toLowerCase().includes(query) ?? false;
    return nameMatches || groupNameMatches || urlMatches || searchIdMatches;
  });
}

type OrderedSourceGroup = LiveSearchSourceGroup & { order: number };

function buildBookmarkSourceGroupTree(
  bookmarkGroups: readonly LiveSearchSourceGroup[],
): FolderTreeNode<OrderedSourceGroup>[] {
  const ordered: OrderedSourceGroup[] = bookmarkGroups.map((g, index) => ({
    ...g,
    order: typeof g.order === 'number' ? g.order : index,
  }));
  return buildFolderTree(ordered);
}

/**
 * 取得指定資料夾（或自訂群組）完整 subtree 內的所有搜尋來源項目（依 canonical pre-order 排序）
 */
export function getLiveSearchGroupSubtreeItems(
  groups: readonly LiveSearchSourceGroup[],
  groupId: string,
): LiveSearchSourceItem[] {
  const target = groups.find((g) => g.id === groupId);
  if (!target) return [];
  if (target.kind === 'custom') {
    return [...(target.items ?? [])];
  }

  const bookmarkGroups = groups.filter((g) => (g.kind ?? 'bookmark') !== 'custom');
  const tree = buildBookmarkSourceGroupTree(bookmarkGroups);

  function findTargetNode(
    nodes: FolderTreeNode<OrderedSourceGroup>[],
  ): FolderTreeNode<OrderedSourceGroup> | null {
    for (const node of nodes) {
      if (node.folder.id === groupId) return node;
      if (node.children.length > 0) {
        const found = findTargetNode(node.children);
        if (found) return found;
      }
    }
    return null;
  }

  const targetNode = findTargetNode(tree);
  if (!targetNode) {
    return [...(target.items ?? [])];
  }

  const items: LiveSearchSourceItem[] = [];
  function collectSubtree(node: FolderTreeNode<OrderedSourceGroup>) {
    const directItems = node.folder.items ?? [];
    items.push(...directItems);
    for (const child of node.children) {
      collectSubtree(child);
    }
  }

  collectSubtree(targetNode);
  return items;
}

/**
 * 取得指定資料夾（或自訂群組）完整 subtree 內的所有搜尋來源 ID（依 canonical pre-order 排序）
 */
export function getLiveSearchGroupSubtreeSourceIds(
  groups: readonly LiveSearchSourceGroup[],
  groupId: string,
): string[] {
  return getLiveSearchGroupSubtreeItems(groups, groupId).map((item) => item.id);
}

function filterDirectItemsForGroup(
  items: readonly LiveSearchSourceItem[],
  query: string,
  statusFilter: LiveSearchSourceStatusFilter,
  folderMatched: boolean,
): LiveSearchSourceItem[] {
  return items.filter((item) => {
    const status = item.status;
    if (!matchesLiveSearchSourceStatusFilter(status, statusFilter)) {
      return false;
    }
    if (!query) {
      return true;
    }
    if (folderMatched) {
      return true;
    }
    const nameMatches = item.name.toLowerCase().includes(query);
    const groupNameMatches = (item.groupName ?? '').toLowerCase().includes(query);
    const urlMatches = item.url.toLowerCase().includes(query);
    const searchIdMatches = item.canonicalIdentity?.searchId.toLowerCase().includes(query) ?? false;

    return nameMatches || groupNameMatches || urlMatches || searchIdMatches;
  });
}

export function filterLiveSearchSourceGroups(
  groups: readonly LiveSearchSourceGroup[],
  options?: LiveSearchSourceFilterOptions,
): LiveSearchSourceGroup[] {
  const query = options?.query?.trim().toLowerCase() ?? '';
  const statusFilter = options?.statusFilter ?? 'all';

  const bookmarkGroups = groups.filter((g) => (g.kind ?? 'bookmark') !== 'custom');
  const customGroups = groups.filter((g) => g.kind === 'custom');

  const tree = buildBookmarkSourceGroupTree(bookmarkGroups);

  function filterFolderNodes(
    nodes: FolderTreeNode<OrderedSourceGroup>[],
    ancestorFolderMatched: boolean,
  ): LiveSearchSourceGroup[] {
    const result: LiveSearchSourceGroup[] = [];

    for (const node of nodes) {
      const selfFolderMatches = query !== '' && node.folder.name.toLowerCase().includes(query);
      const inMatchedFolderSubtree = ancestorFolderMatched || selfFolderMatches;
      const rawItems = node.folder.items ?? [];
      const matchingDirectItems = filterDirectItemsForGroup(
        rawItems,
        query,
        statusFilter,
        inMatchedFolderSubtree,
      );
      const retainedChildren = filterFolderNodes(node.children, inMatchedFolderSubtree);

      if (matchingDirectItems.length > 0 || retainedChildren.length > 0) {
        result.push({
          ...node.folder,
          parentId: node.depth === 0 ? undefined : node.folder.parentId,
          depth: node.depth,
          items: matchingDirectItems,
        });
        result.push(...retainedChildren);
      }
    }

    return result;
  }

  const filteredGroups = filterFolderNodes(tree, false);

  for (const group of customGroups) {
    const folderMatches = query !== '' && group.name.toLowerCase().includes(query);
    const rawItems = group.items ?? [];
    const matchingItems = filterDirectItemsForGroup(rawItems, query, statusFilter, folderMatches);
    if (matchingItems.length > 0) {
      filteredGroups.push({
        ...group,
        depth: 0,
        items: matchingItems,
      });
    }
  }

  return filteredGroups;
}

export function extractSectionSourceCanonicalKey(sourceId: string): string | null {
  const trimmed = sourceId.trim();
  if (trimmed.startsWith(PREVIOUS_SOURCE_ID_PREFIX)) {
    return trimmed.slice(PREVIOUS_SOURCE_ID_PREFIX.length);
  }
  if (trimmed.startsWith(SESSION_SOURCE_ID_PREFIX)) {
    return trimmed.slice(SESSION_SOURCE_ID_PREFIX.length);
  }
  return null;
}

export function getBookmarkCanonicalKey(bookmark: { url: string }): string | null {
  const parsed = parseTradeSearchUrl(stripLiveSuffix(bookmark.url));
  return parsed ? getTradeSearchCanonicalKey(parsed) : null;
}
