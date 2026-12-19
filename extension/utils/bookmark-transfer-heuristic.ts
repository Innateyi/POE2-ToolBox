import { BookmarkTransferInputError } from './bookmark-transfer-errors';
import {
  looksLikeHtmlBookmarks,
  parseHtmlBookmarks,
  parseTextBookmarks,
  type HeuristicRawBookmark as RawBookmark,
  type HeuristicRawFolder as RawFolder,
} from './bookmark-transfer-heuristic-text';
import {
  FALLBACK_LEAGUE,
  MAX_ENDPOINT_LENGTH,
  buildTransferTradeUrl,
  decodeTftBase64,
  sanitizeTransferName,
} from './bookmark-transfer-tft';
import { matchClosestFolderColor, matchClosestFolderIcon } from './folder-icons';
import { isValidPoeCdnImageUrl } from './poe-cdn-url';
import type { PoeVersion } from './trade-context';
import { parseTradeSearchUrl, stripLiveSuffix } from './trade-search-identity';
import type {
  BookmarkTransferFolder,
  BookmarkTransferItem,
  BookmarkTransferPayloadV2,
} from './bookmark-transfer';

export interface HeuristicBookmarkParseOptions {
  gameVersion?: PoeVersion;
  fallbackLeague?: string;
  defaultFolderName?: string;
}

const DEFAULT_FOLDER_NAME = '匯入的書籤';
const MAX_JSON_DEPTH = 32;

const LINE_DELIMITER_PATTERN = /^-{3,}$/;
const SHORT_PREFIX_PATTERN = /^\d+:/;
const COMPACT_LOCATION_PATTERN = /^(?:([12]):)?(search|exchange):([^/?#\s]+)$/;

const SKIPPED_KEY_PATTERN =
  /(history|setting|pref|localstorage|sessionstorage|cache|telemetry|uistring)/;
// 鍵名比對一律先正規化（小寫、去符號），並包含常見縮寫別名（如 tit、icn、ver）。
const EXACT_NAME_KEYS = new Set(['name', 'title', 'tit', 'label', 'caption', 'text']);
/** 明確代表搜尋代碼的鍵；`code`、`hash` 等泛用鍵只在值像官方 gzip 搜尋代碼（`H4sI…`）時採用。 */
const EXACT_ENDPOINT_KEYS = new Set(['searchid', 'endpoint', 'slug', 'queryid', 'tradeid']);
/** 明確代表遊戲版本的鍵：任何層級都可讀取並往下繼承。 */
const STRONG_VERSION_KEYS = new Set(['poeversion', 'gameversion', 'game', 'poe', 'poegame']);
/** 語意含糊的鍵（可能是格式版本）：只在書籤本身或具名資料夾上讀取。 */
const WEAK_VERSION_KEYS = new Set(['version', 'ver']);
const EXACT_TYPE_KEYS = new Set(['type', 'tradetype', 'searchtype', 'kind']);
const EXACT_PARENT_KEYS = new Set(['parentid', 'parentfolderid', 'parentgroupid']);
const EXACT_FOLDER_REF_KEYS = new Set(['folderid', 'groupid', 'parentfolderid', 'collectionid']);
const EXACT_ICON_KEYS = new Set(['icon', 'icn', 'foldericon', 'avatar']);
const EXACT_COLOR_KEYS = new Set(['color', 'colour', 'foldercolor', 'tint']);

export function parseHeuristicBookmarkTransfer(
  input: string,
  options: HeuristicBookmarkParseOptions = {},
): BookmarkTransferPayloadV2 | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;

  let root: RawFolder | undefined;
  if (looksLikeHtmlBookmarks(trimmed)) {
    root = parseHtmlBookmarks(trimmed, toRawBookmark);
  } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const jsonResult = parseGenericJsonBookmarks(trimmed, options);
    if (jsonResult === 'rejected-legacy') return undefined;
    root = jsonResult;
  } else {
    const base64Values = unwrapBase64JsonLines(trimmed);
    if (base64Values && base64Values.length > 0) {
      root = parseGenericJsonValue(base64Values, options);
    }
  }

  if (!root || countRawBookmarks(root) === 0) {
    root = parseTextBookmarks(trimmed, toRawBookmark);
  }

  if (!root || countRawBookmarks(root) === 0) {
    return undefined;
  }

  return finalizeHeuristicTree(root, options);
}

