<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onUnmounted,
  provide,
  shallowRef,
  useTemplateRef,
  watch,
  watchEffect,
} from 'vue';
import { ConfigProvider } from 'reka-ui';
import { ChevronLeft, Pin, PinOff } from '@lucide/vue';
import BookmarkPane from './sidebar/BookmarkPane.vue';
import FilterPane from './sidebar/FilterPane.vue';
import HistoryPane from './sidebar/HistoryPane.vue';
import StatGroupTemplatePane from './sidebar/stat-group-templates/StatGroupTemplatePane.vue';
import ToolsPane from './sidebar/ToolsPane.vue';
import PobBuildPane from './sidebar/pob-build/PobBuildPane.vue';
import { defaultPobDataLoader, schedulePobIdlePrewarm } from './sidebar/pob-build/pob-data-loader';
import PinnedItemPane from './sidebar/pinned-items/PinnedItemPane.vue';
import ResultBoardPane from './sidebar/result-board/ResultBoardPane.vue';
import SettingsPane from './sidebar/SettingsPane.vue';
import LiveSearchPrimaryPane from './sidebar/LiveSearchPrimaryPane.vue';
import LiveSearchConsoleSettingsPane from './sidebar/LiveSearchConsoleSettingsPane.vue';
import TemporarySearchDialog from './sidebar/TemporarySearchDialog.vue';
import QuickOpenDialog from './quick-open/QuickOpenDialog.vue';
import UpdateNotice from './sidebar/UpdateNotice.vue';
import SidebarPinChoice from './sidebar/layout/SidebarPinChoice.vue';
import SidebarNavRail, { type LiveSearchPrimaryTab } from './sidebar/layout/SidebarNavRail.vue';
import { SIDEBAR_NAV_TABS } from './sidebar/sidebar-module-presentation';
import SidebarGlobalDialog from './sidebar/layout/SidebarGlobalDialog.vue';
import TierDropdownHost from './injected/TierDropdownHost.vue';
import PageGuideHost from './sidebar/page-guide/PageGuideHost.vue';
import { usePageGuide, type FilterPaneDemoHandle } from './sidebar/page-guide/usePageGuide';
import { FONT_SIZE_SCALE_PREVIEW_KEY } from './sidebar/settings/font-size-preview';
import StatGroupTemplateHost from './injected/StatGroupTemplateHost.vue';
import MercenaryPickerHost from './injected/mercenary/MercenaryPickerHost.vue';
import { useSidebarGeometry } from './sidebar/composables/useSidebarGeometry';
import { useSidebarCollapseAnimation } from './sidebar/composables/useSidebarCollapseAnimation';
import { useAffixModalHost } from './sidebar/composables/useAffixModalHost';
import { formatVersionTag, useSidebarOnboarding } from './sidebar/composables/useSidebarOnboarding';
import { useSidebarPreferencesSync } from './sidebar/composables/useSidebarPreferencesSync';
import { useSidebarOverlayDismiss } from './sidebar/composables/useSidebarOverlayDismiss';
import { useSidebarExternalCommands } from './sidebar/composables/useSidebarExternalCommands';
import { useLiveSearchArrivalFeedback } from './sidebar/composables/useLiveSearchArrivalFeedback';
import { watchEffectOnce } from './sidebar/composables/watch-effect-once';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollBar,
} from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import ToolboxIcon from '@/components/ui/ToolboxIcon.vue';
import { getPageLoadPreferences } from '@/utils/page-load-preferences';
import { getPoeVersion } from '@/utils/trade-context';
import {
  isSidebarFixedTab,
  isSidebarModuleEnabled,
  usesSidebarPaneScroll,
  type SettingsSectionId,
} from '@/utils/sidebar-modules';
import type { ReleaseHighlightAction, SettingsFocusRequest } from '@/utils/release-highlights';
import {
  openLiveSearchConsole,
  openMarketAnalyticsPage,
} from '@/entrypoints/content/logic/extension-pages';
import { t } from '@/utils/i18n';
import type { TradePageRole } from '@/utils/live-search-contract';
import type { LiveSearchConsoleHandles } from '@/entrypoints/content/logic/live-search-primary-session';

