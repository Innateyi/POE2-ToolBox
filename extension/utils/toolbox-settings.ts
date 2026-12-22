/**
 * v3.2.4 扩展个人设置统一收口、无损迁移、JSON 导入导出与版本检查。
 *
 * 设计目标：
 * - 所有个人设置以 `chrome.storage.local` 为唯一真相来源（偏好键 + 统一三语设置 + 侧栏位置）。
 * - onInstalled 只对缺失字段做深度合并补齐，绝不整包覆盖既有用户设置；通过
 *   `poe2ToolboxSettingsSchemaVersion` 支持后续无损增量迁移。
 * - 导出/导入使用独立、可校验的备份格式，导入严格校验 JSON 合法性与结构类型，
 *   任何异常文件都会被安全拒绝且不污染现有配置。
 * - 版本比较与更新检查均为纯函数/可注入依赖，便于 Node 单测。
 */
import {
  PREFERENCE_NAMES,
  getDefaultPreference,
  getPreferenceStorageKey,
  isGlobalPreference,
  isValidPreference,
  normalizePreference,
  type GlobalPreferences,
  type Preferences,
  type VersionedPreferences,
} from './preferences-contract';
import {
  DEFAULT_UNIFIED_I18N_SETTINGS,
  UNIFIED_SETTINGS_STORAGE_KEY,
  type SiteConfig,
  type SiteId,
  type TranslationMode,
  type UnifiedI18nSettings,
} from '@/src/i18n/translator-core';
import type { PoeVersion } from './trade-context';

export const TOOLBOX_SETTINGS_FORMAT = 'poe2-toolbox-settings';
export const TOOLBOX_SETTINGS_SCHEMA_VERSION = 1;
export const SETTINGS_SCHEMA_VERSION = 1;
export const SETTINGS_SCHEMA_VERSION_KEY = 'poe2ToolboxSettingsSchemaVersion';
export const NINJA_SIDEBAR_POS_KEY = 'poe2ToolboxNinjaSidebarPos';
/** 与根目录 version.json 的 github_repo 保持一致（复用仓库现有真实 GitHub Releases 源，只读） */
export const TOOLBOX_GITHUB_REPO = 'Innateyi/POE2-ToolBox';
export const TOOLBOX_RELEASES_URL = `https://github.com/${TOOLBOX_GITHUB_REPO}/releases/latest`;
export const TOOLBOX_RELEASES_API_URL = `https://api.github.com/repos/${TOOLBOX_GITHUB_REPO}/releases/latest`;

export const SITE_IDS: readonly SiteId[] = [
  'trade2',
  'poe_ninja',
  'pobbin',
  'poe2scout',
  'maxroll',
  'mobalytics',
  'filterblade',
  'craftofexile',
];
const TRANSLATION_MODES: readonly TranslationMode[] = ['zh_cn', 'zh_tw', 'bilingual', 'en'];
const POE_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];

export interface StorageAreaLike {
  get(keys: string[] | null): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
}

export interface NinjaSidebarPos {
  left: number;
  top: number;
}

export interface ToolboxSettingsExport {
  format: typeof TOOLBOX_SETTINGS_FORMAT;
  schemaVersion: typeof TOOLBOX_SETTINGS_SCHEMA_VERSION;
  settingsSchemaVersion: number;
  extensionVersion: string;
  exportedAt: string;
  preferences: {
    global: Partial<GlobalPreferences>;
    poe1: Partial<VersionedPreferences>;
    poe2: Partial<VersionedPreferences>;
  };
  unifiedI18n: UnifiedI18nSettings;
  ninjaSidebarPos?: NinjaSidebarPos;
}

export type ToolboxSettingsParseOutcome =
  | { ok: true; data: ToolboxSettingsExport }
  | { ok: false; error: { code: string; message: string } };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTranslationMode(value: unknown): value is TranslationMode {
  return typeof value === 'string' && (TRANSLATION_MODES as readonly string[]).includes(value);
}