// ── Two-Phase Generic JSON Flattening & Fuzzy Extraction ─────────

function parseGenericJsonBookmarks(
  input: string,
  options: HeuristicBookmarkParseOptions,
): RawFolder | 'rejected-legacy' | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return undefined;
  }
  // Legacy PoeXD JSON backups are intentionally rejected per ADR-0007.
  if (isObject(parsed) && parsed.kind === 'poexd-bookmarks') {
    return 'rejected-legacy';
  }
  return parseGenericJsonValue(parsed, options);
}

function unwrapBase64JsonLines(input: string): unknown[] | undefined {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !LINE_DELIMITER_PATTERN.test(line));
  if (lines.length === 0) return undefined;

  const decoded: unknown[] = [];
  for (const line of lines) {
    const body = SHORT_PREFIX_PATTERN.test(line) ? line.slice(line.indexOf(':') + 1) : line;
    if (body.length < 4 || /[\s]/.test(body)) continue;
    const json = tryDecodeBase64Json(body);
    if (json !== undefined && !(isObject(json) && json.kind === 'poexd-bookmarks')) {
      decoded.push(json);
    }
  }
  return decoded.length > 0 ? decoded : undefined;
}

function tryDecodeBase64Json(encoded: string): unknown {
  try {
    return JSON.parse(decodeTftBase64(encoded));
  } catch {
    // Fall back to Latin-1 base64 decoding for legacy single-byte exports.
    try {
      return JSON.parse(atob(encoded));
    } catch {
      return undefined;
    }
  }
}