/** 從瀏覽器擴充資訊清單讀取目前版本號，避免在元件中寫死版本字串 */
function resolveExtensionVersion(): string {
  const manifestVersion =
    (typeof chrome !== 'undefined' ? chrome?.runtime?.getManifest?.()?.version : undefined) ??
    (
      globalThis as {
        browser?: { runtime?: { getManifest?: () => { version?: string } } };
      }
    ).browser?.runtime?.getManifest?.()?.version;
  return formatVersionTag(manifestVersion);
}

const {
  portalTarget = null,
  pageRole = 'normal',
  liveSearchConsole = null,
} = defineProps<{
  portalTarget?: HTMLElement | null;
  pageRole?: TradePageRole;
  liveSearchConsole?: LiveSearchConsoleHandles | null;
}>();

const appVersion = resolveExtensionVersion();
const version = getPoeVersion();

const sidebarWrapperEl = useTemplateRef<HTMLElement>('sidebarWrapperEl');
const filterPaneRef = useTemplateRef<FilterPaneDemoHandle>('filterPaneRef');
const affixHeaderSlotRef = useTemplateRef<HTMLElement>('affixHeaderSlotRef');

const primaryActiveTab = shallowRef<LiveSearchPrimaryTab>('connections');
// 主控台的釘選 pane 第一次打開才掛載
const primaryPinnedMounted = shallowRef(false);
const openPrimaryTab = (tab: LiveSearchPrimaryTab) => {
  if (tab === 'pinned-items') primaryPinnedMounted.value = true;
  primaryActiveTab.value = tab;
};
const isTemporarySearchDialogOpen = shallowRef(false);
const isSharedDialogOpen = shallowRef(false);
const settingsPaneReady = shallowRef(pageRole === 'live-search-primary');

const {
  isCollapsed,
  sidebarPosition,
  sidebarPinned,
  setSidebarPinned,
  sidebarWidth,
  fontSizeScale,
  previewFontSizeScale,
  densityScale,
  activeTab,
  preferencesReady,
  sidebarStateReady,
  isModuleEnabled,
  isTabVisible,
  getPreferencesModule,
  setPreviewFontSizeScale,
  setActiveTab,
  toggleCollapse: toggleSidebarCollapse,
} = useSidebarPreferencesSync({
  version,
  alwaysPinned: pageRole === 'live-search-primary',
  onCollapsedTabTopChange: (top) => syncCollapsedTabTop(top),
  onExternalCollapseChange: () => finishCollapseAnimation(),
  onPreferencesLoaded: () => attachPageGuideHost(),
  onModulePrefsChanged: (prefs) => {
    if (
      primaryActiveTab.value === 'pinned-items' &&
      !isSidebarModuleEnabled(prefs, 'pinned-items')
    ) {
      primaryActiveTab.value = 'connections';
    }
  },
});

provide(FONT_SIZE_SCALE_PREVIEW_KEY, setPreviewFontSizeScale);

const { collapseAnimation, showCollapsedTab, playCollapseAnimation, finishCollapseAnimation } =
  useSidebarCollapseAnimation({
    wrapperEl: sidebarWrapperEl,
    isCollapsed,
    sidebarPosition,
  });

const toggleCollapse = () => {
  toggleSidebarCollapse(playCollapseAnimation);
};

const {
  actualWidth,
  runtimeTokens,
  isResizable,
  handleResizeStart,
  collapsedTabTopStyle,
  isCollapsedTabDragging,
  syncCollapsedTabTop,
  handleCollapsedTabPointerDown,
  handleCollapsedTabPointerMove,
  handleCollapsedTabPointerUp,
  handleCollapsedTabPointerCancel,
  handleCollapsedTabClick,
  handleCollapsedTabKeydown,
} = useSidebarGeometry({
  isCollapsed,
  sidebarPosition,
  sidebarWidth,
  fontSizeScale,
  previewFontSizeScale,
  densityScale,
  getPreferencesModule,
  onExpandFromTab: toggleCollapse,
});

/**
 * 曾在展開的側邊欄顯示過的分頁。分頁內容（書籤樹、歷史清單、PoB build 解碼等）
 * 合計數千個元件，頁面載入時全部掛載會拖慢官方頁面；第一次顯示時才掛載，之後保留。
 */
const mountedTabs = shallowRef<ReadonlySet<string>>(new Set());
watchEffect(() => {
  if (!sidebarStateReady.value || isCollapsed.value) return;
  const tab = activeTab.value;
  if (mountedTabs.value.has(tab)) return;
  mountedTabs.value = new Set([...mountedTabs.value, tab]);
});
const isTabMounted = (tab: string) => mountedTabs.value.has(tab);

