import {
  DEFAULT_THEME_ID,
  DEFAULT_THEME_OVERRIDES_JSON,
  THEME_IDS,
  type ThemeId,
  isValidHexColor,
  isValidThemeId,
  isValidThemeOverridesJson,
  normalizeThemeId,
  normalizeThemeOverridesJson,
} from '@/lib/theme/theme-contract';
import {
  DEFAULT_SIMILAR_TOLERANCE,
  SIMILAR_SEARCH_GOALS,
  SIMILAR_SEARCH_SCOPES,
  SIMILAR_TOLERANCE_BOUNDS,
  WEAPON_MODES,
  type SimilarSearchGoal,
  type SimilarSearchScope,
  type WeaponModePreference,
} from './similar-item-search';
import {
  DEFAULT_FILTER_SHORTCUTS_POE1,
  DEFAULT_FILTER_SHORTCUTS_POE2,
  FILTER_SHORTCUTS_POSITIONS,
  isValidFilterShortcutList,
  type FilterShortcutDefinition,
  type FilterShortcutsPosition,
} from './filter-shortcuts';
import { CONVERSION_CURRENCY_VALUES, type ConversionCurrency } from './price-comparison';
import type { PoeVersion } from './trade-context';

export {
  DEFAULT_THEME_ID,
  DEFAULT_THEME_OVERRIDES_JSON,
  THEME_IDS,
  type ThemeId,
  isValidHexColor,
  isValidThemeId,
  isValidThemeOverridesJson,
  normalizeThemeId,
  normalizeThemeOverridesJson,
};

export const SIDEBAR_POSITIONS = ['left', 'right'] as const;
export type SidebarPosition = (typeof SIDEBAR_POSITIONS)[number];

export const BOOKMARK_BUTTON_POSITIONS = ['top', 'bottom'] as const;
export type BookmarkButtonPosition = (typeof BOOKMARK_BUTTON_POSITIONS)[number];

/** 結果詞綴高亮的外觀樣式預設：glow（原版發光框線）、subtle（簡約框線）、bar（邊緣色條）、fill（純底色） */
export const RESULT_MOD_HIGHLIGHT_STYLES = ['glow', 'subtle', 'bar', 'fill'] as const;
export type ResultModHighlightStyle = (typeof RESULT_MOD_HIGHLIGHT_STYLES)[number];

/** 結果詞綴高亮的強調色票（深色交易頁驗證過的 oklch 配色） */
export const RESULT_MOD_HIGHLIGHT_COLORS = [
  'indigo',
  'gold',
  'emerald',
  'amber',
  'violet',
] as const;
export type ResultModHighlightColor = (typeof RESULT_MOD_HIGHLIGHT_COLORS)[number];

/** 左鍵點選書籤或搜尋歷史時：開啟搜尋，或切換 Search Preview（見 GLOSSARY.md）。 */
export const SEARCH_ENTRY_CLICK_ACTIONS = ['open', 'preview'] as const;
export type SearchEntryClickAction = (typeof SEARCH_ENTRY_CLICK_ACTIONS)[number];

/** 舊版書籤與歷史共用的左鍵動作鍵（依優先順序遷移至各自獨立的偏好） */
export const LEGACY_SEARCH_ENTRY_CLICK_ACTION_KEYS = [
  'searchEntryClickAction',
  'searchEntryClickAction_poe1',
  'searchEntryClickAction_poe2',
] as const;

const isSearchEntryClickAction = (value: unknown): value is SearchEntryClickAction =>
  (SEARCH_ENTRY_CLICK_ACTIONS as readonly unknown[]).includes(value);

/** 從舊版共用鍵推導書籤或歷史的左鍵點擊行為；無有效舊值時回傳 undefined。 */
export function migrateLegacySearchEntryClickAction(
  stored: Readonly<Record<string, unknown>>,
): SearchEntryClickAction | undefined {
  for (const key of LEGACY_SEARCH_ENTRY_CLICK_ACTION_KEYS) {
    const value = stored[key];
    if (isSearchEntryClickAction(value)) return value;
  }
  return undefined;
}