function parseGenericJsonValue(parsed: unknown, options: HeuristicBookmarkParseOptions): RawFolder {
  const fallbackLeague = options.fallbackLeague?.trim() || FALLBACK_LEAGUE;
  const visited = new WeakSet<object>();
  const root: RawFolder = { bookmarks: [], folders: [] };
  const folderById = new Map<string, RawFolder>();
  const allIdFolders: RawFolder[] = [];
  const attachedFolders = new Set<RawFolder>();
  const linkedBookmarks: RawBookmark[] = [];

  // Phase 1: Flatten & extract bookmarks and candidate folders without assuming any schema.
  const walk = (
    node: unknown,
    target: RawFolder,
    depth: number,
    inheritedVersion: PoeVersion | undefined,
  ) => {
    if (depth > MAX_JSON_DEPTH || node === null || node === undefined) return;

    if (typeof node === 'string') {
      const bookmark = toRawBookmark(node, '');
      if (bookmark) target.bookmarks.push(bookmark);
      return;
    }

    if (Array.isArray(node)) {
      if (visited.has(node)) return;
      visited.add(node);
      for (const entry of node) {
        walk(entry, target, depth + 1, inheritedVersion);
      }
      return;
    }

    if (!isObject(node) || visited.has(node)) return;
    visited.add(node);

    const directBookmark = extractFuzzyJsonBookmark(node, inheritedVersion, fallbackLeague);
    if (directBookmark) {
      if (directBookmark.folderId) {
        linkedBookmarks.push(directBookmark);
      } else {
        target.bookmarks.push(directBookmark);
      }
      return;
    }

    const folderId = readFuzzyEntityId(node);
    const parentId = readFuzzyParentId(node);
    const folderName = readFuzzyName(node);
    const nodeVersion =
      readFuzzyGameVersion(node, { allowWeakKeys: folderName !== undefined }) ?? inheritedVersion;
    const rawIcon = readFuzzyIcon(node);
    const rawColor = readFuzzyColor(node);

    let nextTarget = target;
    let createdContainer: RawFolder | undefined;

    if (folderName && folderId && !folderById.has(folderId)) {
      const folder: RawFolder = {
        id: folderId,
        parentId,
        name: folderName,
        rawIcon,
        rawColor,
        bookmarks: [],
        folders: [],
      };
      folderById.set(folderId, folder);
      allIdFolders.push(folder);
      if (target !== root && !parentId) {
        target.folders.push(folder);
        attachedFolders.add(folder);
      }
      nextTarget = folder;
    } else if (folderName) {
      createdContainer = { name: folderName, rawIcon, rawColor, bookmarks: [], folders: [] };
      nextTarget = createdContainer;
    }

    for (const [key, value] of Object.entries(node)) {
      if (shouldSkipBackupKey(key)) continue;
      if (typeof value === 'string') {
        const bookmark = toRawBookmark(value, '');
        if (bookmark) nextTarget.bookmarks.push(bookmark);
      } else if (value && typeof value === 'object') {
        walk(value, nextTarget, depth + 1, nodeVersion);
      }
    }

    if (createdContainer && countRawBookmarks(createdContainer) > 0) {
      target.folders.push(createdContainer);
    }
  };

  // 完全沒有版本線索時，退回匯入目標的遊戲版本。
  walk(parsed, root, 0, options.gameVersion);

  // Phase 2: Reconnect relational bookmarks and parentId hierarchies; empty candidates are pruned later.
  for (const bookmark of linkedBookmarks) {
    const targetFolder = bookmark.folderId ? folderById.get(bookmark.folderId) : undefined;
    if (targetFolder) {
      targetFolder.bookmarks.push(bookmark);
    } else {
      root.bookmarks.push(bookmark);
    }
  }

  for (const folder of allIdFolders) {
    if (
      !attachedFolders.has(folder) &&
      folder.parentId &&
      folder.parentId !== folder.id &&
      folderById.has(folder.parentId) &&
      !createsFolderCycle(folder, folder.parentId, folderById)
    ) {
      folderById.get(folder.parentId)!.folders.push(folder);
      attachedFolders.add(folder);
    }
  }

  for (const folder of allIdFolders) {
    if (!attachedFolders.has(folder)) {
      root.folders.push(folder);
    }
  }

  return root;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function shouldSkipBackupKey(key: string): boolean {
  const norm = normalizeKey(key);
  return norm === 'log' || norm === 'logs' || SKIPPED_KEY_PATTERN.test(norm);
}

function createsFolderCycle(
  folder: RawFolder,
  parentId: string,
  folderById: Map<string, RawFolder>,
): boolean {
  const seen = new Set<string>(folder.id ? [folder.id] : []);
  let currentId: string | undefined = parentId;
  while (currentId) {
    if (seen.has(currentId)) return true;
    seen.add(currentId);
    currentId = folderById.get(currentId)?.parentId;
  }
  return false;
}

function holdsChildEntries(node: Record<string, unknown>): boolean {
  return Object.entries(node).some(
    ([key, value]) =>
      !shouldSkipBackupKey(key) &&
      Array.isArray(value) &&
      value.some((entry) => entry !== null && typeof entry === 'object'),
  );
}

/** Collect `node` and any non-container direct child objects for schema-agnostic attribute extraction. */
function collectFlattenedSources(node: Record<string, unknown>): Array<Record<string, unknown>> {
  const sources: Array<Record<string, unknown>> = [node];
  for (const [key, value] of Object.entries(node)) {
    if (shouldSkipBackupKey(key) || !isObject(value)) continue;
    const containsCollection = Object.values(value).some((nested) => Array.isArray(nested));
    if (!containsCollection) {
      sources.push(value);
    }
  }
  return sources;
}

function extractFuzzyJsonBookmark(
  node: Record<string, unknown>,
  inheritedVersion: PoeVersion | undefined,
  fallbackLeague: string,
): RawBookmark | undefined {
  // 含有子項目清單的物件是資料夾或容器；交給 walk 往下走訪，避免把整個資料夾誤判成書籤。
  if (holdsChildEntries(node)) return undefined;
  const sources = collectFlattenedSources(node);
  const folderId = readFuzzyFolderRef(node);
  const name = readFuzzyName(node) ?? '';
  const cover = readFuzzyCoverUrl(node);

  // Way A: Any string value that is a valid official PoE trade URL (regardless of key name).
  for (const source of sources) {
    const url = readAnyTradeUrl(source);
    if (url) {
      const bookmark = toRawBookmark(url, name, cover, folderId);
      if (bookmark) return bookmark;
    }
  }

  // Way B: Compact colon-delimited trade location string (e.g. "2:search:<id>" or "search:<id>").
  for (const source of sources) {
    const compact = readCompactTradeLocation(source, inheritedVersion);
    if (compact) {
      const url = buildTransferTradeUrl(
        compact.gameVersion,
        compact.type,
        fallbackLeague,
        compact.endpoint,
      );
      const bookmark = toRawBookmark(url, name, cover, folderId);
      if (bookmark) return bookmark;
    }
  }

  // Way C: Structured trade components across the object or any leaf child object.
  let endpoint: string | undefined;
  let version: PoeVersion | undefined;
  let tradeType: 'search' | 'exchange' | undefined;
  let hasExplicitSignal = folderId !== undefined;

  for (const source of sources) {
    if (!endpoint) endpoint = readFuzzyEndpoint(source);
    if (!version) version = readFuzzyGameVersion(source, { allowWeakKeys: true });
    if (!tradeType) tradeType = readFuzzyTradeType(source);
    if (!hasExplicitSignal) {
      hasExplicitSignal = Object.keys(source).some((key) => {
        const norm = normalizeKey(key);
        return norm === 'league' || norm.endsWith('league');
      });
    }
  }

  if (!endpoint) return undefined;
  const resolvedVersion = version ?? inheritedVersion;
  if (!resolvedVersion) return undefined;

  const hasTradeSignal =
    version !== undefined ||
    tradeType !== undefined ||
    hasExplicitSignal ||
    endpoint.startsWith('H4sI');
  if (!hasTradeSignal) return undefined;

  const url = buildTransferTradeUrl(
    resolvedVersion,
    tradeType ?? 'search',
    fallbackLeague,
    endpoint,
  );
  return toRawBookmark(url, name, cover, folderId);
}

function readAnyTradeUrl(source: Record<string, unknown>): string | undefined {
  const entries = Object.entries(source);
  // Check URL-like keys first, then fall back to any string field.
  const prioritized = [
    ...entries.filter(([key]) => /(url|href|link|uri)/.test(normalizeKey(key))),
    ...entries.filter(([key]) => !/(url|href|link|uri)/.test(normalizeKey(key))),
  ];
  for (const [, value] of prioritized) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length <= 8192 && parseTradeSearchUrl(trimmed)) {
      return trimmed;
    }
  }
  return undefined;
}