/** 深度补齐统一三语设置的缺失字段（保留现有合法值，不整包覆盖）。 */
export function normalizeUnifiedI18n(raw: unknown): UnifiedI18nSettings {
  const src = isPlainObject(raw) ? raw : {};
  const sitesRaw = isPlainObject(src.sites) ? src.sites : {};
  const sites = {} as Record<SiteId, SiteConfig>;
  for (const sid of SITE_IDS) {
    const defaults = DEFAULT_UNIFIED_I18N_SETTINGS.sites[sid];
    const siteRaw = isPlainObject(sitesRaw[sid]) ? (sitesRaw[sid] as Record<string, unknown>) : {};
    sites[sid] = {
      enabled: typeof siteRaw.enabled === 'boolean' ? siteRaw.enabled : defaults.enabled,
      mode: isTranslationMode(siteRaw.mode) ? siteRaw.mode : defaults.mode,
    };
  }
  return {
    trade2ChineseInput:
      typeof src.trade2ChineseInput === 'boolean'
        ? src.trade2ChineseInput
        : DEFAULT_UNIFIED_I18N_SETTINGS.trade2ChineseInput,
    ...(typeof src.debugCollectMissing === 'boolean'
      ? { debugCollectMissing: src.debugCollectMissing }
      : {}),
    sites,
  };
}

/**
 * 合并统一三语设置：以 current 为底（保留未知扩展字段），用 incoming 的合法字段覆盖；
 * 缺失的站点/字段回退默认值。用于保存与导入的合并策略。
 */
export function mergeUnifiedI18n(current: unknown, incoming: unknown): UnifiedI18nSettings {
  const base = isPlainObject(current) ? current : {};
  const patch = isPlainObject(incoming) ? incoming : {};
  const baseSites = isPlainObject(base.sites) ? base.sites : {};
  const patchSites = isPlainObject(patch.sites) ? patch.sites : {};
  const mergedSites: Record<string, unknown> = { ...baseSites };
  for (const sid of SITE_IDS) {
    const defaults = DEFAULT_UNIFIED_I18N_SETTINGS.sites[sid];
    const prev = isPlainObject(baseSites[sid]) ? (baseSites[sid] as Record<string, unknown>) : {};
    const next = isPlainObject(patchSites[sid]) ? (patchSites[sid] as Record<string, unknown>) : {};
    const enabledRaw = 'enabled' in next ? next.enabled : prev.enabled;
    const modeRaw = 'mode' in next ? next.mode : prev.mode;
    mergedSites[sid] = {
      ...prev,
      ...next,
      enabled: typeof enabledRaw === 'boolean' ? enabledRaw : defaults.enabled,
      mode: isTranslationMode(modeRaw) ? modeRaw : defaults.mode,
    };
  }
  const inputRaw = 'trade2ChineseInput' in patch ? patch.trade2ChineseInput : base.trade2ChineseInput;
  const debugRaw = 'debugCollectMissing' in patch ? patch.debugCollectMissing : base.debugCollectMissing;
  return {
    ...(base as object),
    trade2ChineseInput:
      typeof inputRaw === 'boolean'
        ? inputRaw
        : DEFAULT_UNIFIED_I18N_SETTINGS.trade2ChineseInput,
    ...(typeof debugRaw === 'boolean' ? { debugCollectMissing: debugRaw } : {}),
    sites: mergedSites as unknown as Record<SiteId, SiteConfig>,
  } as UnifiedI18nSettings;
}

function hasMissingUnifiedI18nFields(raw: unknown): boolean {
  if (!isPlainObject(raw)) return true;
  if (typeof raw.trade2ChineseInput !== 'boolean') return true;
  if (!isPlainObject(raw.sites)) return true;
  for (const sid of SITE_IDS) {
    const site = raw.sites[sid];
    if (!isPlainObject(site)) return true;
    if (typeof site.enabled !== 'boolean') return true;
    if (!isTranslationMode(site.mode)) return true;
  }
  return false;
}

function allPreferenceKeys(): string[] {
  const keys = new Set<string>();
  for (const version of POE_VERSIONS) {
    for (const name of PREFERENCE_NAMES) {
      keys.add(getPreferenceStorageKey(name, version));
    }
  }
  return [...keys];
}

function pickPreferencesByScope(
  snapshot: Readonly<Preferences>,
  version: PoeVersion,
  global: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of PREFERENCE_NAMES) {
    if (isGlobalPreference(name) !== global) continue;
    if (!global && getPreferenceStorageKey(name, version) === name) continue;
    out[name] = snapshot[name];
  }
  return out;
}

