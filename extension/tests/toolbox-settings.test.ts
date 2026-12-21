import { describe, expect, it } from 'vitest';
import { UNIFIED_SETTINGS_STORAGE_KEY } from '@/src/i18n/translator-core';
import {
  PREFERENCE_NAMES,
  getDefaultPreference,
  getPreferenceStorageKey,
} from '@/utils/preferences-contract';
import {
  SETTINGS_SCHEMA_VERSION,
  SETTINGS_SCHEMA_VERSION_KEY,
  TOOLBOX_SETTINGS_FORMAT,
  TOOLBOX_SETTINGS_SCHEMA_VERSION,
  applyToolboxSettingsImport,
  checkExtensionUpdate,
  collectToolboxSettings,
  compareVersions,
  mergeUnifiedI18n,
  migrateToolboxSettings,
  parseToolboxSettings,
  type StorageAreaLike,
} from '@/utils/toolbox-settings';

function createMemoryStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = JSON.parse(JSON.stringify(initial));
  const writes: Record<string, unknown>[] = [];
  const storage: StorageAreaLike = {
    async get(keys) {
      if (keys === null) return JSON.parse(JSON.stringify(data));
      const out: Record<string, unknown> = {};
      for (const key of keys) {
        if (key in data) out[key] = JSON.parse(JSON.stringify(data[key]));
      }
      return out;
    },
    async set(values) {
      writes.push(JSON.parse(JSON.stringify(values)));
      for (const [key, value] of Object.entries(values)) {
        data[key] = JSON.parse(JSON.stringify(value));
      }
    },
  };
  return {
    storage,
    data,
    writes,
    snapshot: () => JSON.parse(JSON.stringify(data)),
  };
}

