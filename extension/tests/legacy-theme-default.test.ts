import { describe, expect, it } from 'vitest';
import { getPreferenceStorageKey } from '@/utils/preferences-contract';
import { legacyThemeDefaultOnUpdate, THEME_STORAGE_KEY } from '@/utils/legacy-theme-default';

describe('legacyThemeDefaultOnUpdate', () => {
  it('寫入的 key 與偏好模組讀取的主題 key 一致', () => {
    expect(THEME_STORAGE_KEY).toBe(getPreferenceStorageKey('theme', 'poe1'));
  });

  it('從 1.15 以前升級且沒選過主題時保留 modern-dark', () => {
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: '1.14.3',
        storedTheme: undefined,
      }),
    ).toEqual({ theme: 'modern-dark' });
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: '0.9.0',
        storedTheme: undefined,
      }),
    ).toEqual({ theme: 'modern-dark' });
  });

  it('已選過主題、全新安裝、從 1.15 以後升級或版本不明時不寫入', () => {
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: '1.14.0',
        storedTheme: 'ledger',
      }),
    ).toBeNull();
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'install',
        previousVersion: undefined,
        storedTheme: undefined,
      }),
    ).toBeNull();
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: '1.15.0',
        storedTheme: undefined,
      }),
    ).toBeNull();
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: '2.0.0',
        storedTheme: undefined,
      }),
    ).toBeNull();
    expect(
      legacyThemeDefaultOnUpdate({
        reason: 'update',
        previousVersion: undefined,
        storedTheme: undefined,
      }),
    ).toBeNull();
  });
});