export const DENSITY_SCALE_VALUES = [1, 0.8] as const;
export type DensityScale = (typeof DENSITY_SCALE_VALUES)[number];

export const SIDEBAR_WIDTH_BOUNDS = Object.freeze({
  min: 300,
  max: 800,
});

/** 雙欄版面篩選欄寬度上下限（px） */
export const TWO_COLUMN_FILTER_WIDTH_BOUNDS = Object.freeze({
  min: 360,
  max: 1200,
});

/** 雙欄版面最大整體寬度選項 */
export const TWO_COLUMN_MAX_WIDTH_VALUES = ['full', '2200', '1920', '1600'] as const;
export type TwoColumnMaxWidth = (typeof TWO_COLUMN_MAX_WIDTH_VALUES)[number];

/** 收合標籤距離視窗頂端的位置（px）；實際顯示時再依視窗高度限制在畫面內 */
export const COLLAPSED_TAB_TOP_BOUNDS = Object.freeze({
  min: 0,
  max: 4000,
});

export const FONT_SIZE_SCALE_BOUNDS = Object.freeze({
  min: 0.8,
  max: 2,
});

export const FONT_SIZE_PERCENT_STEP = 5;

export const LIVE_SEARCH_RESUME_MODES = ['off', 'prompt', 'auto'] as const;
export type LiveSearchResumeMode = (typeof LIVE_SEARCH_RESUME_MODES)[number];

/** 主控台結果展示區保留的最多筆數，超過時淘汰最舊的結果以避免官方渲染過多卡片。 */
export const LIVE_SEARCH_MAX_DISPLAYED_RESULTS_VALUES = [50, 100, 200, 500] as const;
export type LiveSearchMaxDisplayedResults =
  (typeof LIVE_SEARCH_MAX_DISPLAYED_RESULTS_VALUES)[number];

/** 主控台在速率受限排隊時的抓取順序：最新優先（LIFO）或依序（FIFO）。 */
export const LIVE_SEARCH_FETCH_ORDER_VALUES = ['newest', 'oldest'] as const;
export type LiveSearchFetchOrder = (typeof LIVE_SEARCH_FETCH_ORDER_VALUES)[number];

/**
 * 主控台待抓取物品排隊最多等待的秒數。官方推播 token 約 7 秒後失效，超過 7 秒沒有意義；
 * 好物品常在數秒內被買走，預設 1 秒。
 */
export const LIVE_SEARCH_TOKEN_MAX_AGE_BOUNDS = Object.freeze({
  min: 1,
  max: 7,
});
export type LiveSearchTokenMaxAgeSec = number;

export const SUPPORTED_LOCALES = [
  'en',
  'zh-TW',
  'zh-CN',
  'ja',
  'ko',
  'ru',
  'de',
  'fr',
  'es',
  'pt',
  'th',
] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const SUPPORTED_UI_LOCALES = ['zh-TW', 'zh-CN', 'en'] as const;
export type SupportedUiLocale = (typeof SUPPORTED_UI_LOCALES)[number];

export const DISPLAY_LOCALE_VALUES = ['auto', ...SUPPORTED_LOCALES] as const;
export type DisplayLocalePreference = (typeof DISPLAY_LOCALE_VALUES)[number];

/** 舊版依遊戲版本分開儲存的詞綴顯示語系 key，依優先順序排列（已併入全域 displayLocale） */
export const LEGACY_DISPLAY_LOCALE_KEYS = [
  'affixDisplayLocale_poe2',
  'affixDisplayLocale_poe1',
  'affixDisplayLocale',
] as const;

const isDisplayLocalePreference = (value: unknown): value is DisplayLocalePreference =>
  (DISPLAY_LOCALE_VALUES as readonly unknown[]).includes(value);

/**
 * 從舊版 key 推導 displayLocale：優先採用第一個明確指定的語系，否則為 auto；
 * 沒有任何有效舊值時回傳 undefined（代表無需遷移）。
 */
