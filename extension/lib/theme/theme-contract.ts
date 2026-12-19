export const PRESET_THEME_IDS = [
  'ledger',
  'modern-dark',
  'caffeine',
  'catppuccin',
  'graphite-hud',
  'nordic-slate',
  'tactical-olive',
  'roasted-cocoa',
  'slate-mist',
  'warm-parchment',
  'celadon-haze',
  'morandi-ash',
] as const;
export type PresetThemeId = (typeof PRESET_THEME_IDS)[number];

export const THEME_IDS = [...PRESET_THEME_IDS, 'custom'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID: ThemeId = 'ledger';
export const CUSTOM_THEME_ID = 'custom' satisfies ThemeId;

export const THEME_ATTRIBUTE = 'data-poexd-theme';
export const THEME_COLOR_SCHEME_ATTRIBUTE = 'data-poexd-color-scheme';
export type ThemeColorScheme = 'light' | 'dark';

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly unknown[]).includes(value);
}

export function isPresetThemeId(value: unknown): value is PresetThemeId {
  return typeof value === 'string' && (PRESET_THEME_IDS as readonly unknown[]).includes(value);
}

export function normalizeThemeId(value: unknown): ThemeId {
  return isValidThemeId(value) ? value : DEFAULT_THEME_ID;
}

/**
 * 主題四個核心色，皆為 `#rrggbb`。
 * 側欄的整套色階（底、面板、格子、控制項、線條）都由這四色推算（assets/themes/trade-skin.css），
 * 所以不再提供卡片色與圓角：卡片色由背景推算，外觀一律直角。舊資料中的 `card`、`radius` 會被忽略。
 */
export interface ThemeCustomColors {
  background: string;
  foreground: string;
  primary: string;
  destructive: string;
}

export type ThemePresetValues = ThemeCustomColors;

export type ThemeOverride = Partial<ThemePresetValues>;

export const THEME_CUSTOM_COLOR_KEYS = [
  'background',
  'foreground',
  'primary',
  'destructive',
] as const;
export type ThemeCustomColorKey = (typeof THEME_CUSTOM_COLOR_KEYS)[number];

export const DEFAULT_THEME_OVERRIDES_JSON = '{}';

/** 十二個內建主題的原廠色票（依 trade-skin.css 的 OKLab／OKLCH 色階甜蜜區間校準，並與 assets/main.css 同步） */
export const THEME_PRESETS: Readonly<Record<PresetThemeId, Readonly<ThemePresetValues>>> =
  Object.freeze({
    ledger: Object.freeze({
      background: '#14120f',
      foreground: '#ddd3c0',
      primary: '#c29a5b',
      destructive: '#cf5a43',
    }),
    'modern-dark': Object.freeze({
      background: '#161719',
      foreground: '#e2e5ea',
      primary: '#6299d6',
      destructive: '#cf5d5a',
    }),
    caffeine: Object.freeze({
      background: '#111111',
      foreground: '#eeeeee',
      primary: '#f0d1b4',
      destructive: '#d55f46',
    }),
    catppuccin: Object.freeze({
      background: '#191926',
      foreground: '#d6dcf2',
      primary: '#b39be8',
      destructive: '#d66778',
    }),
    'graphite-hud': Object.freeze({
      background: '#1b2027',
      foreground: '#e2e7ef',
      primary: '#d29b63',
      destructive: '#d26060',
    }),
    'slate-mist': Object.freeze({
      background: '#cfd8e3',
      foreground: '#141e2e',
      primary: '#2d5e9d',
      destructive: '#a43b3a',
    }),
    'nordic-slate': Object.freeze({
      background: '#212832',
      foreground: '#e4ebf4',
      primary: '#74b9d1',
      destructive: '#ca606a',
    }),
    'warm-parchment': Object.freeze({
      background: '#e0d9c9',
      foreground: '#261f16',
      primary: '#8b4329',
      destructive: '#9d3535',
    }),
    'tactical-olive': Object.freeze({
      background: '#19221b',
      foreground: '#dfeae3',
      primary: '#73c19b',
      destructive: '#d4646b',
    }),
    'celadon-haze': Object.freeze({
      background: '#d0dbd4',
      foreground: '#15251e',
      primary: '#19695e',
      destructive: '#9a3549',
    }),
    'roasted-cocoa': Object.freeze({
      background: '#281b17',
      foreground: '#ede2d9',
      primary: '#d88763',
      destructive: '#cb5a5e',
    }),
    'morandi-ash': Object.freeze({
      background: '#dad2d9',
      foreground: '#211a24',
      primary: '#624998',
      destructive: '#993552',
    }),
  });