/**
 * onInstalled / 启动时执行的无损迁移：只补齐缺失字段，不覆盖任何已有设置值。
 * v0 -> v1：补齐缺失的偏好默认值、深度补齐统一三语设置缺失字段、写入 settingsSchemaVersion。
 */
export async function migrateToolboxSettings(
  storage: StorageAreaLike,
  options: { targetVersion?: number } = {},
): Promise<{ migrated: boolean; schemaVersion: number; filledKeys: string[] }> {
  const targetVersion = options.targetVersion ?? SETTINGS_SCHEMA_VERSION;
  const keys = [SETTINGS_SCHEMA_VERSION_KEY, UNIFIED_SETTINGS_STORAGE_KEY, ...allPreferenceKeys()];
  const stored = await storage.get(keys);
  const rawSchema = stored[SETTINGS_SCHEMA_VERSION_KEY];
  const currentSchema = typeof rawSchema === 'number' && Number.isFinite(rawSchema) ? rawSchema : 0;
  if (currentSchema >= targetVersion) {
    return { migrated: false, schemaVersion: currentSchema, filledKeys: [] };
  }
  const updates: Record<string, unknown> = {};
  const filledKeys: string[] = [];

  if (currentSchema < 1) {
    // 1) 偏好默认值：仅写入 storage 中完全不存在的键
    for (const version of POE_VERSIONS) {
      for (const name of PREFERENCE_NAMES) {
        const key = getPreferenceStorageKey(name, version);
        if (stored[key] !== undefined) continue;
        updates[key] = getDefaultPreference(name, version);
        filledKeys.push(key);
      }
    }
    // 2) 统一三语设置：仅补齐缺失字段（保留现有值）
    const unifiedRaw = stored[UNIFIED_SETTINGS_STORAGE_KEY];
    if (hasMissingUnifiedI18nFields(unifiedRaw)) {
      const unifiedMerged = mergeUnifiedI18n(unifiedRaw, {});
      updates[UNIFIED_SETTINGS_STORAGE_KEY] = unifiedMerged;
      filledKeys.push(UNIFIED_SETTINGS_STORAGE_KEY);
    }
  }

  updates[SETTINGS_SCHEMA_VERSION_KEY] = targetVersion;
  await storage.set(updates);
  return { migrated: true, schemaVersion: targetVersion, filledKeys };
}

/** 收集全部个人设置并生成可导出的备份对象。 */
export async function collectToolboxSettings(
  storage: StorageAreaLike,
  extensionVersion: string,
  now: Date = new Date(),
): Promise<ToolboxSettingsExport> {
  const keys = [
    SETTINGS_SCHEMA_VERSION_KEY,
    UNIFIED_SETTINGS_STORAGE_KEY,
    NINJA_SIDEBAR_POS_KEY,
    ...allPreferenceKeys(),
  ];
  const stored = await storage.get(keys);
  const snapshots: Record<PoeVersion, Preferences> = {
    poe1: {} as Preferences,
    poe2: {} as Preferences,
  };
  for (const version of POE_VERSIONS) {
    const snap = {} as Record<string, unknown>;
    for (const name of PREFERENCE_NAMES) {
      const key = getPreferenceStorageKey(name, version);
      const value = stored[key];
      snap[name] =
        value === undefined
          ? getDefaultPreference(name, version)
          : normalizePreference(name, value, version);
    }
    snapshots[version] = snap as unknown as Preferences;
  }
  const unifiedI18n = normalizeUnifiedI18n(stored[UNIFIED_SETTINGS_STORAGE_KEY]);
  const posRaw = stored[NINJA_SIDEBAR_POS_KEY];
  const ninjaSidebarPos =
    isPlainObject(posRaw) &&
    typeof posRaw.left === 'number' &&
    Number.isFinite(posRaw.left) &&
    typeof posRaw.top === 'number' &&
    Number.isFinite(posRaw.top)
      ? { left: Math.round(posRaw.left), top: Math.round(posRaw.top) }
      : undefined;
  const schemaRaw = stored[SETTINGS_SCHEMA_VERSION_KEY];
  const settingsSchemaVersion =
    typeof schemaRaw === 'number' && Number.isFinite(schemaRaw) ? schemaRaw : SETTINGS_SCHEMA_VERSION;
  const doc: ToolboxSettingsExport = {
    format: TOOLBOX_SETTINGS_FORMAT,
    schemaVersion: TOOLBOX_SETTINGS_SCHEMA_VERSION,
    settingsSchemaVersion,
    extensionVersion,
    exportedAt: now.toISOString(),
    preferences: {
      global: pickPreferencesByScope(snapshots.poe1, 'poe1', true) as Partial<GlobalPreferences>,
      poe1: pickPreferencesByScope(snapshots.poe1, 'poe1', false) as Partial<VersionedPreferences>,
      poe2: pickPreferencesByScope(snapshots.poe2, 'poe2', false) as Partial<VersionedPreferences>,
    },
    unifiedI18n,
  };
  if (ninjaSidebarPos) doc.ninjaSidebarPos = ninjaSidebarPos;
  return doc;
}