export function migrateLegacyDisplayLocale(
  stored: Readonly<Record<string, unknown>>,
): DisplayLocalePreference | undefined {
  const candidates = LEGACY_DISPLAY_LOCALE_KEYS.map((key) => stored[key]).filter(
    isDisplayLocalePreference,
  );
  if (candidates.length === 0) return undefined;
  return candidates.find((c) => c !== 'auto') ?? 'auto';
}

/** 讀取已儲存的 displayLocale；缺少或無效時退回舊版 key 遷移結果，最後為 auto */
export function resolveStoredDisplayLocale(
  stored: Readonly<Record<string, unknown>> | undefined | null,
): DisplayLocalePreference {
  if (!stored) return 'auto';
  if (isDisplayLocalePreference(stored.displayLocale)) return stored.displayLocale;
  return migrateLegacyDisplayLocale(stored) ?? 'auto';
}

export const SUPPORTED_AFFIX_LOCALES = SUPPORTED_LOCALES;
export type SupportedAffixLocale = SupportedLocale;

export const AFFIX_DISPLAY_LOCALE_VALUES = DISPLAY_LOCALE_VALUES;
export type AffixDisplayLocalePreference = DisplayLocalePreference;

export interface Preferences {
  addBookmarkBtnPosition: BookmarkButtonPosition;
  bookmarkClickAction: SearchEntryClickAction;
  /** 收合標籤可沿面板所在側邊上下拖曳，記住距離視窗頂端的位置（px） */
  collapsedTabTop: number;
  densityScale: number;
  displayLocale: DisplayLocalePreference;
  enableAffixSelector: boolean;
  /** 詞綴選擇器的詞綴列是否顯示詞綴標籤（記憶於標籤設定內） */
  showAffixModTags: boolean;
  /** 自動收合頂部官方標頭（帳號、金幣、Logo 與語系列；單欄與雙欄模式皆可用） */
  enableAutoHideOfficialHeader: boolean;
  enableAutoTitle: boolean;
  /** 遊戲資料更新（ADR-0022）：兩次發版之間自動取得較新的遊戲資料；關閉時刪除已下載的資料 */
  enableDataUpdate: boolean;
  /** 快捷篩選（Filter Shortcut）總開關：於官方搜尋控制列上方顯示快捷篩選列 */
  enableFilterShortcuts: boolean;
  enableFilterTilde: boolean;
  enableHotkeys: boolean;
  enableItemNormalizer: boolean;
  enablePriceComparison: boolean;
  /** 換算價的換算單位（Conversion Currency，見 GLOSSARY.md）：auto 依金額挑選，其餘固定該主要通貨 */
  priceConversionCurrency: ConversionCurrency;
  enablePureBackground: boolean;
  enableResultExternalLinks: boolean;
  enableResultModHighlight: boolean;
  /** 懸停結果列詞綴時顯示整列淡底與行首暖金指示條，方便沿橫向對齊詞綴、階級與快捷按鈕 */
  enableResultModHoverGuide: boolean;
  enableResultModQuickFilter: boolean;
  /** 結果列詞綴常駐顯示官方前後綴階級與數值範圍（`.lc.l .d`），不需逐行懸停 */
  enableResultModRanges: boolean;
  enableResultPobCopy: boolean;
  /** 結果列左上角的「相似」按鈕（找相似，ADR-0020）；釘選物品與 Result Board 的入口不受影響 */
  enableResultSimilarSearch: boolean;
  enableSearchTilde: boolean;
  enableTierHelper: boolean;
  /** 寬螢幕雙欄版面：固定篩選條件與結果並排顯示（窄視窗自動退回單欄） */
  enableTwoColumnLayout: boolean;
  /** 快捷篩選（Filter Shortcut，見 GLOSSARY.md）：依遊戲版本獨立儲存的快捷按鈕清單 */
  filterShortcuts: readonly FilterShortcutDefinition[];
  /** 快捷篩選列停靠位置：top（搜尋名稱列下方）或 bottom（搜尋按鈕列上方） */
  filterShortcutsPosition: FilterShortcutsPosition;
  /** 快捷篩選列固定顯示：單欄捲動時貼住畫面頂端（停在上方）或底端（停在下方） */
  filterShortcutsSticky: boolean;
  fontSizeScale: number;
  historyClickAction: SearchEntryClickAction;
  hotkeyClear: string;
  hotkeyFocus: string;
  /** 開啟快速開啟（Quick Open）的快捷鍵 */
  hotkeyQuickOpen: string;
  /** 展開或收合側邊欄的快捷鍵；預設不設定 */
  hotkeyToggleSidebar: string;
  /** 主控台桌面通知：背景或未聚焦時透過瀏覽器原生 Notification API 提示新結果 */
  liveSearchDesktopNotificationEnabled: boolean;
  /** 主控台在速率受限排隊時的抓取順序 */
  liveSearchFetchOrder: LiveSearchFetchOrder;
  liveSearchMaxDisplayedResults: LiveSearchMaxDisplayedResults;
  liveSearchResumeMode: LiveSearchResumeMode;
  liveSearchSelectedLeague: string;
  /** 主控台通知音效（ADR-0016）：播放官方 <audio>，音效與音量跟隨官方設定 */
  liveSearchSoundEnabled: boolean;
  /** 主控台待抓取物品的新鮮度上限（秒）；0 代表不丟棄 */
  liveSearchTokenMaxAgeSec: LiveSearchTokenMaxAgeSec;
  /** 市集漢化（ADR-0012）：國際服英文市集頁以 Display Locale 的繁中或簡中顯示 */
  marketTranslation: boolean;
  /** 市集漢化的下拉選單（詞綴、通貨、物品）顯示成「中文 (English)」，中英文都搜得到 */
  marketTranslationBilingual: boolean;
  /** 市集漢化的搜尋結果詞綴在譯文下方以淡色副標顯示英文原文 */
  marketTranslationResultBilingual: boolean;
  /** 市集漢化開啟時一併翻譯 pobb.in 分享頁（裝備、寶石、天賦與摘要） */
  marketTranslationPobbin: boolean;
  /** 滾輪停在已聚焦的數值欄位上時只捲動頁面、不步進數值（Chrome 原生會步進，預設保留原生行為） */
  preventNumberInputWheel: boolean;
  /** 結果詞綴高亮的強調色票 */
  resultModHighlightColor: ResultModHighlightColor;
  /** 結果詞綴高亮的外觀樣式預設 */
  resultModHighlightStyle: ResultModHighlightStyle;
  /** Sidebar Module 開關（見 utils/sidebar-modules.ts）：關閉後導覽列不顯示，相關頁面注入 UI 也停用 */
  sidebarModuleBookmarks: boolean;
  sidebarModuleHistory: boolean;
  sidebarModuleLiveSearch: boolean;
  sidebarModuleMarketAnalytics: boolean;
  sidebarModulePinnedItems: boolean;
  sidebarModulePobBuild: boolean;
  sidebarModuleResultBoard: boolean;
  sidebarModuleStatGroupTemplates: boolean;
  sidebarPosition: SidebarPosition;
  /** 釘住時側邊欄推開官方頁面常駐；未釘住時浮在頁面上，點外面或按 Esc 就收起，頁面載入時一律收合 */
  sidebarPinned: boolean;
  sidebarWidth: number;
  /** 找相似（ADR-0020）預設以同類別或同基底搜尋 */
  similarSearchScope: SimilarSearchScope;
  /** 找相似的搜尋目標：同級（數值相近、價格由低到高）或升級（同詞綴、高數值優先） */
  similarSearchGoal: SimilarSearchGoal;
  /** 找相似的容忍度（%）：每個門檻取 Source Item 數值的這個比例 */
  similarSearchTolerance: number;
  /** 找相似的武器比較方式；auto 依 DPS 組成判斷，none 不比較傷害屬性 */
  similarSearchWeaponMode: WeaponModePreference;
  /** 找相似的防具是否比較防禦屬性（不比較時改以局部防禦詞綴參考） */
  similarSearchCompareDefences: boolean;
  theme: ThemeId;
  /** 各主題獨立保存的色彩與圓角覆寫（正規化 JSON 字串） */
  themeCustomOverrides: string;
  /** 雙欄版面篩選欄偏好的寬度（px） */
  twoColumnFilterWidth: number;
  /** 雙欄版面最大整體寬度（'full' 為不限） */
  twoColumnMaxWidth: TwoColumnMaxWidth;
}