function readCompactTradeLocation(
  source: Record<string, unknown>,
  inheritedVersion: PoeVersion | undefined,
): { gameVersion: PoeVersion; type: 'search' | 'exchange'; endpoint: string } | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    if (EXACT_NAME_KEYS.has(normalizeKey(key))) continue;
    const match = value.trim().match(COMPACT_LOCATION_PATTERN);
    if (!match) continue;
    const [, verPrefix, type, endpoint] = match;
    if (endpoint.length > MAX_ENDPOINT_LENGTH || endpoint === 'live') continue;
    const gameVersion: PoeVersion =
      verPrefix === '2'
        ? 'poe2'
        : verPrefix === '1'
          ? 'poe1'
          : (readFuzzyGameVersion(source, { allowWeakKeys: true }) ?? inheritedVersion ?? 'poe1');
    return { gameVersion, type: type as 'search' | 'exchange', endpoint };
  }
  return undefined;
}

function readFuzzyEndpoint(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (
      !trimmed ||
      trimmed.length > MAX_ENDPOINT_LENGTH ||
      /[/?#\s]/.test(trimmed) ||
      trimmed === 'live'
    ) {
      continue;
    }
    const norm = normalizeKey(key);
    if (
      EXACT_ENDPOINT_KEYS.has(norm) ||
      norm.endsWith('searchid') ||
      norm.endsWith('queryid') ||
      norm.endsWith('endpoint') ||
      (trimmed.startsWith('H4sI') && !EXACT_NAME_KEYS.has(norm))
    ) {
      return trimmed;
    }
  }
  return undefined;
}