/** 严格校验并解析导入 JSON；任何结构/类型异常都会返回带中文提示的错误。 */
export function parseToolboxSettings(text: string): ToolboxSettingsParseOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: { code: 'invalid-json', message: '导入失败：文件不是有效的 JSON 格式，请确认备份文件未损坏。' },
    };
  }
  if (!isPlainObject(parsed) || parsed.format !== TOOLBOX_SETTINGS_FORMAT) {
    return {
      ok: false,
      error: {
        code: 'wrong-format',
        message: '导入失败：这不是本扩展的设置备份文件（format 标识不匹配）。',
      },
    };
  }
  if (typeof parsed.schemaVersion !== 'number' || !Number.isInteger(parsed.schemaVersion)) {
    return {
      ok: false,
      error: { code: 'missing-field', message: '导入失败：备份文件缺少有效的 schemaVersion 字段。' },
    };
  }
  if (parsed.schemaVersion !== TOOLBOX_SETTINGS_SCHEMA_VERSION) {
    return {
      ok: false,
      error: {
        code: 'unsupported-version',
        message: `导入失败：不支持的备份版本 v${parsed.schemaVersion}（当前仅支持 v${TOOLBOX_SETTINGS_SCHEMA_VERSION}）。`,
      },
    };
  }
  if (typeof parsed.extensionVersion !== 'string' || !parsed.extensionVersion.trim()) {
    return {
      ok: false,
      error: { code: 'missing-field', message: '导入失败：备份文件缺少 extensionVersion 字段。' },
    };
  }
  if (typeof parsed.exportedAt !== 'string' || !parsed.exportedAt.trim()) {
    return {
      ok: false,
      error: { code: 'missing-field', message: '导入失败：备份文件缺少 exportedAt 字段。' },
    };
  }
  const prefsRaw = isPlainObject(parsed.preferences) ? parsed.preferences : null;
  if (!prefsRaw) {
    return {
      ok: false,
      error: { code: 'invalid-structure', message: '导入失败：preferences 字段结构不正确。' },
    };
  }
  const prefSections = ['global', 'poe1', 'poe2'] as const;
  for (const section of prefSections) {
    const raw = prefsRaw[section];
    if (raw !== undefined && !isPlainObject(raw)) {
      return {
        ok: false,
        error: {
          code: 'invalid-structure',
          message: `导入失败：preferences.${section} 必须为对象。`,
        },
      };
    }
  }
  if (prefSections.every((section) => prefsRaw[section] === undefined)) {
    return {
      ok: false,
      error: { code: 'missing-field', message: '导入失败：preferences 中缺少 global/poe1/poe2 设置段。' },
    };
  }
  if (!isPlainObject(parsed.unifiedI18n)) {
    return {
      ok: false,
      error: { code: 'invalid-structure', message: '导入失败：unifiedI18n 字段结构不正确。' },
    };
  }
  const unifiedRaw = parsed.unifiedI18n;
  if (
    unifiedRaw.trade2ChineseInput !== undefined &&
    typeof unifiedRaw.trade2ChineseInput !== 'boolean'
  ) {
    return {
      ok: false,
      error: {
        code: 'invalid-structure',
        message: '导入失败：unifiedI18n.trade2ChineseInput 必须为布尔值。',
      },
    };
  }
  if (unifiedRaw.sites !== undefined && !isPlainObject(unifiedRaw.sites)) {
    return {
      ok: false,
      error: { code: 'invalid-structure', message: '导入失败：unifiedI18n.sites 必须为对象。' },
    };
  }
  const sitesRaw = isPlainObject(unifiedRaw.sites) ? unifiedRaw.sites : {};
  for (const sid of SITE_IDS) {
    const site = sitesRaw[sid];
    if (site === undefined) continue;
    if (!isPlainObject(site)) {
      return {
        ok: false,
        error: {
          code: 'invalid-structure',
          message: `导入失败：unifiedI18n.sites.${sid} 必须为对象。`,
        },
      };
    }
    if (site.enabled !== undefined && typeof site.enabled !== 'boolean') {
      return {
        ok: false,
        error: {
          code: 'invalid-structure',
          message: `导入失败：unifiedI18n.sites.${sid}.enabled 必须为布尔值。`,
        },
      };
    }
    if (site.mode !== undefined && !isTranslationMode(site.mode)) {
      return {
        ok: false,
        error: {
          code: 'invalid-structure',
          message: `导入失败：unifiedI18n.sites.${sid}.mode 必须为 zh_cn / zh_tw / bilingual / en 之一。`,
        },
      };
    }
  }
  if (parsed.ninjaSidebarPos !== undefined) {
    const pos = parsed.ninjaSidebarPos;
    if (
      !isPlainObject(pos) ||
      typeof pos.left !== 'number' ||
      !Number.isFinite(pos.left) ||
      typeof pos.top !== 'number' ||
      !Number.isFinite(pos.top)
    ) {
      return {
        ok: false,
        error: {
          code: 'invalid-structure',
          message: '导入失败：ninjaSidebarPos 必须包含数值类型的 left/top。',
        },
      };
    }
  }

  // 偏好值逐项校验：已知键值类型不正确时整包拒绝，避免半导入污染配置
  const result: ToolboxSettingsExport['preferences'] = { global: {}, poe1: {}, poe2: {} };
  for (const section of prefSections) {
    const raw = prefsRaw[section];
    if (!isPlainObject(raw)) continue;
    for (const [name, value] of Object.entries(raw)) {
      if (!(PREFERENCE_NAMES as readonly string[]).includes(name)) continue;
      const key = name as keyof Preferences;
      const shouldBeGlobal = section === 'global';
      if (isGlobalPreference(key) !== shouldBeGlobal) continue;
      if (!isValidPreference(key, value)) {
        return {
          ok: false,
          error: {
            code: 'invalid-value',
            message: `导入失败：设置项 preferences.${section}.${name} 的值类型或范围不正确。`,
          },
        };
      }
      (result[section] as Record<string, unknown>)[name] = value;
    }
  }

  const unifiedI18n = normalizeUnifiedI18n(unifiedRaw);
  const data: ToolboxSettingsExport = {
    format: TOOLBOX_SETTINGS_FORMAT,
    schemaVersion: TOOLBOX_SETTINGS_SCHEMA_VERSION,
    settingsSchemaVersion:
      typeof parsed.settingsSchemaVersion === 'number' &&
      Number.isFinite(parsed.settingsSchemaVersion)
        ? parsed.settingsSchemaVersion
        : SETTINGS_SCHEMA_VERSION,
    extensionVersion: parsed.extensionVersion,
    exportedAt: parsed.exportedAt,
    preferences: result,
    unifiedI18n,
  };
  if (parsed.ninjaSidebarPos !== undefined) {
    const pos = parsed.ninjaSidebarPos as Record<string, unknown>;
    data.ninjaSidebarPos = {
      left: Math.round(pos.left as number),
      top: Math.round(pos.top as number),
    };
  }
  return { ok: true, data };
}