/** 設定頁可錄製的網頁快捷鍵；同一組按鍵只能綁其中一個 */
export type HotkeyPreferenceKey =
  | 'hotkeyFocus'
  | 'hotkeyClear'
  | 'hotkeyQuickOpen'
  | 'hotkeyToggleSidebar';

export type PreferenceScope = 'global' | 'versioned';

export interface PreferenceDescriptor<T> {
  readonly scope: PreferenceScope;
  readonly default: T;
  readonly defaultByVersion?: Readonly<Record<PoeVersion, T>>;
  readonly validate: (value: unknown) => boolean;
  readonly normalize?: (value: unknown) => T;
  /** 標記曾經依遊戲版本（`${name}_poe1` / `${name}_poe2`）儲存、現已併入全域的偏好 */
  readonly legacyVersionedGlobal?: true;
  /** 需於初始化時一併讀取的舊版儲存 key */
  readonly legacyKeys?: readonly string[];
  /** 當目前 key 未設定時，從舊版儲存資料推導遷移值；無需遷移時回傳 undefined */
  readonly legacyMigrate?: (stored: Readonly<Record<string, unknown>>) => T | undefined;
}

type PreferenceSchemaMap = {
  readonly [K in keyof Preferences]: PreferenceDescriptor<Preferences[K]>;
};

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isString = (value: unknown): value is string => typeof value === 'string';
const isOneOf =
  <T extends readonly unknown[]>(values: T) =>
  (value: unknown): value is T[number] =>
    values.includes(value);