describe('migrateToolboxSettings (lossless incremental migration)', () => {
  it('preserves existing custom settings, fills only missing defaults, and is idempotent', async () => {
    const legacyUnified = {
      trade2ChineseInput: false,
      sites: {
        poe_ninja: { enabled: false, mode: 'bilingual' },
      },
      customFutureField: 'keep-me',
    };
    const mem = createMemoryStorage({
      [UNIFIED_SETTINGS_STORAGE_KEY]: legacyUnified,
      theme: 'caffeine',
      sidebarModuleBookmarks_poe1: false,
      collapsedTabTop: 222,
    });

    const first = await migrateToolboxSettings(mem.storage);
    expect(first.migrated).toBe(true);
    expect(first.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(mem.data[SETTINGS_SCHEMA_VERSION_KEY]).toBe(SETTINGS_SCHEMA_VERSION);

    // 既有自定义值必须原样保留
    expect(mem.data.theme).toBe('caffeine');
    expect(mem.data.collapsedTabTop).toBe(222);
    expect(mem.data.sidebarModuleBookmarks_poe1).toBe(false);

    // 缺失字段用默认值深度补齐
    for (const version of ['poe1', 'poe2'] as const) {
      for (const name of PREFERENCE_NAMES) {
        const key = getPreferenceStorageKey(name, version);
        expect(mem.data[key]).toBeDefined();
        if (key === 'sidebarModuleBookmarks_poe1') {
          expect(mem.data[key]).toBe(false);
        }
      }
    }
    const unified = mem.data[UNIFIED_SETTINGS_STORAGE_KEY] as Record<string, any>;
    expect(unified.trade2ChineseInput).toBe(false);
    expect(unified.sites.poe_ninja).toEqual({ enabled: false, mode: 'bilingual' });
    expect(unified.sites.trade2).toEqual({ enabled: true, mode: 'zh_cn' });
    expect(unified.customFutureField).toBe('keep-me');

    // 迁移只写入缺失键，不会写入「整包默认值覆盖」的偏好值
    const writtenPrefKeys = Object.keys(mem.writes[0] || {}).filter(
      (k) => k !== SETTINGS_SCHEMA_VERSION_KEY && k !== UNIFIED_SETTINGS_STORAGE_KEY,
    );
    expect(writtenPrefKeys.length).toBeGreaterThan(0);
    expect(writtenPrefKeys).not.toContain('theme');
    expect(writtenPrefKeys).not.toContain('sidebarModuleBookmarks_poe1');

    const second = await migrateToolboxSettings(mem.storage);
    expect(second.migrated).toBe(false);
    expect(mem.writes).toHaveLength(1);
  });

  it('keeps valid unified settings untouched when no field is missing', async () => {
    const complete = mergeUnifiedI18n(undefined, {});
    const mem = createMemoryStorage({
      [SETTINGS_SCHEMA_VERSION_KEY]: SETTINGS_SCHEMA_VERSION,
      [UNIFIED_SETTINGS_STORAGE_KEY]: complete,
    });
    const result = await migrateToolboxSettings(mem.storage);
    expect(result.migrated).toBe(false);
    expect(mem.writes).toHaveLength(0);
  });
});

describe('settings export / import roundtrip', () => {
  it('exports schemaVersion/extensionVersion/exportedAt plus all personal settings and round-trips', async () => {
    const mem = createMemoryStorage({
      theme: 'catppuccin',
      sidebarWidth: 420,
      sidebarModuleHistory_poe2: false,
      [UNIFIED_SETTINGS_STORAGE_KEY]: {
        trade2ChineseInput: false,
        sites: { poe_ninja: { enabled: false, mode: 'zh_tw' } },
        unknownField: 123,
      },
      poe2ToolboxNinjaSidebarPos: { left: 120.4, top: 88.6 },
    });
    await migrateToolboxSettings(mem.storage);
    const doc = await collectToolboxSettings(
      mem.storage,
      '3.2.4',
      new Date('2026-12-22T08:00:00Z'),
    );
    expect(doc.format).toBe(TOOLBOX_SETTINGS_FORMAT);
    expect(doc.schemaVersion).toBe(TOOLBOX_SETTINGS_SCHEMA_VERSION);
    expect(doc.extensionVersion).toBe('3.2.4');
    expect(doc.exportedAt).toBe('2026-12-22T08:00:00.000Z');
    expect(doc.preferences.global.theme).toBe('catppuccin');
    expect(doc.preferences.global.sidebarWidth).toBe(420);
    expect(doc.preferences.poe2.sidebarModuleHistory).toBe(false);
    expect(doc.unifiedI18n.trade2ChineseInput).toBe(false);
    expect(doc.unifiedI18n.sites.poe_ninja).toEqual({ enabled: false, mode: 'zh_tw' });
    expect(doc.ninjaSidebarPos).toEqual({ left: 120, top: 89 });

    const text = JSON.stringify(doc);
    const parsed = parseToolboxSettings(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const target = createMemoryStorage({
      theme: 'modern-dark',
      [UNIFIED_SETTINGS_STORAGE_KEY]: {
        trade2ChineseInput: true,
        sites: { trade2: { enabled: true, mode: 'zh_cn' } },
        keepUnknown: 'yes',
      },
    });
    const applied = await applyToolboxSettingsImport(target.storage, parsed.data);
    expect(applied.applied).toContain('theme');
    expect(target.data.theme).toBe('catppuccin');
    expect(target.data.sidebarWidth).toBe(420);
    expect(target.data.sidebarModuleHistory_poe2).toBe(false);
    const mergedUnified = target.data[UNIFIED_SETTINGS_STORAGE_KEY] as Record<string, any>;
    expect(mergedUnified.trade2ChineseInput).toBe(false);
    expect(mergedUnified.sites.poe_ninja).toEqual({ enabled: false, mode: 'zh_tw' });
    expect(mergedUnified.keepUnknown).toBe('yes');
    expect(target.data.poe2ToolboxNinjaSidebarPos).toEqual({ left: 120, top: 89 });
    expect(target.data[SETTINGS_SCHEMA_VERSION_KEY]).toBe(SETTINGS_SCHEMA_VERSION);
  });

  it('rejects invalid JSON, missing fields, and wrong types with clear Chinese messages without touching storage', async () => {
    const valid = await collectToolboxSettings(createMemoryStorage().storage, '3.2.4');
    const base = JSON.parse(JSON.stringify(valid));

    const invalidJson = parseToolboxSettings('{not-json');
    expect(invalidJson.ok).toBe(false);
    if (!invalidJson.ok) expect(invalidJson.error.message).toContain('导入失败');

    const wrongFormat = parseToolboxSettings(JSON.stringify({ ...base, format: 'other' }));
    expect(wrongFormat.ok).toBe(false);

    const missingExtensionVersion = { ...base };
    delete (missingExtensionVersion as Record<string, unknown>).extensionVersion;
    expect(parseToolboxSettings(JSON.stringify(missingExtensionVersion)).ok).toBe(false);

    const missingExportedAt = { ...base };
    delete (missingExportedAt as Record<string, unknown>).exportedAt;
    expect(parseToolboxSettings(JSON.stringify(missingExportedAt)).ok).toBe(false);

    const missingUnified = { ...base };
    delete (missingUnified as Record<string, unknown>).unifiedI18n;
    expect(parseToolboxSettings(JSON.stringify(missingUnified)).ok).toBe(false);

    const badUnifiedType = {
      ...base,
      unifiedI18n: { trade2ChineseInput: 'yes', sites: base.unifiedI18n.sites },
    };
    const r1 = parseToolboxSettings(JSON.stringify(badUnifiedType));
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error.message).toContain('trade2ChineseInput');

    const badSiteMode = {
      ...base,
      unifiedI18n: {
        ...base.unifiedI18n,
        sites: { ...base.unifiedI18n.sites, poe_ninja: { enabled: true, mode: 'invalid' } },
      },
    };
    const r2 = parseToolboxSettings(JSON.stringify(badSiteMode));
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.message).toContain('poe_ninja.mode');

    const badPrefValue = {
      ...base,
      preferences: { ...base.preferences, global: { ...base.preferences.global, theme: 123 } },
    };
    const r3 = parseToolboxSettings(JSON.stringify(badPrefValue));
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.error.message).toContain('preferences.global.theme');

    const badPos = { ...base, ninjaSidebarPos: { left: 'x', top: 1 } };
    const r4 = parseToolboxSettings(JSON.stringify(badPos));
    expect(r4.ok).toBe(false);

    // 解析失败时不应有任何写入动作（原配置不被污染）
    const mem = createMemoryStorage({ theme: 'caffeine' });
    const before = mem.snapshot();
    const outcome = parseToolboxSettings(JSON.stringify(badPrefValue));
    if (outcome.ok) await applyToolboxSettingsImport(mem.storage, outcome.data);
    expect(mem.snapshot()).toEqual(before);
    expect(mem.writes).toHaveLength(0);
  });

  it('reports unsupported schemaVersion', () => {
    const out = parseToolboxSettings(
      JSON.stringify({
        format: TOOLBOX_SETTINGS_FORMAT,
        schemaVersion: 99,
        extensionVersion: '3.2.4',
        exportedAt: new Date().toISOString(),
        preferences: { global: {} },
        unifiedI18n: { sites: {} },
      }),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('unsupported-version');
  });
});