function readFuzzyGameVersion(
  source: Record<string, unknown>,
  { allowWeakKeys = false }: { allowWeakKeys?: boolean } = {},
): PoeVersion | undefined {
  for (const [key, value] of Object.entries(source)) {
    const norm = normalizeKey(key);
    if (!STRONG_VERSION_KEYS.has(norm) && !(allowWeakKeys && WEAK_VERSION_KEYS.has(norm))) {
      continue;
    }
    if (value === 2 || value === '2') return 'poe2';
    if (value === 1 || value === '1') return 'poe1';
    if (typeof value === 'string') {
      const v = normalizeKey(value);
      if (v === 'poe2') return 'poe2';
      if (v === 'poe1') return 'poe1';
    }
  }
  return undefined;
}

function readFuzzyTradeType(source: Record<string, unknown>): 'search' | 'exchange' | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    const norm = normalizeKey(key);
    if (!EXACT_TYPE_KEYS.has(norm) && !norm.endsWith('type')) continue;
    const v = value.trim().toLowerCase();
    if (v === 'exchange') return 'exchange';
    if (v === 'search') return 'search';
  }
  return undefined;
}

function readFuzzyName(source: Record<string, unknown>): string | undefined {
  let fallback: string | undefined;
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed || /^https?:\/\//i.test(trimmed)) continue;
    const norm = normalizeKey(key);
    if (EXACT_NAME_KEYS.has(norm)) return trimmed;
    if (!fallback && (norm.endsWith('name') || norm.endsWith('title') || norm.endsWith('label'))) {
      fallback = trimmed;
    }
  }
  return fallback;
}

function readFuzzyEntityId(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (normalizeKey(key) === 'id') return value.trim();
  }
  return undefined;
}

function readFuzzyParentId(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const norm = normalizeKey(key);
    if (EXACT_PARENT_KEYS.has(norm)) return value.trim();
  }
  return undefined;
}

function readFuzzyFolderRef(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const norm = normalizeKey(key);
    if (EXACT_FOLDER_REF_KEYS.has(norm) || norm.endsWith('folderid') || norm.endsWith('groupid')) {
      return value.trim();
    }
  }
  return undefined;
}

function readFuzzyCoverUrl(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    const norm = normalizeKey(key);
    if ((norm.includes('cover') || norm.includes('image')) && isValidPoeCdnImageUrl(value)) {
      return value;
    }
  }
  return undefined;
}

function readFuzzyIcon(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const norm = normalizeKey(key);
    if (EXACT_ICON_KEYS.has(norm) || norm.endsWith('icon')) {
      return value.trim();
    }
  }
  return undefined;
}

function readFuzzyColor(source: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const norm = normalizeKey(key);
    if (EXACT_COLOR_KEYS.has(norm) || norm.endsWith('color') || norm.endsWith('colour')) {
      return value.trim();
    }
  }
  return undefined;
}

// ── Normalization & Filtering ────────────────────────────────────