/**
 * 側邊欄第一次顯示的時機：狀態讀完；若一開始就顯示設定分頁，也等它讀完偏好，避免先畫預設值。
 * 一旦顯示就不再收回（之後才打開設定分頁時不必讓整個側邊欄閃一下）。
 */
const areSettingsReady = shallowRef(false);
const stopSettingsReadyWatch = watchEffectOnce(() => {
  if (areSettingsReady.value) return true;
  if (!sidebarStateReady.value) return false;
  if (isTabMounted('settings') && !settingsPaneReady.value) return false;
  areSettingsReady.value = true;
  return true;
});

const pageGuide = usePageGuide();
const affixDemoMode = computed(() => pageGuide.demoState.affixMode);

// 未釘住時是浮在頁面上的抽屜；頁面導覽進行中會一邊開著側邊欄一邊指頁面，不收起
const isFloating = computed(() => !sidebarPinned.value && !isCollapsed.value);
useSidebarOverlayDismiss({
  active: () => isFloating.value && pageGuide.state.mode === 'idle',
  host: () => {
    const root = sidebarWrapperEl.value?.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  },
  dismiss: () => {
    if (!isCollapsed.value) toggleCollapse();
  },
});

const {
  showExpandHint,
  isCollapsedTabExpanded,
  showUpdateNotice,
  updateNoticeVersion,
  updateNoticeHighlights,
  dismissUpdateNotice,
  showPinChoice,
  choosePinning,
} = useSidebarOnboarding({
  pageRole: () => pageRole,
  sidebarStateReady,
  preferencesReady,
  isCollapsed,
  appVersion,
  gameVersion: version,
  onStartTour: () => pageGuide.startTour(),
  guideActive: () => pageGuide.state.mode !== 'idle',
  onPinChoice: setSidebarPinned,
});

// 改版提示的新功能按鈕：切到系統設定分頁並捲到對應區塊或設定列
const settingsFocusRequest = shallowRef<SettingsFocusRequest | null>(null);
const openSettingsSection = (section: SettingsSectionId, rowId?: string) => {
  setActiveTab('settings');
  settingsFocusRequest.value = {
    section,
    rowId,
    seq: (settingsFocusRequest.value?.seq ?? 0) + 1,
  };
};

const { isArrivalActive } = useLiveSearchArrivalFeedback({
  pageRole: () => pageRole,
  initialArrivalSignal: Boolean(liveSearchConsole?.initialArrivalSignal),
});

const handleOpenLiveSearch = () => openLiveSearchConsole(version);

/** Quick Open 的「開啟設定」：切到設定分頁，側邊欄收合時一併展開 */
const openSettingsTab = () => {
  setActiveTab('settings');
  if (isCollapsed.value) toggleCollapse();
};

/** 改版提示上不在設定裡的新功能（ReleaseHighlight 的 `action`） */
const runReleaseHighlightAction = (action: ReleaseHighlightAction) => {
  switch (action) {
    case 'open-market-analytics':
      void openMarketAnalyticsPage();
      return;
    default: {
      const unhandled: never = action;
      console.warn('[PoeXD Sidebar] 未處理的改版提示動作:', unhandled);
    }
  }
};

const handleOpenCustomSearch = () => {
  isTemporarySearchDialogOpen.value = true;
};

// 導覽列分頁圖示與名稱由 sidebar-modules / sidebar-module-presentation 單一來源推導
const tabs = SIDEBAR_NAV_TABS;

const activeTabName = computed(() => {
  if (pageRole === 'live-search-primary') {
    if (primaryActiveTab.value === 'pinned-items') return t('sidebar.nav.pinnedItems');
    return primaryActiveTab.value === 'console-settings'
      ? t('sidebar.nav.liveSearchSettings')
      : t('sidebar.nav.liveSearchConnections');
  }
  return tabs.find((tab) => tab.id === activeTab.value)?.name ?? '';
});

const navModuleTabs = computed(() =>
  tabs.filter((tab) => !isSidebarFixedTab(tab.id) && isTabVisible(tab.id)),
);
const toolsTab = tabs.find((tab) => tab.id === 'tools');
const settingsTab = tabs.find((tab) => tab.id === 'settings');
const usesPaneScroll = computed(() => usesSidebarPaneScroll(activeTab.value));

