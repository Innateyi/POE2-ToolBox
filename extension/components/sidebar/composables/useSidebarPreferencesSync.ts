import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  readonly,
  shallowRef,
  watch,
} from 'vue';
import { clampFontSizeScale } from '@/utils/appearance-preferences';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { DEFAULT_PREFERENCES, getPreferences, type PreferencesModule } from '@/utils/preferences';
import {
  DEFAULT_SIDEBAR_MODULE_PREFERENCES,
  SIDEBAR_MODULE_PREFERENCE_KEYS,
  isSidebarModuleEnabled,
  resolveActivePaneTab,
  resolveVisiblePaneTabs,
  type SidebarModuleId,
  type SidebarModulePreferenceKey,
} from '@/utils/sidebar-modules';
import { createVersionedStorageKeys, readStorageValue } from '@/utils/storage-contracts';
import type { PoeVersion } from '@/utils/trade-context';
import { SIDEBAR_NAV_TABS } from '../sidebar-module-presentation';

export interface UseSidebarPreferencesSyncOptions {
  version: PoeVersion;
  onCollapsedTabTopChange: (top: number) => void;
  onExternalCollapseChange: (collapsed: boolean) => void;
  onPreferencesLoaded?: (module: PreferencesModule) => void;
  onModulePrefsChanged?: (prefs: Record<SidebarModulePreferenceKey, boolean>) => void;
  /** 主控台的側邊欄就是主控台本身，不受「釘住」偏好影響 */
  alwaysPinned?: boolean;
}

/**
 * 同步側邊欄的偏好設定（位置、寬度、字級、密度、模組開關）與本機狀態（收合、作用中分頁）。
 * 初次還原 activeTab 不會回寫 storage，僅在使用者切換或模組停用回退時持久化。
 */
