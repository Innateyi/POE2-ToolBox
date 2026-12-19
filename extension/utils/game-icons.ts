/**
 * 共用遊戲圖示目錄（public/json/game-icons/），書籤資料夾與快捷篩選（Filter Shortcut）共用同一份圖庫。
 *
 * - 每個圖示依 `gameVersion`（poe1 / poe2）從 `files[gameVersion]` 取得對應版本的本地 WebP，避免 PoE 1 / PoE 2 混用。
 * - 隨擴充一起打包，不發送外部 CDN 請求，也不走執行期的 Data Update。
 */
import { browser } from 'wxt/browser';
import gameIconsManifest from '../public/json/game-icons/index.json';
import type { PoeVersion } from './trade-context';

export type GameIconCategory = 'class' | 'currency' | 'item' | 'atlas';

export interface GameIconLabels {
  en: string;
  'zh-TW': string;
  'zh-CN': string;
}

export interface GameIconEntry {
  readonly id: string;
  readonly category: GameIconCategory;
  readonly wide: boolean;
  readonly files: Readonly<Partial<Record<PoeVersion, string>>>;
  readonly labels: GameIconLabels;
  readonly fields: readonly string[];
  readonly ascendancyName?: string;
  readonly baseClassId?: string;
}

const GAME_ICONS = gameIconsManifest.icons as readonly GameIconEntry[];
const GAME_ICON_BY_ID = new Map<string, GameIconEntry>(
  GAME_ICONS.map((entry) => [entry.id, entry]),
);

export function getAllGameIcons(): readonly GameIconEntry[] {
  return GAME_ICONS;
}

export function getGameIconById(id: string): GameIconEntry | undefined {
  return GAME_ICON_BY_ID.get(id);
}

export function getGameIconsByCategory(
  categories: readonly GameIconCategory[],
  gameVersion: PoeVersion,
): GameIconEntry[] {
  return GAME_ICONS.filter(
    (entry) => categories.includes(entry.category) && Boolean(entry.files[gameVersion]),
  );
}

/** 依遊戲版本取得圖檔名稱；已儲存的跨版舊圖示退回該圖示既有版本，避免顯示空白 */
export function resolveGameIconFile(
  entry: GameIconEntry,
  gameVersion: PoeVersion,
): string | undefined {
  return entry.files[gameVersion] ?? entry.files.poe1 ?? entry.files.poe2;
}

export function resolveGameIconUrl(file: string): string {
  const path = `/json/game-icons/${file}`;
  try {
    if (typeof browser?.runtime?.getURL === 'function') {
      return browser.runtime.getURL(path as never);
    }
  } catch {
    // 測試或非擴充環境退回相對路徑
  }
  return path;
}

export function getGameIconLabel(labels: GameIconLabels, locale: string): string {
  if (locale === 'zh-TW') return labels['zh-TW'];
  if (locale === 'zh-CN') return labels['zh-CN'];
  return labels.en;
}