/** 從「新增詞綴群組」旁的選單跳到側邊欄管理分頁。 */
const openStatGroupTemplateManager = () => {
  setActiveTab('stat-group-template');
  if (isCollapsed.value) toggleCollapse();
};

const {
  isModalOpen,
  targetGroupIndex,
  isAffixPaneMounted,
  openAffixModal,
  closeModal,
  setAffixDialogOpen,
  handleOverlayMousedown,
  handleOverlayMouseup,
  handleTypeDialogOpenChange,
} = useAffixModalHost({
  pageRole: () => pageRole,
  affixDemoMode,
  isSharedDialogOpen,
});

// 看板捷徑與展開／收合快捷鍵
useSidebarExternalCommands({
  isCollapsed,
  toggleCollapse,
  canToggle: () => pageGuide.state.mode === 'idle',
  selectResultBoardTab: () => {
    if (!isTabVisible('result-board')) return false;
    setActiveTab('result-board');
    return true;
  },
});

// 頁面導覽工作階段：只注入薄殼層 host adapter，所有導覽狀態、示範與偏好同步均由 PageGuideSession 擁有
const attachPageGuideHost = () => {
  pageGuide.attachHost({
    preferences: getPreferencesModule() ?? null,
    getPageLoadPreferences,
    reload: () => window.location.reload(),
    isCollapsed: () => isCollapsed.value,
    toggleCollapse,
    openAffixModal: () => openAffixModal(0),
    closeAffixModal: closeModal,
    getFilterPaneHandle: () => filterPaneRef.value,
    getSidebarRoot: () =>
      (sidebarWrapperEl.value?.getRootNode() as ParentNode | null) ??
      (portalTarget?.getRootNode() as ParentNode | null) ??
      document,
    getPoeVersion: () => version,
  });
};
attachPageGuideHost();

watch([activeTab, isCollapsed], ([tab, collapsed]) => {
  if (tab !== 'settings' || collapsed) {
    pageGuide.closeResultPreview();
  }
});

let cancelPobIdlePrewarm: (() => void) | undefined;

const triggerPobPrewarm = () => {
  if (pageRole !== 'normal' || !isModuleEnabled('pob-build') || isTabMounted('pob-build')) {
    return;
  }
  cancelPobIdlePrewarm?.();
  cancelPobIdlePrewarm = undefined;
  void defaultPobDataLoader.prewarm(version);
};

const handleNavTabIntent = (tabId: string) => {
  if (tabId === 'pob-build') triggerPobPrewarm();
};

const stopPobPrewarmWatch = watchEffectOnce(() => {
  if (pageRole !== 'normal' || !sidebarStateReady.value || !isModuleEnabled('pob-build')) {
    return false;
  }
  if (isTabMounted('pob-build')) return true;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  cancelPobIdlePrewarm = schedulePobIdlePrewarm(() => {
    cancelPobIdlePrewarm = undefined;
    triggerPobPrewarm();
  });
  return true;
});

// 先於子元件 PageGuideHost.onBeforeUnmount 的 guide.stop() 卸離，避免 unmount 時誤觸發 expandOnTourExit
onBeforeUnmount(() => {
  pageGuide.detachHost();
});

onUnmounted(() => {
  stopSettingsReadyWatch();
  stopPobPrewarmWatch();
  cancelPobIdlePrewarm?.();
  cancelPobIdlePrewarm = undefined;
});
</script>

