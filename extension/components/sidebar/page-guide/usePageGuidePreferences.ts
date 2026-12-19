import { getCurrentScope, nextTick, onScopeDispose, reactive, readonly, type Ref } from 'vue';
import { clampFontSizeScale } from '@/utils/appearance-preferences';
import {
  buildMarketTranslationTogglePatch,
  isMarketTranslationReloadRequired,
} from '@/utils/market-translation';
import { getPageLoadPreferences } from '@/utils/page-load-preferences';
import { DEFAULT_PREFERENCES, type Preferences } from '@/utils/preferences';
import type {
  DisplayLocalePreference,
  ResultModHighlightColor,
  ResultModHighlightStyle,
  SidebarPosition,
} from '@/utils/preferences-contract';
import type { PageGuideHost, PageGuideHostBridge } from './page-guide-host-bridge';
import {
  createInitialSetupState,
  readResultFeatures,
  RESULT_FEATURE_KEYS,
  type PageGuideDemoCursor,
  type PageGuideSetupState,
  type ResultFeatureKey,
} from './page-guide-setup';

export interface UsePageGuidePreferencesOptions {
  attachedHost: Readonly<Ref<PageGuideHost | null>>;
  bridge: PageGuideHostBridge;
  shouldRevealTwoColumnOnEnable: () => boolean;
}

/**
 * 在 PageGuide effectScope 內管理導覽設定狀態（`setup`）、偏好設定訂閱與寫入，
 * 並在 scope 釋放時自動解除訂閱。
 */