export function useSidebarPreferencesSync({
  version,
  onCollapsedTabTopChange,
  onExternalCollapseChange,
  onPreferencesLoaded,
  onModulePrefsChanged,
  alwaysPinned = false,
}: UseSidebarPreferencesSyncOptions) {
  const keys = createVersionedStorageKeys(version);
  const activeTabKey = keys.activeTab;
  const collapsedKey = keys.isCollapsed;

  const isCollapsed = shallowRef(true);
  const sidebarPosition = shallowRef<'left' | 'right'>('left');
  const pinnedPreference = shallowRef(DEFAULT_PREFERENCES.sidebarPinned);
  const sidebarPinned = computed(() => alwaysPinned || pinnedPreference.value);
  const sidebarWidth = shallowRef(DEFAULT_PREFERENCES.sidebarWidth);
  const fontSizeScale = shallowRef(1.0);
  const previewFontSizeScale = shallowRef<number | null>(null);
  const densityScale = shallowRef(1.0);
  const activeTab = shallowRef('bookmark');
  const preferencesReady = shallowRef(false);
  const sidebarStateReady = shallowRef(false);

  const modulePrefs = shallowRef<Record<SidebarModulePreferenceKey, boolean>>({
    ...DEFAULT_SIDEBAR_MODULE_PREFERENCES,
  });

  let preferencesModule: PreferencesModule | undefined;
  let stopPreferences: (() => void) | undefined;
  let handleStorageChange: ((changes: Record<string, { newValue?: unknown }>) => void) | null =
    null;
  let disposed = false;
  let lastPersistedActiveTab: string | null = null;

  const getPreferencesModule = () => preferencesModule;

  const setPreviewFontSizeScale = (scale: number | null) => {
    previewFontSizeScale.value = scale === null ? null : clampFontSizeScale(scale);
  };

  const setActiveTab = (tab: string) => {
    activeTab.value = tab;
  };

  const isModuleEnabled = (id: SidebarModuleId) => isSidebarModuleEnabled(modulePrefs.value, id);
  const visiblePaneTabs = computed(() => resolveVisiblePaneTabs(modulePrefs.value));
  const isTabVisible = (id: string) => (visiblePaneTabs.value as readonly string[]).includes(id);

  // 監聽並記憶用戶選取的導航分頁 (區分版本)；初次 hydration 不回寫 storage
  watch(activeTab, (newVal) => {
    if (!sidebarStateReady.value) return;
    if (newVal === lastPersistedActiveTab) return;
    lastPersistedActiveTab = newVal;
    chrome.storage.local.set({ [activeTabKey]: newVal });
  });

  // 目前分頁被關閉時，改顯示第一個仍開啟的分頁
  watch(modulePrefs, (prefs) => {
    if (!sidebarStateReady.value) return;
    const next = resolveActivePaneTab(activeTab.value, prefs);
    if (next !== activeTab.value) activeTab.value = next;
    onModulePrefsChanged?.(prefs);
  });

  const toggleCollapse = (onBeforeToggle?: (nextCollapsed: boolean) => void) => {
    const nextCollapsed = !isCollapsed.value;
    onBeforeToggle?.(nextCollapsed);
    isCollapsed.value = nextCollapsed;
    // 未釘住的浮層只屬於這個分頁：不寫入 storage，免得同版本其他分頁跟著彈出
    if (sidebarPinned.value) chrome.storage.local.set({ [collapsedKey]: nextCollapsed });
    dispatchPoeEvent('poexd-sidebar-collapsed-changed', nextCollapsed);
  };

  const setSidebarPinned = (next: boolean) => {
    if (alwaysPinned || next === pinnedPreference.value) return;
    // 釘住時把目前的展開狀態記下來，重新整理後維持常駐
    if (next) chrome.storage.local.set({ [collapsedKey]: isCollapsed.value });
    void preferencesModule?.update({ sidebarPinned: next });
  };

  const hydrate = async () => {
    const [preferencesOutcome, data] = await Promise.all([
      getPreferences(version),
      chrome.storage.local.get([collapsedKey, 'isCollapsed', activeTabKey, 'activeTab']),
    ]);
    if (disposed) return;
    if (!preferencesOutcome.ok) {
      console.error('[PoeXD Sidebar] 無法載入設定:', preferencesOutcome.error);
      return;
    }
    preferencesModule = preferencesOutcome.value;
    stopPreferences = preferencesModule.subscribe((snapshot) => {
      preferencesReady.value = true;
      sidebarPosition.value = snapshot.sidebarPosition;
      pinnedPreference.value = snapshot.sidebarPinned !== false;
      sidebarWidth.value = snapshot.sidebarWidth;
      onCollapsedTabTopChange(snapshot.collapsedTabTop);
      fontSizeScale.value = snapshot.fontSizeScale;
      if (
        previewFontSizeScale.value !== null &&
        Math.abs(snapshot.fontSizeScale - previewFontSizeScale.value) <= 0.0001
      ) {
        previewFontSizeScale.value = null;
      }
      densityScale.value = snapshot.densityScale;
      const nextModulePrefs = Object.fromEntries(
        SIDEBAR_MODULE_PREFERENCE_KEYS.map((key) => [key, snapshot[key] !== false]),
      ) as Record<SidebarModulePreferenceKey, boolean>;
      if (
        SIDEBAR_MODULE_PREFERENCE_KEYS.some(
          (key) => nextModulePrefs[key] !== modulePrefs.value[key],
        )
      ) {
        modulePrefs.value = nextModulePrefs;
      }
    });
    onPreferencesLoaded?.(preferencesModule);

    const storedCollapsed = readStorageValue(data, collapsedKey, 'isCollapsed', true);
    // 未釘住時每次載入都從收合開始；版面層已依 storage 預設展開時要通知它收回
    isCollapsed.value = sidebarPinned.value ? storedCollapsed : true;
    if (isCollapsed.value !== storedCollapsed) {
      dispatchPoeEvent('poexd-sidebar-collapsed-changed', true);
    }

    // 讀取 activeTab，先試新 Key，若無則試舊 Key，再不然預設 'bookmark'
    const storedActiveTab = data[activeTabKey] || data.activeTab || 'bookmark';
    const resolvedTab = resolveActivePaneTab(
      SIDEBAR_NAV_TABS.some((tab) => tab.id === storedActiveTab) ? storedActiveTab : 'bookmark',
      modulePrefs.value,
    );
    lastPersistedActiveTab = resolvedTab;
    activeTab.value = resolvedTab;
    sidebarStateReady.value = true;

    // 監聽非 Preference 的收合狀態
    handleStorageChange = (changes) => {
      if (changes[collapsedKey] && sidebarPinned.value) {
        const nextCollapsed = Boolean(changes[collapsedKey].newValue);
        onExternalCollapseChange(nextCollapsed);
        isCollapsed.value = nextCollapsed;
        dispatchPoeEvent('poexd-sidebar-collapsed-changed', nextCollapsed);
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
  };

  if (getCurrentInstance()) {
    onMounted(() => void hydrate());
  } else {
    void hydrate();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      stopPreferences?.();
      stopPreferences = undefined;
      if (handleStorageChange) {
        chrome.storage.onChanged.removeListener(handleStorageChange);
        handleStorageChange = null;
      }
    });
  }

  return {
    isCollapsed: readonly(isCollapsed),
    sidebarPosition: readonly(sidebarPosition),
    sidebarPinned,
    setSidebarPinned,
    /** 由 useSidebarGeometry 在拖曳調整寬度時即時更新 */
    sidebarWidth,
    fontSizeScale: readonly(fontSizeScale),
    previewFontSizeScale: readonly(previewFontSizeScale),
    densityScale: readonly(densityScale),
    activeTab: readonly(activeTab),
    preferencesReady: readonly(preferencesReady),
    sidebarStateReady: readonly(sidebarStateReady),
    modulePrefs: readonly(modulePrefs),
    visiblePaneTabs,
    isModuleEnabled,
    isTabVisible,
    getPreferencesModule,
    setPreviewFontSizeScale,
    setActiveTab,
    toggleCollapse,
  };
}