/** 将已校验的备份合并写入 chrome.storage.local（导入值覆盖，未包含的设置保持不变）。 */
export async function applyToolboxSettingsImport(
  storage: StorageAreaLike,
  data: ToolboxSettingsExport,
): Promise<{ applied: string[] }> {
  const applied: string[] = [];
  const updates: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(data.preferences.global)) {
    const key = getPreferenceStorageKey(name as keyof Preferences, 'poe1');
    updates[key] = value;
    applied.push(name);
  }
  for (const version of ['poe1', 'poe2'] as const) {
    for (const [name, value] of Object.entries(data.preferences[version])) {
      const key = getPreferenceStorageKey(name as keyof Preferences, version);
      updates[key] = value;
      applied.push(`${version}.${name}`);
    }
  }
  const current = await storage.get([UNIFIED_SETTINGS_STORAGE_KEY]);
  updates[UNIFIED_SETTINGS_STORAGE_KEY] = mergeUnifiedI18n(
    current[UNIFIED_SETTINGS_STORAGE_KEY],
    data.unifiedI18n,
  );
  applied.push('unifiedI18n');
  if (data.ninjaSidebarPos) {
    updates[NINJA_SIDEBAR_POS_KEY] = data.ninjaSidebarPos;
    applied.push('ninjaSidebarPos');
  }
  updates[SETTINGS_SCHEMA_VERSION_KEY] = Math.max(
    SETTINGS_SCHEMA_VERSION,
    data.settingsSchemaVersion || SETTINGS_SCHEMA_VERSION,
  );
  await storage.set(updates);
  return { applied };
}

