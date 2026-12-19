/**
 * 1.15.0 起預設主題從 `modern-dark` 改成 `ledger`。偏好只在修改時才寫進 storage，
 * 沒選過主題的舊使用者升級後會直接換成新預設；升級時替他們寫入舊預設，維持原本的外觀。
 */
import type { ThemeId } from '@/lib/theme/theme-contract';

export const THEME_STORAGE_KEY = 'theme';
const LEGACY_DEFAULT_THEME: ThemeId = 'modern-dark';
/** 預設主題改變的版本（major.minor） */
const DEFAULT_CHANGED_IN: readonly [number, number] = [1, 15];

const VERSION = /^(\d+)\.(\d+)/;

function isBeforeDefaultChange(version: string | undefined): boolean {
  const match = version === undefined ? null : VERSION.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const [changedMajor, changedMinor] = DEFAULT_CHANGED_IN;
  return major < changedMajor || (major === changedMajor && minor < changedMinor);
}

/**
 * 從預設主題改變前的版本升級、且 storage 沒有主題設定時，回傳要寫入的舊預設；
 * 其餘情況（全新安裝、已選過主題、從 1.15 以後升級）回傳 null。
 */
export function legacyThemeDefaultOnUpdate(input: {
  reason: string;
  previousVersion?: string;
  storedTheme: unknown;
}): Record<string, ThemeId> | null {
  if (input.reason !== 'update' || input.storedTheme !== undefined) return null;
  if (!isBeforeDefaultChange(input.previousVersion)) return null;
  return { [THEME_STORAGE_KEY]: LEGACY_DEFAULT_THEME };
}