const isFiniteNumberInRange =
  (bounds: Readonly<{ min: number; max: number }>) =>
  (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= bounds.min &&
    value <= bounds.max;
const isIntegerInRange =
  (bounds: Readonly<{ min: number; max: number }>) =>
  (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= bounds.min &&
    value <= bounds.max;

/** 舊版允許 0（不限）與最多 300 秒：0 或超過上限都視為「等到官方期限」，換成上限 */
const normalizeTokenMaxAgeSec = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 1;
  if (value === 0) return LIVE_SEARCH_TOKEN_MAX_AGE_BOUNDS.max;
  return Math.min(
    LIVE_SEARCH_TOKEN_MAX_AGE_BOUNDS.max,
    Math.max(LIVE_SEARCH_TOKEN_MAX_AGE_BOUNDS.min, Math.round(value)),
  );
};

const SIMILAR_WEAPON_MODE_VALUES: readonly WeaponModePreference[] = [
  'auto',
  ...WEAPON_MODES,
  'none',
];

const isDensityScale = isOneOf(DENSITY_SCALE_VALUES);
const normalizeDensityScale = (value: unknown): number => {
  if (isDensityScale(value)) return value;
  if (value === 0.7 || value === 0.85) return 0.8;
  return 1;
};

/**
 * 單一宣告式 Preference schema：集中宣告每個偏好的 scope、預設值、驗證器、
 * 正規化與舊版遷移規則；預設值表、全域白名單與驗證邏輯皆由此推導。
 */
export const PREFERENCE_SCHEMA = Object.freeze({
  theme: {
    scope: 'global',
    default: DEFAULT_THEME_ID,
    validate: isValidThemeId,
    normalize: normalizeThemeId,
  },
  themeCustomOverrides: {
    scope: 'global',
    default: DEFAULT_THEME_OVERRIDES_JSON,
    validate: isValidThemeOverridesJson,
    normalize: normalizeThemeOverridesJson,
  },
  displayLocale: {
    scope: 'global',
    default: 'auto',
    validate: isDisplayLocalePreference,
    legacyKeys: LEGACY_DISPLAY_LOCALE_KEYS,
    legacyMigrate: migrateLegacyDisplayLocale,
  },
  marketTranslation: { scope: 'global', default: false, validate: isBoolean },
  marketTranslationBilingual: { scope: 'global', default: true, validate: isBoolean },
  marketTranslationResultBilingual: { scope: 'global', default: false, validate: isBoolean },
  marketTranslationPobbin: { scope: 'global', default: true, validate: isBoolean },
  enableDataUpdate: { scope: 'global', default: true, validate: isBoolean },
  collapsedTabTop: {
    scope: 'global',
    default: 100,
    validate: isFiniteNumberInRange(COLLAPSED_TAB_TOP_BOUNDS),
    legacyVersionedGlobal: true,
  },
  sidebarPosition: {
    scope: 'global',
    default: 'left',
    validate: isOneOf(SIDEBAR_POSITIONS),
    legacyVersionedGlobal: true,
  },
  sidebarPinned: { scope: 'global', default: true, validate: isBoolean },
  sidebarWidth: {
    scope: 'global',
    default: 380,
    validate: isFiniteNumberInRange(SIDEBAR_WIDTH_BOUNDS),
    legacyVersionedGlobal: true,
  },
  fontSizeScale: {
    scope: 'global',
    default: 1,
    validate: isFiniteNumberInRange(FONT_SIZE_SCALE_BOUNDS),
    legacyVersionedGlobal: true,
  },
  densityScale: {
    scope: 'global',
    default: 1,
    validate: isDensityScale,
    normalize: normalizeDensityScale,
    legacyVersionedGlobal: true,
  },
  enablePureBackground: {
    scope: 'global',
    default: false,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableTwoColumnLayout: { scope: 'global', default: false, validate: isBoolean },
  enableAutoHideOfficialHeader: { scope: 'global', default: false, validate: isBoolean },
  twoColumnFilterWidth: {
    scope: 'global',
    default: 560,
    validate: isFiniteNumberInRange(TWO_COLUMN_FILTER_WIDTH_BOUNDS),
  },
  twoColumnMaxWidth: {
    scope: 'global',
    default: 'full',
    validate: isOneOf(TWO_COLUMN_MAX_WIDTH_VALUES),
  },
  enableAutoTitle: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableHotkeys: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  hotkeyFocus: {
    scope: 'global',
    default: '/',
    validate: isString,
    legacyVersionedGlobal: true,
  },
  hotkeyClear: {
    scope: 'global',
    default: '\\',
    validate: isString,
    legacyVersionedGlobal: true,
  },
  hotkeyQuickOpen: { scope: 'global', default: 'Ctrl+k', validate: isString },
  hotkeyToggleSidebar: { scope: 'global', default: '', validate: isString },
  enableSearchTilde: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableFilterShortcuts: { scope: 'global', default: true, validate: isBoolean },
  filterShortcutsPosition: {
    scope: 'global',
    default: 'bottom',
    validate: isOneOf(FILTER_SHORTCUTS_POSITIONS),
  },
  filterShortcutsSticky: { scope: 'global', default: true, validate: isBoolean },
  enableFilterTilde: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  preventNumberInputWheel: { scope: 'global', default: false, validate: isBoolean },
  addBookmarkBtnPosition: {
    scope: 'global',
    default: 'top',
    validate: isOneOf(BOOKMARK_BUTTON_POSITIONS),
    legacyVersionedGlobal: true,
  },
  bookmarkClickAction: {
    scope: 'global',
    default: 'preview',
    validate: isSearchEntryClickAction,
    legacyKeys: LEGACY_SEARCH_ENTRY_CLICK_ACTION_KEYS,
    legacyMigrate: migrateLegacySearchEntryClickAction,
  },
  historyClickAction: {
    scope: 'global',
    default: 'preview',
    validate: isSearchEntryClickAction,
    legacyKeys: LEGACY_SEARCH_ENTRY_CLICK_ACTION_KEYS,
    legacyMigrate: migrateLegacySearchEntryClickAction,
  },
  enableAffixSelector: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  showAffixModTags: { scope: 'global', default: true, validate: isBoolean },
  enablePriceComparison: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableResultExternalLinks: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableResultModHighlight: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  resultModHighlightStyle: {
    scope: 'global',
    default: 'glow',
    validate: isOneOf(RESULT_MOD_HIGHLIGHT_STYLES),
  },
  resultModHighlightColor: {
    scope: 'global',
    default: 'indigo',
    validate: isOneOf(RESULT_MOD_HIGHLIGHT_COLORS),
  },
  enableResultModQuickFilter: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableResultModRanges: { scope: 'global', default: false, validate: isBoolean },
  enableResultModHoverGuide: { scope: 'global', default: true, validate: isBoolean },
  enableResultPobCopy: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  enableResultSimilarSearch: { scope: 'global', default: true, validate: isBoolean },
  enableTierHelper: {
    scope: 'global',
    default: true,
    validate: isBoolean,
    legacyVersionedGlobal: true,
  },
  similarSearchTolerance: {
    scope: 'global',
    default: DEFAULT_SIMILAR_TOLERANCE,
    validate: isIntegerInRange(SIMILAR_TOLERANCE_BOUNDS),
  },
  similarSearchScope: {
    scope: 'global',
    default: 'category',
    validate: isOneOf(SIMILAR_SEARCH_SCOPES),
  },
  similarSearchGoal: {
    scope: 'global',
    default: 'comparable',
    validate: isOneOf(SIMILAR_SEARCH_GOALS),
  },
  similarSearchWeaponMode: {
    scope: 'global',
    default: 'auto',
    validate: isOneOf(SIMILAR_WEAPON_MODE_VALUES),
  },
  similarSearchCompareDefences: { scope: 'global', default: true, validate: isBoolean },
  enableItemNormalizer: { scope: 'versioned', default: true, validate: isBoolean },
  priceConversionCurrency: {
    scope: 'versioned',
    default: 'auto',
    validate: isOneOf(CONVERSION_CURRENCY_VALUES),
  },
  liveSearchDesktopNotificationEnabled: { scope: 'versioned', default: false, validate: isBoolean },
  liveSearchFetchOrder: {
    scope: 'versioned',
    default: 'newest',
    validate: isOneOf(LIVE_SEARCH_FETCH_ORDER_VALUES),
  },
  liveSearchMaxDisplayedResults: {
    scope: 'versioned',
    default: 100,
    validate: isOneOf(LIVE_SEARCH_MAX_DISPLAYED_RESULTS_VALUES),
  },
  liveSearchResumeMode: {
    scope: 'versioned',
    default: 'prompt',
    validate: isOneOf(LIVE_SEARCH_RESUME_MODES),
  },
  liveSearchSelectedLeague: {
    scope: 'versioned',
    default: '',
    validate: isString,
  },
  liveSearchSoundEnabled: { scope: 'versioned', default: true, validate: isBoolean },
  liveSearchTokenMaxAgeSec: {
    scope: 'versioned',
    default: 1,
    validate: isIntegerInRange(LIVE_SEARCH_TOKEN_MAX_AGE_BOUNDS),
    normalize: normalizeTokenMaxAgeSec,
  },
  sidebarModuleBookmarks: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModuleHistory: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModuleLiveSearch: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModuleMarketAnalytics: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModulePinnedItems: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModulePobBuild: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModuleResultBoard: { scope: 'versioned', default: true, validate: isBoolean },
  sidebarModuleStatGroupTemplates: { scope: 'versioned', default: true, validate: isBoolean },
  filterShortcuts: {
    scope: 'versioned',
    default: DEFAULT_FILTER_SHORTCUTS_POE2,
    defaultByVersion: {
      poe1: DEFAULT_FILTER_SHORTCUTS_POE1,
      poe2: DEFAULT_FILTER_SHORTCUTS_POE2,
    },
    validate: isValidFilterShortcutList,
  },
} as const satisfies PreferenceSchemaMap);

type PreferenceSchema = typeof PREFERENCE_SCHEMA;

export type PreferenceName = keyof Preferences;
export type GlobalPreferenceName = {
  [K in keyof PreferenceSchema]: PreferenceSchema[K]['scope'] extends 'global' ? K : never;
}[keyof PreferenceSchema];
export type VersionedPreferenceName = Exclude<PreferenceName, GlobalPreferenceName>;
export type LegacyVersionedGlobalPreferenceName = {
  [K in keyof PreferenceSchema]: PreferenceSchema[K] extends { legacyVersionedGlobal: true }
    ? K
    : never;
}[keyof PreferenceSchema];
export type GlobalPreferences = Pick<Preferences, GlobalPreferenceName>;
export type VersionedPreferences = Pick<Preferences, VersionedPreferenceName>;

export const PREFERENCE_NAMES: readonly PreferenceName[] = Object.freeze(
  Object.keys(PREFERENCE_SCHEMA) as PreferenceName[],
);

export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze(
  Object.fromEntries(
    PREFERENCE_NAMES.map((name) => [name, PREFERENCE_SCHEMA[name].default]),
  ) as unknown as Preferences,
);

export const GLOBAL_PREFERENCE_NAMES: readonly GlobalPreferenceName[] = Object.freeze(
  PREFERENCE_NAMES.filter(
    (name): name is GlobalPreferenceName => PREFERENCE_SCHEMA[name].scope === 'global',
  ),
);

const GLOBAL_PREFERENCE_NAME_SET = new Set<string>(GLOBAL_PREFERENCE_NAMES);

/** 曾經依遊戲版本（`${name}_poe1` / `${name}_poe2`）儲存、現已併入全域的偏好名稱 */
export const LEGACY_VERSIONED_GLOBAL_PREFERENCE_NAMES: readonly LegacyVersionedGlobalPreferenceName[] =
  Object.freeze(
    PREFERENCE_NAMES.filter(
      (name): name is LegacyVersionedGlobalPreferenceName =>
        'legacyVersionedGlobal' in PREFERENCE_SCHEMA[name] &&
        PREFERENCE_SCHEMA[name].legacyVersionedGlobal === true,
    ),
  );

export function isGlobalPreference(name: string): name is GlobalPreferenceName {
  return GLOBAL_PREFERENCE_NAME_SET.has(name);
}

export function getPreferenceStorageKey(name: keyof Preferences, version: PoeVersion): string {
  return isGlobalPreference(name) ? name : `${name}_${version}`;
}

const PREFERENCE_SCHEMA_MAP: PreferenceSchemaMap = PREFERENCE_SCHEMA;

export function isValidPreference(name: keyof Preferences, value: unknown): boolean {
  if (!Object.prototype.hasOwnProperty.call(PREFERENCE_SCHEMA, name)) return false;
  return PREFERENCE_SCHEMA_MAP[name].validate(value);
}

export function getDefaultPreference<K extends keyof Preferences>(
  name: K,
  version?: PoeVersion,
): Preferences[K] {
  const descriptor = PREFERENCE_SCHEMA_MAP[name];
  if (version && descriptor.defaultByVersion) {
    return descriptor.defaultByVersion[version];
  }
  return descriptor.default;
}

export function getDefaultPreferences(version: PoeVersion): Preferences {
  return Object.fromEntries(
    PREFERENCE_NAMES.map((name) => [name, getDefaultPreference(name, version)]),
  ) as unknown as Preferences;
}

export function normalizePreference<K extends keyof Preferences>(
  name: K,
  value: unknown,
  version?: PoeVersion,
): Preferences[K] {
  const descriptor = PREFERENCE_SCHEMA_MAP[name];
  if (descriptor.normalize) return descriptor.normalize(value);
  return descriptor.validate(value)
    ? (value as Preferences[K])
    : getDefaultPreference(name, version);
}