export function usePageGuidePreferences(options: UsePageGuidePreferencesOptions) {
  const { attachedHost, bridge, shouldRevealTwoColumnOnEnable } = options;
  const setupWritable = reactive(createInitialSetupState());
  let stopPreferences: (() => void) | undefined;
  let pageLoadMarketBaseline: Readonly<Preferences> | null = null;

  const resetSetupPreferences = () => {
    const { demoPlaying, demoCursor } = setupWritable;
    Object.assign(setupWritable, createInitialSetupState(), { demoPlaying, demoCursor });
  };

  const syncPreferencesSnapshot = (snapshot: Readonly<Preferences>) => {
    setupWritable.displayLocale = snapshot.displayLocale ?? DEFAULT_PREFERENCES.displayLocale;
    setupWritable.marketTranslation = snapshot.marketTranslation === true;
    setupWritable.marketTranslationBilingual = snapshot.marketTranslationBilingual !== false;
    setupWritable.marketTranslationResultBilingual =
      snapshot.marketTranslationResultBilingual === true;
    setupWritable.sidebarPosition = snapshot.sidebarPosition ?? DEFAULT_PREFERENCES.sidebarPosition;
    setupWritable.fontSizeScale = snapshot.fontSizeScale ?? DEFAULT_PREFERENCES.fontSizeScale;
    setupWritable.compactDensity = snapshot.densityScale === 0.8;
    setupWritable.enableTwoColumnLayout = snapshot.enableTwoColumnLayout === true;
    setupWritable.enableAutoHideOfficialHeader = snapshot.enableAutoHideOfficialHeader === true;
    setupWritable.enablePureBackground = snapshot.enablePureBackground === true;
    setupWritable.enableFilterShortcuts = snapshot.enableFilterShortcuts !== false;
    const nextResultFeatures = readResultFeatures(snapshot);
    if (
      RESULT_FEATURE_KEYS.some(
        (key) => nextResultFeatures[key] !== setupWritable.resultFeatures[key],
      )
    ) {
      setupWritable.resultFeatures = nextResultFeatures;
    }
    setupWritable.resultModHighlightStyle =
      snapshot.resultModHighlightStyle ?? DEFAULT_PREFERENCES.resultModHighlightStyle;
    setupWritable.resultModHighlightColor =
      snapshot.resultModHighlightColor ?? DEFAULT_PREFERENCES.resultModHighlightColor;

    if (pageLoadMarketBaseline === null) {
      const baselineReader = attachedHost.value?.getPageLoadPreferences ?? getPageLoadPreferences;
      pageLoadMarketBaseline = baselineReader() ?? snapshot;
    }
    setupWritable.reloadRequired = isMarketTranslationReloadRequired(
      pageLoadMarketBaseline,
      snapshot,
      bridge.getEnvironment(),
    );
  };

  const attach = (host: PageGuideHost) => {
    stopPreferences?.();
    stopPreferences = undefined;
    pageLoadMarketBaseline = null;
    if (host.preferences) {
      stopPreferences = host.preferences.subscribe(syncPreferencesSnapshot);
    } else {
      resetSetupPreferences();
    }
  };

  const detach = () => {
    stopPreferences?.();
    stopPreferences = undefined;
    pageLoadMarketBaseline = null;
    resetSetupPreferences();
  };

  if (getCurrentScope()) {
    onScopeDispose(detach);
  }

  const updatePreference = async (patch: Partial<Preferences>, label: string): Promise<void> => {
    const prefs = attachedHost.value?.preferences;
    if (!prefs) return;
    const outcome = await prefs.update(patch);
    if (!outcome.ok) console.error(`[PoeXD PageGuide] 無法更新${label}:`, outcome.error);
  };

  const setDisplayLocale = (value: DisplayLocalePreference) =>
    updatePreference({ displayLocale: value }, '顯示語言');

  const setMarketTranslation = (value: boolean) => {
    const env = bridge.getEnvironment();
    const patch = buildMarketTranslationTogglePatch(value, setupWritable.displayLocale, {
      browserLocale: env.browserLocale,
      browserLanguages: env.browserLanguages,
    });
    return updatePreference(patch, '市集漢化設定');
  };

  const setMarketTranslationBilingual = (value: boolean) =>
    updatePreference({ marketTranslationBilingual: value }, '市集下拉中英並列');

  const setMarketTranslationResultBilingual = (value: boolean) =>
    updatePreference({ marketTranslationResultBilingual: value }, '市集結果中英並列');

  const setSidebarPosition = (value: SidebarPosition) =>
    updatePreference({ sidebarPosition: value }, '側邊欄位置');

  const setFontSizeScale = (value: number) =>
    updatePreference({ fontSizeScale: clampFontSizeScale(value) }, '字體大小');

  const setCompactDensity = (value: boolean) =>
    updatePreference({ densityScale: value ? 0.8 : 1 }, '緊湊介面');

  const setEnableTwoColumnLayout = async (value: boolean) => {
    await updatePreference({ enableTwoColumnLayout: value }, '寬螢幕雙欄版面');
    // 在官方頁面版面步驟開啟雙欄時，若使用者先前曾收起左篩選欄，一併展開以便即時看到雙欄效果
    if (value && shouldRevealTwoColumnOnEnable()) {
      await nextTick();
      bridge.ensureTwoColumnFiltersVisible();
    }
  };

  const setEnableAutoHideOfficialHeader = (value: boolean) =>
    updatePreference({ enableAutoHideOfficialHeader: value }, '自動收合頂部官方標頭');

  const setEnablePureBackground = (value: boolean) =>
    updatePreference({ enablePureBackground: value }, '隱藏官方網頁背景');

  const setEnableFilterShortcuts = (value: boolean) =>
    updatePreference({ enableFilterShortcuts: value }, '快捷篩選列');

  const setResultFeature = (key: ResultFeatureKey, value: boolean) =>
    updatePreference({ [key]: value }, '結果列功能');

  const setResultModHighlightStyle = (value: ResultModHighlightStyle) =>
    updatePreference({ resultModHighlightStyle: value }, '結果詞綴高亮樣式');

  const setResultModHighlightColor = (value: ResultModHighlightColor) =>
    updatePreference({ resultModHighlightColor: value }, '結果詞綴高亮強調色');

  const setDemoPlaying = (playing: boolean) => {
    setupWritable.demoPlaying = playing;
  };

  const setDemoCursor = (cursor: PageGuideDemoCursor | null) => {
    setupWritable.demoCursor = cursor;
  };

  return {
    setup: readonly(setupWritable) as PageGuideSetupState,
    getDisplayLocale: () => setupWritable.displayLocale,
    attach,
    detach,
    setDemoPlaying,
    setDemoCursor,
    setDisplayLocale,
    setMarketTranslation,
    setMarketTranslationBilingual,
    setMarketTranslationResultBilingual,
    setSidebarPosition,
    setFontSizeScale,
    setCompactDensity,
    setEnableTwoColumnLayout,
    setEnableAutoHideOfficialHeader,
    setEnablePureBackground,
    setEnableFilterShortcuts,
    setResultFeature,
    setResultModHighlightStyle,
    setResultModHighlightColor,
  };
}