export const DEFAULT_CUSTOM_THEME_VALUES: Readonly<ThemePresetValues> = THEME_PRESETS.ledger;

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_PATTERN.test(value);
}

export function normalizeCustomThemeOverride(raw: unknown): ThemeOverride {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: ThemeOverride = {};

  for (const key of THEME_CUSTOM_COLOR_KEYS) {
    const val = record[key];
    if (!isValidHexColor(val)) continue;
    const hex = val.toLowerCase();
    if (hex !== DEFAULT_CUSTOM_THEME_VALUES[key]) out[key] = hex;
  }
  return out;
}

export function parseCustomThemeOverride(raw: unknown): ThemeOverride {
  if (typeof raw !== 'string') return normalizeCustomThemeOverride(raw);
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '{}') return {};
  try {
    return normalizeCustomThemeOverride(JSON.parse(trimmed));
  } catch {
    return {};
  }
}

export function serializeCustomThemeOverride(override: ThemeOverride): string {
  const normalized = normalizeCustomThemeOverride(override);
  return Object.keys(normalized).length === 0
    ? DEFAULT_THEME_OVERRIDES_JSON
    : JSON.stringify(normalized);
}

export function isValidThemeOverridesJson(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function normalizeThemeOverridesJson(value: unknown): string {
  return serializeCustomThemeOverride(parseCustomThemeOverride(value));
}

export function parseCustomThemeValues(raw: unknown): ThemePresetValues {
  return {
    ...DEFAULT_CUSTOM_THEME_VALUES,
    ...parseCustomThemeOverride(raw),
  };
}

export function resolveThemeEffectiveValues(
  themeId: ThemeId,
  customRaw: unknown,
): ThemePresetValues {
  if (isPresetThemeId(themeId)) {
    return { ...THEME_PRESETS[themeId] };
  }
  return parseCustomThemeValues(customRaw);
}

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** OKLab 感知亮度（0–1），用來決定主色與危險色上的文字該用黑或白 */
export function getOklabLightness(hex: string): number {
  const normalized = isValidHexColor(hex) ? hex.toLowerCase() : '#000000';
  const r = srgbChannelToLinear(Number.parseInt(normalized.slice(1, 3), 16));
  const g = srgbChannelToLinear(Number.parseInt(normalized.slice(3, 5), 16));
  const b = srgbChannelToLinear(Number.parseInt(normalized.slice(5, 7), 16));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

/** OKLab 感知亮度門檻：高於此值視為淺色底，配深色字並啟用亮色語意調整 */
export const OKLAB_LIGHT_THRESHOLD = 0.65;

/** 判斷 `#rrggbb` 是否屬於淺色 */
export function isLightColor(hex: string): boolean {
  return getOklabLightness(hex) > OKLAB_LIGHT_THRESHOLD;
}

/** 依背景色亮度推導 `light` 或 `dark` 色彩方案 */
export function resolveColorSchemeForHex(hex: string): ThemeColorScheme {
  return isLightColor(hex) ? 'light' : 'dark';
}

/** 底色亮時配深色字、暗時配白字 */
export function pickContrastForeground(hex: string): string {
  return isLightColor(hex) ? 'oklch(0.2 0 0)' : 'oklch(1 0 0)';
}

/**
 * 解析使用者貼上的自訂主題 JSON。
 * 同時相容內部格式 `{ background, foreground, primary, destructive }`
 * 以及常見設計系統格式 `{ colors: { background, text, primary, danger } }`。
 * 舊版匯出的 `card`／`surface` 與 `radius` 欄位會被忽略。
 */
export function parseThemeImportJson(raw: string): ThemePresetValues | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const colorsSource =
    record.colors && typeof record.colors === 'object' && !Array.isArray(record.colors)
      ? (record.colors as Record<string, unknown>)
      : record;

  const picked: ThemeOverride = {};
  const mapField = (target: ThemeCustomColorKey, aliases: readonly string[]) => {
    for (const alias of aliases) {
      const val = colorsSource[alias];
      if (isValidHexColor(val)) {
        picked[target] = val.toLowerCase();
        return;
      }
    }
  };

  mapField('background', ['background', 'bg']);
  mapField('foreground', ['foreground', 'text']);
  mapField('primary', ['primary']);
  mapField('destructive', ['destructive', 'danger']);

  if (Object.keys(picked).length === 0) return null;
  return {
    ...DEFAULT_CUSTOM_THEME_VALUES,
    ...picked,
  };
}