describe('compareVersions', () => {
  it('compares dotted versions semantically', () => {
    expect(compareVersions('3.2.3', '3.2.4')).toBe(-1);
    expect(compareVersions('3.2.9', '3.2.10')).toBe(-1);
    expect(compareVersions('3.2.4', '3.2.4')).toBe(0);
    expect(compareVersions('v3.2.4', '3.2.4')).toBe(0);
    expect(compareVersions('V3.2.10', '3.2.9')).toBe(1);
    expect(compareVersions('3.2.4-beta', '3.2.4')).toBe(0);
  });

  it('handles abnormal or empty inputs without throwing', () => {
    expect(compareVersions('', '')).toBe(0);
    expect(compareVersions(null, undefined)).toBe(0);
    expect(compareVersions('abc', '3.2.4')).toBe(-1);
    expect(compareVersions('3.2.4', 'abc')).toBe(1);
    expect(compareVersions('...', '0.0.1')).toBe(-1);
  });
});

describe('checkExtensionUpdate', () => {
  it('detects higher local version.json and higher remote release version', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('version.json')) {
        return new Response(JSON.stringify({ version: '3.2.5', extensionVersion: '3.2.5' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ tag_name: 'v3.2.6' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const state = await checkExtensionUpdate({ manifestVersion: '3.2.4', fetchImpl });
    expect(state.currentVersion).toBe('3.2.4');
    expect(state.localVersion).toBe('3.2.5');
    expect(state.hasLocalUpdate).toBe(true);
    expect(state.remoteVersion).toBe('3.2.6');
    expect(state.hasRemoteUpdate).toBe(true);
    expect(calls.some((u) => u.includes('api.github.com/repos/Innateyi/POE2-ToolBox/releases/latest'))).toBe(true);
  });

  it('degrades silently when local or remote fetch fails', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down');
    }) as typeof fetch;
    const state = await checkExtensionUpdate({
      manifestVersion: '3.2.4',
      fetchImpl,
      timeoutMs: 50,
    });
    expect(state.currentVersion).toBe('3.2.4');
    expect(state.localVersion).toBeNull();
    expect(state.remoteVersion).toBeNull();
    expect(state.hasLocalUpdate).toBe(false);
    expect(state.hasRemoteUpdate).toBe(false);
  });
});

describe('preference defaults', () => {
  it('uses schema defaults for a missing versioned preference', () => {
    expect(getDefaultPreference('enableItemNormalizer', 'poe1')).toBe(true);
  });
});
