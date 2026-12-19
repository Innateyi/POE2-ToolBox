/**
 * Filter Shortcut 圖示解析與目錄（共用 `public/json/game-icons/`）：
 * - 通貨與裝備／物品皆從 `game-icons` 依 `gameVersion` 取對應版本的本地 WebP，不與書籤圖示重複打包。
 * - 不發送外部 CDN 請求；使用者選「不顯示圖示」（`null`）或無對應圖示時退回簡稱文字。
 */
import {
  getGameIconById,
  getGameIconLabel,
  getGameIconsByCategory,
  resolveGameIconFile,
  resolveGameIconUrl,
  type GameIconEntry,
  type GameIconLabels,
} from './game-icons';
import type { PoeVersion } from './trade-context';

export type ShortcutIconCategory = 'currency' | 'item';
export type ShortcutIconLabels = GameIconLabels;

export interface ShortcutIconCatalogEntry {
  readonly id: string;
  readonly category: ShortcutIconCategory;
  readonly url: string;
  readonly games: readonly PoeVersion[];
  readonly fields: readonly string[];
  readonly labels: ShortcutIconLabels;
}

const SHORTCUT_CATEGORIES: readonly ShortcutIconCategory[] = ['currency', 'item'];

/** 舊版 filter-shortcut-icons 儲存的別名對照至整合後的 `item:*` ID */
const LEGACY_SHORTCUT_ICON_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'poe1:sockets': 'item:jeweller',
  'poe2:sockets': 'item:jeweller',
  'poe1:links': 'item:fusing',
  'poe1:veiled': 'item:veiled-chaos',
  'poe2:veiled': 'item:unrevealed',
  'poe2:gem-level': 'item:gem',
  'poe2:block': 'item:shield',
  'poe2:damage': 'item:weapon',
});

function resolveLegacyIconId(rawId: string): string {
  const mapped = LEGACY_SHORTCUT_ICON_ALIASES[rawId];
  if (mapped) return mapped;
  if (rawId.startsWith('folder:item-')) {
    return `item:${rawId.slice('folder:item-'.length)}`;
  }
  const versioned = /^poe[12]:([a-z0-9-]+)$/.exec(rawId);
  if (versioned) return `item:${versioned[1]}`;
  return rawId;
}

function toCatalogEntry(
  entry: GameIconEntry,
  gameVersion: PoeVersion,
): ShortcutIconCatalogEntry | null {
  if (entry.category !== 'currency' && entry.category !== 'item') return null;
  const file = resolveGameIconFile(entry, gameVersion);
  if (!file) return null;
  return {
    id: entry.id,
    category: entry.category,
    url: resolveGameIconUrl(file),
    games: Object.keys(entry.files) as PoeVersion[],
    fields: entry.fields,
    labels: entry.labels,
  };
}

export function getShortcutIconCatalog(
  gameVersion: PoeVersion,
  category?: ShortcutIconCategory,
): ShortcutIconCatalogEntry[] {
  const categories = category ? [category] : SHORTCUT_CATEGORIES;
  return getGameIconsByCategory(categories, gameVersion)
    .map((entry) => toCatalogEntry(entry, gameVersion))
    .filter((entry): entry is ShortcutIconCatalogEntry => entry !== null);
}

export function getShortcutIconLabel(labels: ShortcutIconLabels, locale: string): string {
  return getGameIconLabel(labels, locale);
}

/**
 * 依遊戲版本解析快捷項圖示（PoE 1 與 PoE 2 各自對應獨立美術）：
 * - `explicitIcon === null`：使用者刻意不顯示圖示（退回簡稱文字）
 * - `explicitIcon` 有指定有效 id：使用該圖示
 * - 未指定：依 `gameVersion` 與 `fieldId` 查找對應的本地圖示，無對應時回傳 null
 */
export function resolveShortcutIcon(
  fieldId: string,
  explicitIcon: string | null | undefined,
  gameVersion: PoeVersion,
): ShortcutIconCatalogEntry | null {
  if (explicitIcon === null) return null;

  if (typeof explicitIcon === 'string' && explicitIcon.trim()) {
    const trimmed = explicitIcon.trim();
    const direct = getGameIconById(trimmed) ?? getGameIconById(resolveLegacyIconId(trimmed));
    if (direct) {
      const resolved = toCatalogEntry(direct, gameVersion);
      if (resolved) return resolved;
    }
  }

  return (
    getShortcutIconCatalog(gameVersion).find((entry) => entry.fields.includes(fieldId)) ?? null
  );
}