function toRawBookmark(
  rawUrl: string,
  rawName: string,
  coverImageUrl?: string,
  folderId?: string,
): RawBookmark | undefined {
  const cleanedUrl = rawUrl.trim();
  if (!cleanedUrl || cleanedUrl.length > 8192) return undefined;
  const parsed = parseTradeSearchUrl(cleanedUrl);
  if (!parsed) return undefined;
  const name = sanitizeTransferName(rawName, parsed.searchId);
  return {
    name,
    url: stripLiveSuffix(cleanedUrl),
    gameVersion: parsed.gameVersion,
    ...(coverImageUrl ? { coverImageUrl } : {}),
    ...(folderId ? { folderId } : {}),
  };
}

function finalizeHeuristicTree(
  root: RawFolder,
  options: HeuristicBookmarkParseOptions,
): BookmarkTransferPayloadV2 | undefined {
  const firstVersion = findFirstGameVersion(root);
  if (!firstVersion) return undefined;

  const targetVersion = options.gameVersion ?? firstVersion;
  let matchedCount = 0;
  let otherVersionCount = 0;

  const convertBookmarks = (items: readonly RawBookmark[]): BookmarkTransferItem[] => {
    const converted: BookmarkTransferItem[] = [];
    for (const item of items) {
      if (item.gameVersion !== targetVersion) {
        otherVersionCount += 1;
        continue;
      }
      matchedCount += 1;
      converted.push({
        name: item.name,
        url: item.url,
        ...(item.coverImageUrl ? { coverImageUrl: item.coverImageUrl } : {}),
      });
    }
    return converted;
  };

  const convert = (folder: RawFolder): BookmarkTransferFolder | undefined => {
    const bookmarks = convertBookmarks(folder.bookmarks);

    const subfolders = folder.folders
      .map(convert)
      .filter((child): child is BookmarkTransferFolder => child !== undefined);

    if (bookmarks.length === 0 && subfolders.length === 0) return undefined;

    const icon = matchClosestFolderIcon(folder.rawIcon, targetVersion);
    const color = matchClosestFolderColor(folder.rawColor);

    return {
      name: sanitizeTransferName(
        folder.name ?? '',
        options.defaultFolderName ?? DEFAULT_FOLDER_NAME,
      ),
      ...(icon ? { icon } : {}),
      ...(color ? { color } : {}),
      bookmarks,
      ...(subfolders.length > 0 ? { folders: subfolders } : {}),
    };
  };

  const rootBookmarks = convertBookmarks(root.bookmarks);

  const folders = root.folders
    .map(convert)
    .filter((folder): folder is BookmarkTransferFolder => folder !== undefined);

  if (rootBookmarks.length > 0) {
    folders.unshift({
      name: sanitizeTransferName(options.defaultFolderName ?? '', DEFAULT_FOLDER_NAME),
      bookmarks: rootBookmarks,
    });
  }

  if (matchedCount === 0) {
    if (otherVersionCount > 0 && options.gameVersion) {
      throw new BookmarkTransferInputError('bookmarkTransfer.error.noBookmarksForVersion', {
        params: { version: options.gameVersion.toUpperCase() },
      });
    }
    return undefined;
  }

  return {
    kind: 'poexd-bookmarks',
    schemaVersion: 2,
    gameVersion: targetVersion,
    scope: folders.length === 1 ? 'folder' : 'collection',
    folders,
  };
}

function findFirstGameVersion(folder: RawFolder): PoeVersion | undefined {
  if (folder.bookmarks.length > 0) return folder.bookmarks[0].gameVersion;
  for (const child of folder.folders) {
    const found = findFirstGameVersion(child);
    if (found) return found;
  }
  return undefined;
}

function countRawBookmarks(folder: RawFolder): number {
  let count = folder.bookmarks.length;
  for (const child of folder.folders) {
    count += countRawBookmarks(child);
  }
  return count;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