<template>
  <ConfigProvider :teleport-to="portalTarget ?? undefined" :scroll-body="false">
    <TooltipProvider
      :delay-duration="220"
      :skip-delay-duration="0"
      :disable-hoverable-content="true"
    >
      <!-- 線上搜尋主控台 Viewport 全螢幕 Arrival 光框 (瞬時 800ms，pointer-events: none) -->
      <div
        v-if="pageRole === 'live-search-primary' && isArrivalActive"
        data-live-search-arrival="viewport-frame"
        class="pxd-console-arrival-frame pointer-events-none fixed inset-0 z-(--pxd-z-sidebar-overlay) overflow-hidden"
        aria-hidden="true"
      ></div>

      <!-- 頁面導覽置於 .pxd-sidebar-wrapper 之前（同在 #poexd-app-root），讓底層黑幕自然排在側欄與拉耳之下，維持單一 Portal 契約 -->
      <PageGuideHost v-if="pageRole === 'normal'" :portal-target="portalTarget" />

      <div
        ref="sidebarWrapperEl"
        class="pxd-sidebar-wrapper fixed box-border text-[length:var(--pxd-font-secondary)]"
        :class="{
          collapsed: isCollapsed,
          'pxd-sidebar-floating shadow-xl': isFloating,
          'settings-pending invisible': !areSettingsReady,
          'pointer-events-none': showCollapsedTab,
        }"
        :data-collapse-animation="collapseAnimation ?? undefined"
        :data-sidebar-position="sidebarPosition"
        :style="{
          right: sidebarPosition === 'right' ? '0' : 'auto',
          left: sidebarPosition === 'left' ? '0' : 'auto',
          height: showCollapsedTab ? 'var(--control-height-default)' : '100%',
          top: showCollapsedTab ? 'var(--pxd-collapsed-tab-top, 100px)' : '0',
          '--pxd-collapsed-tab-top': isCollapsed ? collapsedTabTopStyle : undefined,
          width: showCollapsedTab ? 'var(--pxd-sidebar-collapsed-width)' : actualWidth + 'px',
          ...runtimeTokens,
        }"
      >
        <!-- 收合狀態下的貼邊微縮拉耳（平時露 20px 圓角抽屜耳與方向箭頭，滑鼠移入／聚焦／拖曳時滑出完整圖示＋箭頭） -->
        <Button
          v-show="showCollapsedTab"
          type="button"
          variant="secondary"
          size="default"
          class="pxd-collapsed-tab relative w-[var(--pxd-sidebar-collapsed-width)] px-[var(--pxd-sidebar-collapsed-padding-x)] flex items-center justify-between touch-none select-none"
          :class="isCollapsedTabDragging ? 'cursor-grabbing' : 'cursor-grab'"
          :title="t('sidebar.header.expandDraggable')"
          :aria-label="t('sidebar.header.expand')"
          data-sidebar-action="expand"
          :data-edge="sidebarPosition"
          :data-dragging="isCollapsedTabDragging ? 'true' : undefined"
          :data-peek-expanded="isCollapsedTabExpanded ? 'true' : undefined"
          @pointerdown="handleCollapsedTabPointerDown"
          @pointermove="handleCollapsedTabPointerMove"
          @pointerup="handleCollapsedTabPointerUp"
          @pointercancel="handleCollapsedTabPointerCancel"
          @keydown="handleCollapsedTabKeydown"
          @click="handleCollapsedTabClick"
        >
          <span class="pxd-collapsed-tab-grip" aria-hidden="true">
            <ChevronLeft
              class="size-3.5 text-primary"
              :class="sidebarPosition === 'left' ? 'rotate-180' : ''"
            />
          </span>
          <ToolboxIcon
            data-sidebar-brand-placeholder
            :size="'var(--pxd-brand-icon-collapsed-size)'"
            class="pxd-collapsed-tab-icon text-primary"
          />
          <ChevronLeft
            class="pxd-collapsed-tab-icon"
            :class="sidebarPosition === 'left' ? 'rotate-180' : ''"
          />
          <!-- 初次安裝：尚未展開過側邊欄時的提示圓點（展開一次即消失） -->
          <span
            v-if="showExpandHint"
            data-onboarding-hint
            class="pointer-events-none absolute top-[3px] size-2 rounded-full bg-primary"
            :class="sidebarPosition === 'left' ? 'right-[3px]' : 'left-[3px]'"
            aria-hidden="true"
          ></span>
        </Button>

        <!-- 展開狀態下的側邊欄本體 -->
        <div
          v-show="!showCollapsedTab"
          class="sidebar-container flex size-full"
          :style="{ flexDirection: sidebarPosition === 'left' ? 'row-reverse' : 'row' }"
        >
          <!-- 窄長功能導覽列 (Sidebar Panel) -->
          <SidebarNavRail
            :page-role="pageRole"
            :active-tab="activeTab"
            :primary-active-tab="primaryActiveTab"
            :nav-module-tabs="navModuleTabs"
            :tools-tab="toolsTab"
            :settings-tab="settingsTab"
            :live-search-enabled="isModuleEnabled('live-search')"
            :market-analytics-enabled="isModuleEnabled('market-analytics')"
            :pinned-items-enabled="isModuleEnabled('pinned-items')"
            :sidebar-position="sidebarPosition"
            @collapse="toggleCollapse"
            @select-tab="setActiveTab"
            @tab-intent="handleNavTabIntent"
            @open-live-search="handleOpenLiveSearch"
            @open-market-analytics="openMarketAnalyticsPage"
            @select-primary-tab="openPrimaryTab"
            @open-custom-search="handleOpenCustomSearch"
          />

          <!-- 右側主要內容區 (Main Content) -->
          <div
            class="sidebar-content flex-1 h-full bg-background flex flex-col box-border min-w-0 @container"
            :style="{
              borderLeft: sidebarPosition === 'right' ? '1px solid var(--border)' : 'none',
              borderRight: sidebarPosition === 'left' ? '1px solid var(--border)' : 'none',
              containerType: 'inline-size',
            }"
          >
            <!-- 頂部標題區 -->
            <div
              class="content-header h-[var(--pxd-sidebar-header-height)] px-[var(--pxd-pane-padding)] border-b border-border flex items-center justify-between gap-[var(--pxd-space-sm)] bg-background min-w-0"
            >
              <div
                class="header-left flex items-center gap-[var(--pxd-space-sm)] min-w-0 shrink overflow-hidden"
              >
                <ToolboxIcon
                  :size="'var(--pxd-brand-icon-expanded-size)'"
                  class="text-primary shrink-0"
                />
                <div
                  class="flex items-baseline gap-[var(--pxd-space-sm)] min-w-0 shrink"
                  title="POE2 全能助手扩展（基于 PoeXD 防崩版）"
                >
                  <span
                    class="app-title pxd-header-title text-[length:var(--pxd-font-heading)] font-bold text-primary tracking-[1px] shrink-0"
                    >PoeXD</span
                  >
                  <span
                    v-if="appVersion"
                    class="app-version pxd-header-version text-[length:var(--pxd-font-caption)] text-muted-foreground shrink-0"
                    >{{ appVersion }}</span
                  >
                  <span
                    class="text-[10px] text-muted-foreground/80 shrink-0 hidden sm:inline"
                    >· POE2 助手</span
                  >
                </div>
              </div>
              <div class="flex min-w-0 shrink items-center gap-[var(--pxd-space-xs)]">
                <span
                  class="active-tab-title text-[length:var(--pxd-font-section-title)] font-medium text-foreground whitespace-nowrap shrink-0 min-w-0 truncate"
                  :title="activeTabName"
                >
                  {{ activeTabName }}
                </span>
                <Button
                  v-if="pageRole === 'normal'"
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="shrink-0"
                  :title="t(sidebarPinned ? 'sidebar.header.unpin' : 'sidebar.header.pin')"
                  :aria-label="t(sidebarPinned ? 'sidebar.header.unpin' : 'sidebar.header.pin')"
                  data-sidebar-action="pin"
                  @click="setSidebarPinned(!sidebarPinned)"
                >
                  <Pin v-if="sidebarPinned" />
                  <PinOff v-else />
                </Button>
              </div>
            </div>

            <div
              class="content-body flex-1 box-border min-w-0 min-h-0 flex flex-col overflow-hidden relative"
              :class="
                pageRole === 'live-search-primary' || usesPaneScroll
                  ? 'has-pane-scroll min-h-0 p-0'
                  : ''
              "
            >
              <!-- Normal 模式：按分頁渲染對應的子元件 -->
              <template v-if="pageRole === 'normal'">
                <!-- 改版更新提示：顯示於側邊欄頂端（全分頁可見），關閉後永久不再出現 -->
                <div
                  v-if="showUpdateNotice"
                  class="shrink-0 px-[var(--pxd-pane-padding)] pt-[var(--pxd-pane-padding)]"
                >
                  <UpdateNotice
                    :version="updateNoticeVersion"
                    :highlights="updateNoticeHighlights"
                    @dismiss="dismissUpdateNotice"
                    @open-section="openSettingsSection"
                    @run-action="runReleaseHighlightAction"
                  />
                </div>
                <div
                  v-if="showPinChoice"
                  class="shrink-0 px-[var(--pxd-pane-padding)] pt-[var(--pxd-pane-padding)]"
                >
                  <SidebarPinChoice @choose="choosePinning" />
                </div>
                <!-- 分頁第一次在展開的側邊欄顯示時才掛載，之後以 v-show 保留狀態 -->
                <BookmarkPane
                  v-if="isTabMounted('bookmark') && isTabVisible('bookmark')"
                  v-show="activeTab === 'bookmark'"
                  :active="!isCollapsed && activeTab === 'bookmark'"
                />
                <HistoryPane
                  v-if="isTabMounted('history') && isTabVisible('history')"
                  v-show="activeTab === 'history'"
                  :active="!isCollapsed && activeTab === 'history'"
                />
                <StatGroupTemplatePane
                  v-if="isTabMounted('stat-group-template') && isTabVisible('stat-group-template')"
                  v-show="activeTab === 'stat-group-template'"
                  :sidebar-position="sidebarPosition"
                />
                <PobBuildPane
                  v-if="isTabMounted('pob-build') && isTabVisible('pob-build')"
                  v-show="activeTab === 'pob-build'"
                  :sidebar-position="sidebarPosition"
                  :active="!isCollapsed && activeTab === 'pob-build'"
                />
                <PinnedItemPane
                  v-if="isTabMounted('pinned-items') && isTabVisible('pinned-items')"
                  v-show="activeTab === 'pinned-items'"
                  :sidebar-position="sidebarPosition"
                />
                <ResultBoardPane
                  v-if="isTabMounted('result-board') && isTabVisible('result-board')"
                  v-show="activeTab === 'result-board'"
                />
                <!-- 設定分頁自帶 SidebarPane，確保工具列固定且捲軸只涵蓋下方設定區塊 -->
                <SettingsPane
                  v-if="isTabMounted('settings')"
                  v-show="activeTab === 'settings'"
                  :focus-request="settingsFocusRequest"
                  @ready="settingsPaneReady = true"
                />

                <!-- Outer-scroll pane: Tools 由外層 ScrollArea 擁有 scrolling -->
                <ScrollAreaRoot
                  v-show="activeTab === 'tools'"
                  data-sidebar-outer-scroll
                  class="relative flex-1 min-h-0 overflow-hidden"
                >
                  <ScrollAreaViewport
                    class="h-full w-full min-h-0 p-[var(--pxd-pane-padding)] pb-[var(--pxd-pane-scroll-end-space)]"
                  >
                    <ToolsPane v-if="isTabMounted('tools')" v-show="activeTab === 'tools'" />
                  </ScrollAreaViewport>
                  <ScrollBar />
                  <ScrollAreaCorner />
                </ScrollAreaRoot>
              </template>

              <!-- Primary 模式：渲染 LiveSearch 專用 Panes (絕不 mount 普通 Bookmark/History/Settings) -->
              <template v-else-if="pageRole === 'live-search-primary'">
                <LiveSearchPrimaryPane
                  v-show="primaryActiveTab === 'connections'"
                  :controller="liveSearchConsole?.primaryController ?? null"
                  :source-controller="liveSearchConsole?.sourceController ?? null"
                  :sound-notifier="liveSearchConsole?.soundNotifier ?? null"
                  @open-add-connection="handleOpenCustomSearch"
                />
                <PinnedItemPane
                  v-if="primaryPinnedMounted && isModuleEnabled('pinned-items')"
                  v-show="primaryActiveTab === 'pinned-items'"
                  :sidebar-position="sidebarPosition"
                />
                <LiveSearchConsoleSettingsPane
                  v-show="primaryActiveTab === 'console-settings'"
                  :source-controller="liveSearchConsole?.sourceController ?? null"
                  :sound-notifier="liveSearchConsole?.soundNotifier ?? null"
                  :desktop-notifier="liveSearchConsole?.desktopNotifier ?? null"
                />
              </template>
            </div>
          </div>
        </div>

        <!-- 側邊欄邊界拖曳調整寬度的把手 -->
        <div
          v-if="isResizable"
          class="sidebar-resize-handle absolute inset-y-0 w-[6px] cursor-col-resize z-(--pxd-z-sidebar-handle) transition-colors duration-150 hover:bg-primary active:bg-primary"
          :class="sidebarPosition === 'left' ? 'left -right-[3px]' : 'right -left-[3px]'"
          @mousedown.prevent="handleResizeStart"
          :title="t('sidebar.header.resizeWidth')"
        ></div>

        <!-- 全域詞綴選擇器 Modal -->
        <Dialog
          :open="isModalOpen"
          :modal="!affixDemoMode"
          :unmount-on-hide="false"
          @update:open="
            (open) => {
              if (!affixDemoMode) setAffixDialogOpen(open);
            }
          "
        >
          <DialogContent
            placement="inset"
            data-sidebar-dialog="affix"
            :data-guide-demo="affixDemoMode ? 'true' : undefined"
            :inert="affixDemoMode || undefined"
            :overlay-class="affixDemoMode ? 'pointer-events-none' : undefined"
            :class="[
              'inset-x-[5vw] inset-y-[5vh] flex h-auto max-h-none w-auto max-w-none flex-col gap-0 p-0',
              affixDemoMode ? 'pointer-events-none select-none' : '',
            ]"
            :overlay-mousedown="handleOverlayMousedown"
            :overlay-mouseup="handleOverlayMouseup"
            close-class="right-[var(--pxd-pane-padding)] top-[11px]"
            @pointer-down-outside="(e) => e.preventDefault()"
            @interact-outside="(e) => e.preventDefault()"
            @escape-key-down="(e) => e.preventDefault()"
            @close-auto-focus="(e) => e.preventDefault()"
          >
            <DialogHeader
              class="h-[var(--pxd-sidebar-affix-dialog-header-height)] shrink-0 flex-row items-center justify-start gap-0 border-b border-border bg-background px-[var(--pxd-pane-padding)] py-0 text-left"
            >
              <DialogTitle
                class="text-[length:var(--pxd-font-body)] font-bold tracking-[0.5px] shrink-0"
              >
                {{ t('affixSelector.dialog.title') }}
              </DialogTitle>
              <div
                ref="affixHeaderSlotRef"
                class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1 ml-[var(--pxd-space-sm)] pr-[calc(var(--control-height-sm,28px)+var(--pxd-space-xl))]"
              />
              <DialogDescription class="sr-only">
                {{ t('affixSelector.dialog.description') }}
              </DialogDescription>
            </DialogHeader>

            <div class="flex-1 overflow-visible p-[var(--pxd-pane-padding)] relative">
              <!-- 詞綴選擇器很重（數百個詞綴列與詞綴字典）：第一次用到才掛載，之後關閉也保留狀態 -->
              <FilterPane
                v-if="isAffixPaneMounted"
                ref="filterPaneRef"
                :target-group-index="targetGroupIndex"
                :is-open="isModalOpen"
                :header-portal-target="affixHeaderSlotRef"
                @type-dialog-open-changed="handleTypeDialogOpenChange"
              />
            </div>
          </DialogContent>
        </Dialog>

        <!-- 全域共用對話框 Modal (Confirm / Alert / Prompt / Custom) -->
        <SidebarGlobalDialog @open-change="isSharedDialogOpen = $event" />

        <!-- 暫時搜尋 Dialog (僅在 live-search-primary 模式啟用) -->
        <TemporarySearchDialog
          v-if="pageRole === 'live-search-primary'"
          :open="isTemporarySearchDialogOpen"
          :source-controller="liveSearchConsole?.sourceController ?? null"
          @update:open="isTemporarySearchDialogOpen = $event"
        />

        <QuickOpenDialog
          v-if="pageRole === 'normal'"
          :sidebar-pinned="sidebarPinned"
          :is-module-enabled="isModuleEnabled"
          @open-settings="openSettingsTab"
          @toggle-pinning="setSidebarPinned(!sidebarPinned)"
        />

        <!-- Injected UI: Tier Dropdown Host (掛載於既有 portalRoot) -->
        <TierDropdownHost />

        <!-- Injected UI: 「新增詞綴群組」旁的常用詞綴群組選單，僅一般頁面 -->
        <StatGroupTemplateHost
          v-if="pageRole === 'normal' && isModuleEnabled('stat-group-template')"
          @manage="openStatGroupTemplateManager"
        />

        <!-- Injected UI: 傭兵技能群組選擇器（PoE 1 一般頁面） -->
        <MercenaryPickerHost v-if="pageRole === 'normal' && version === 'poe1'" />
      </div>
    </TooltipProvider>
  </ConfigProvider>
</template>