/** 语义化版本比较：支持 v 前缀、任意段数与异常串（异常串按 0 处理，不抛异常）。 */
export function compareVersions(a: unknown, b: unknown): number {
  const parse = (value: unknown): number[] => {
    const s = String(value == null ? '' : value)
      .trim()
      .replace(/^[vV]\s*/, '');
    const parts = s
      .split(/[^0-9]+/)
      .filter((p) => p.length > 0)
      .slice(0, 4)
      .map((p) => {
        const n = Number.parseInt(p, 10);
        return Number.isFinite(n) ? n : 0;
      });
    return parts.length > 0 ? parts : [0];
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export interface ExtensionUpdateCheck {
  currentVersion: string;
  localVersion: string | null;
  hasLocalUpdate: boolean;
  remoteVersion: string | null;
  hasRemoteUpdate: boolean;
  releaseUrl: string;
}

export interface UpdateCheckOptions {
  manifestVersion?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<unknown | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    const resp = await fetchImpl(url, {
      cache: 'no-store',
      signal: controller.signal,
      ...(headers ? { headers } : {}),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as unknown;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * 双渠道更新检查：
 * 1) 本地渠道（必选）：读取扩展目录内 version.json 与当前运行 manifest 版本比较；
 * 2) 远端渠道（按仓库现有真实 GitHub Releases 源，只读、失败静默降级、不新增权限）。
 */
export async function checkExtensionUpdate(
  options: UpdateCheckOptions = {},
): Promise<ExtensionUpdateCheck> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const currentVersion =
    options.manifestVersion ??
    (typeof chrome !== 'undefined' && chrome?.runtime?.getManifest
      ? chrome.runtime.getManifest().version
      : '0.0.0');
  const timeoutMs = options.timeoutMs ?? 6000;
  let localVersion: string | null = null;
  try {
    const versionUrl =
      typeof chrome !== 'undefined' && chrome?.runtime?.getURL
        ? chrome.runtime.getURL('version.json')
        : 'version.json';
    const localDoc = await fetchJsonWithTimeout(versionUrl, fetchImpl, timeoutMs);
    if (isPlainObject(localDoc)) {
      if (typeof localDoc.version === 'string') localVersion = localDoc.version.trim();
      else if (typeof localDoc.extensionVersion === 'string') {
        localVersion = localDoc.extensionVersion.trim();
      }
    }
  } catch {
    localVersion = null;
  }
  let remoteVersion: string | null = null;
  try {
    const remoteDoc = await fetchJsonWithTimeout(
      TOOLBOX_RELEASES_API_URL,
      fetchImpl,
      timeoutMs,
      { Accept: 'application/vnd.github+json' },
    );
    if (isPlainObject(remoteDoc)) {
      const tag =
        typeof remoteDoc.tag_name === 'string'
          ? remoteDoc.tag_name
          : typeof remoteDoc.name === 'string'
            ? remoteDoc.name
            : '';
      if (tag.trim()) remoteVersion = tag.trim().replace(/^[vV]\s*/, '');
    }
  } catch {
    remoteVersion = null;
  }
  return {
    currentVersion,
    localVersion,
    hasLocalUpdate: !!localVersion && compareVersions(localVersion, currentVersion) > 0,
    remoteVersion,
    hasRemoteUpdate: !!remoteVersion && compareVersions(remoteVersion, currentVersion) > 0,
    releaseUrl: TOOLBOX_RELEASES_URL,
  };
}
