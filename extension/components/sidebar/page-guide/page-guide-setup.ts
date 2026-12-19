import type { I18nKey } from '@/utils/i18n';
import {
  DEFAULT_PREFERENCES,
  type DisplayLocalePreference,
  type ResultModHighlightColor,
  type ResultModHighlightStyle,
  type SidebarPosition,
} from '@/utils/preferences-contract';
import type { PageGuideDemoFocus } from './page-guide-tour';

/** 結果列示意裡可以直接開關的功能（偏好設定 key） */
export type ResultFeatureKey =
  | 'sidebarModulePinnedItems'
  | 'enableResultSimilarSearch'
  | 'enableResultPobCopy'
  | 'enableResultExternalLinks'
  | 'enableResultModHighlight'
  | 'enableResultModQuickFilter'
  | 'enableResultModRanges'
  | 'enableResultModHoverGuide'
  | 'enablePriceComparison';

export type ResultFeatureFlags = Readonly<Record<ResultFeatureKey, boolean>>;

export const RESULT_FEATURE_KEYS: readonly ResultFeatureKey[] = Object.freeze([
  'sidebarModulePinnedItems',
  'enableResultSimilarSearch',
  'enableResultPobCopy',
  'enableResultExternalLinks',
  'enableResultModHighlight',
  'enableResultModQuickFilter',
  'enableResultModRanges',
  'enableResultModHoverGuide',
  'enablePriceComparison',
]);

/** 從偏好設定讀出結果列功能開關；未提供時沿用 DEFAULT_PREFERENCES 的預設值 */
export function readResultFeatures(
  preferences: Readonly<Partial<Record<ResultFeatureKey, unknown>>>,
): ResultFeatureFlags {
  return Object.freeze(
    Object.fromEntries(
      RESULT_FEATURE_KEYS.map((key) => [
        key,
        typeof preferences[key] === 'boolean' ? preferences[key] : DEFAULT_PREFERENCES[key],
      ]),
    ),
  ) as ResultFeatureFlags;
}

/** 收合／詞綴／階級示範中的模擬滑鼠游標（視窗座標） */
export interface PageGuideDemoCursor {
  readonly x: number;
  readonly y: number;
  readonly pressed: boolean;
}

export interface PageGuideSetupState {
  readonly displayLocale: DisplayLocalePreference;
  readonly marketTranslation: boolean;
  readonly marketTranslationBilingual: boolean;
  readonly marketTranslationResultBilingual: boolean;
  readonly reloadRequired: boolean;
  readonly sidebarPosition: SidebarPosition;
  readonly fontSizeScale: number;
  readonly compactDensity: boolean;
  readonly enableTwoColumnLayout: boolean;
  readonly enableAutoHideOfficialHeader: boolean;
  readonly enablePureBackground: boolean;
  /** 快捷篩選列是否開啟；導覽的快捷篩選步驟可直接切換 */
  readonly enableFilterShortcuts: boolean;
  readonly resultFeatures: ResultFeatureFlags;
  readonly resultModHighlightStyle: ResultModHighlightStyle;
  readonly resultModHighlightColor: ResultModHighlightColor;
  readonly demoPlaying: boolean;
  readonly demoCursor: PageGuideDemoCursor | null;
}

export type MutablePageGuideSetupState = {
  -readonly [K in keyof PageGuideSetupState]: PageGuideSetupState[K];
};

export function createInitialSetupState(): MutablePageGuideSetupState {
  return {
    displayLocale: DEFAULT_PREFERENCES.displayLocale,
    marketTranslation: DEFAULT_PREFERENCES.marketTranslation,
    marketTranslationBilingual: DEFAULT_PREFERENCES.marketTranslationBilingual,
    marketTranslationResultBilingual: DEFAULT_PREFERENCES.marketTranslationResultBilingual,
    reloadRequired: false,
    sidebarPosition: DEFAULT_PREFERENCES.sidebarPosition,
    fontSizeScale: DEFAULT_PREFERENCES.fontSizeScale,
    compactDensity: DEFAULT_PREFERENCES.densityScale === 0.8,
    enableTwoColumnLayout: DEFAULT_PREFERENCES.enableTwoColumnLayout,
    enableAutoHideOfficialHeader: DEFAULT_PREFERENCES.enableAutoHideOfficialHeader,
    enablePureBackground: DEFAULT_PREFERENCES.enablePureBackground,
    enableFilterShortcuts: DEFAULT_PREFERENCES.enableFilterShortcuts,
    resultFeatures: readResultFeatures(DEFAULT_PREFERENCES),
    resultModHighlightStyle: DEFAULT_PREFERENCES.resultModHighlightStyle,
    resultModHighlightColor: DEFAULT_PREFERENCES.resultModHighlightColor,
    demoPlaying: false,
    demoCursor: null,
  };
}

/**
 * 導覽裡的語言選項：介面只有這幾種語言，其他詞綴語系到設定頁調整。
 * 語言名稱用各自的寫法，看不懂目前介面語言的人也認得出來。
 */
export const PAGE_GUIDE_LOCALE_CHOICES: readonly {
  value: DisplayLocalePreference;
  /** 不指定時用 i18n 的「自動」 */
  nativeLabel?: string;
}[] = Object.freeze([
  { value: 'auto' },
  { value: 'zh-TW', nativeLabel: '繁體中文' },
  { value: 'zh-CN', nativeLabel: '简体中文' },
  { value: 'en', nativeLabel: 'English' },
]);

/** 各結果步驟說明框裡的功能開關 */
export const RESULT_FEATURE_TOGGLES: Readonly<
  Record<PageGuideDemoFocus, readonly { key: ResultFeatureKey; labelKey: I18nKey }[]>
> = Object.freeze({
  actions: [
    { key: 'sidebarModulePinnedItems', labelKey: 'sidebar.nav.pinnedItems' },
    { key: 'enableResultSimilarSearch', labelKey: 'settings.resultSimilarSearch.label' },
    { key: 'enableResultPobCopy', labelKey: 'settings.resultPobCopy.label' },
    { key: 'enableResultExternalLinks', labelKey: 'settings.resultExternalLinks.label' },
  ],
  mods: [
    { key: 'enableResultModHighlight', labelKey: 'settings.resultModHighlight.label' },
    { key: 'enableResultModQuickFilter', labelKey: 'settings.resultModQuickFilter.label' },
    { key: 'enableResultModRanges', labelKey: 'settings.resultModRanges.label' },
    { key: 'enableResultModHoverGuide', labelKey: 'settings.resultModHoverGuide.label' },
  ],
  price: [{ key: 'enablePriceComparison', labelKey: 'settings.priceComparison.label' }],
});
