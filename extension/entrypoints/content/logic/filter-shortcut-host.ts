/**
 * Filter Shortcut（快捷篩選）官方頁面 Shadow DOM 宿主掛載器：
 * - 以 WXT `createShadowRootUi`（透過 `mountShadowOverlay`）掛載，確保 Vue scoped CSS 與
 *   Tailwind token 在 `cssInjectionMode: 'ui'` 下正確注入並與官網樣式隔離。
 * - 於 Shadow DOM 內建立獨立 `poexd-portal-root` 並交由 `FilterShortcutHostApp` 內的
 *   Reka `ConfigProvider` 傳送所有 Popover／Select，完整繼承 PoeXD Theme × Scale × Density。
 * - 僅於一般 Trade 搜尋頁（`isTradeSearchFormUrl`）、非 LiveSearch Primary Page、且
 *   `enableFilterShortcuts` 總開關開啟時顯示於市集根元素 `.search-panel > .controls` 正上方。
 * - 單欄模式下官方「隱藏篩選」（`.search-advanced-hidden`）時一併隱藏。
 */
import { createApp, defineComponent, h, shallowRef, type App, type VNode } from 'vue';
import { ConfigProvider } from 'reka-ui';
import FilterShortcutConfigurator from '@/components/filter-shortcuts/FilterShortcutConfigurator.vue';
import FilterShortcutHostApp from '@/components/filter-shortcuts/FilterShortcutHostApp.vue';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { getFilterShortcutCatalog } from '@/utils/filter-shortcut-catalog';
import {
  getDefaultFilterShortcuts,
  normalizeFilterShortcutList,
  resolveFilterShortcutStickyEdge,
  type FilterShortcutDefinition,
  type FilterShortcutNumericValue,
  type FilterShortcutsPosition,
} from '@/utils/filter-shortcuts';
import type { Preferences, PreferencesModule } from '@/utils/preferences';
import type { PoeVersion } from '@/utils/trade-context';
import { isTradeSearchFormUrl } from '@/utils/trade-search-identity';
import { TWO_COLUMN_ATTR } from '@/utils/two-column-dom-contract';
import type { ActiveFiltersBarController } from './active-filters-bar';
import { createPoeEventCriteriaOverlayChannel } from './criteria-overlay-manager';
import { createFilterShortcutController } from './filter-shortcut-controller';
import { CONSOLE_RESULT_ONLY_ATTR } from './live-search-console-host-guard';
import {
  applyOverlayAppearance,
  FLOATING_HOST_CSS,
  initializeOverlayContainer,
  mountShadowOverlay,
  type MountedOverlay,
} from './result-board-overlay-mount';
import { queryTradeRoot, TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';

export const FILTER_SHORTCUT_HOST_TAG = 'poexd-filter-shortcut-bar';
export const FILTER_SHORTCUT_DIALOG_HOST_TAG = 'poexd-filter-shortcut-dialog';
export const FILTER_SHORTCUT_HOST_STYLE_ID = 'poexd-filter-shortcut-host-style';
/** 固定顯示時標在橫條宿主上，值為貼住的邊緣（top／bottom） */
export const FILTER_SHORTCUT_STICKY_ATTR = 'data-poexd-sticky';

const SEARCH_CONTROLS_SELECTOR = `${TRADE_ROOT_SELECTOR} .search-panel > .controls`;
const SEARCH_NAME_BAR_SELECTOR = `${TRADE_ROOT_SELECTOR} .search-panel > .search-bar:not(.search-advanced)`;
const SEARCH_PANEL_SELECTOR = `${TRADE_ROOT_SELECTOR} .search-panel`;
/** 官方「隱藏篩選」後的進階篩選區（官網只加上此 class 並把高度設為 0） */
const SEARCH_ADVANCED_SELECTOR = `${TRADE_ROOT_SELECTOR} .search-panel > .search-advanced`;
const SEARCH_ADVANCED_HIDDEN_CLASS = 'search-advanced-hidden';
/** 官方表單連續輸入時合併重讀表單的等待時間 */
const FORM_INPUT_DEBOUNCE_MS = 80;
const FORM_INPUT_EVENTS = ['change', 'input', 'click'] as const;

const SHADOW_HOST_CSS = `
  :host {
    display: block !important;
    flex: 0 0 auto !important;
    position: relative !important;
    width: 100% !important;
    box-sizing: border-box !important;
    /* 不建立堆疊層級：官方下拉選單（z-index: 5）往下展開時要能蓋過本列；本列的選單另外傳送到頂層浮動層 */
    z-index: auto !important;
  }
  :host([hidden]) {
    display: none !important;
  }
  /* 固定顯示：貼住畫面邊緣；z-index 3 蓋過捲到下方的官方輸入框與按鈕（2），仍低於官方下拉選單（5） */
  :host([${FILTER_SHORTCUT_STICKY_ATTR}]) {
    position: sticky !important;
    z-index: 3 !important;
  }
  :host([${FILTER_SHORTCUT_STICKY_ATTR}="top"]) {
    top: 0 !important;
  }
  :host([${FILTER_SHORTCUT_STICKY_ATTR}="bottom"]) {
    bottom: 0 !important;
  }
`;

export interface FilterShortcutHost {
  sync(): void;
  syncPreferences(snapshot: Readonly<Preferences>): void;
  refreshLocale(): void;
  dispose(): void;
}

export interface MountFilterShortcutHostInput {
  ctx?: unknown;
  version: PoeVersion;
  preferences: PreferencesModule;
  activeFiltersBar?: ActiveFiltersBarController;
  doc?: Document;
  getHref?: () => string;
}

function ensureHostPageStyle(doc: Document): void {
  if (doc.getElementById(FILTER_SHORTCUT_HOST_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = FILTER_SHORTCUT_HOST_STYLE_ID;
  style.textContent = `
    html[${CONSOLE_RESULT_ONLY_ATTR}="true"] ${FILTER_SHORTCUT_HOST_TAG} {
      display: none !important;
    }
  `;
  (doc.head || doc.documentElement)?.appendChild(style);
}

/**
 * 訂閱會改變官方搜尋表單的來源：搜尋查詢、頁面資料更新與使用者在搜尋面板內的輸入
 * （排除快捷篩選列自身，連續輸入以 `FORM_INPUT_DEBOUNCE_MS` 合併）。
 */
function subscribeSearchFormChanges(
  doc: Document,
  listener: () => void,
  onLiveTradeData: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopQuery = listenPoeEvent('poexd-search-query-observed', () => listener());
  const stopLiveData = listenPoeEvent('poexd-live-trade-data', () => {
    onLiveTradeData();
    listener();
  });
  const handleInput = (event: Event) => {
    const target = event.target as Element | null;
    if (!target?.closest(SEARCH_PANEL_SELECTOR)) return;
    if (target.closest(FILTER_SHORTCUT_HOST_TAG)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      listener();
    }, FORM_INPUT_DEBOUNCE_MS);
  };
  FORM_INPUT_EVENTS.forEach((type) => doc.addEventListener(type, handleInput, true));
  return () => {
    stopQuery();
    stopLiveData();
    FORM_INPUT_EVENTS.forEach((type) => doc.removeEventListener(type, handleInput, true));
    if (timer) clearTimeout(timer);
    timer = null;
  };
}

/** 依停靠位置把快捷篩選列放在搜尋名稱列之下（找不到時退回）或搜尋控制列之上。 */
function placeBarHost(doc: Document, host: HTMLElement, position: FilterShortcutsPosition): void {
  if (position === 'top') {
    const searchBarEl = doc.querySelector(SEARCH_NAME_BAR_SELECTOR);
    if (searchBarEl?.parentNode) {
      if (searchBarEl.nextElementSibling !== host) searchBarEl.after(host);
      return;
    }
  }
  const controlsEl = doc.querySelector(SEARCH_CONTROLS_SELECTOR);
  if (controlsEl?.parentNode && host.nextElementSibling !== controlsEl) {
    controlsEl.before(host);
  }
}

/** 在 Shadow DOM 容器內建立 Vue 掛載點與 Reka 傳送用 portal root，並掛載根元件。 */
function mountShadowVueApp(
  doc: Document,
  container: HTMLElement,
  portalClassName: string,
  render: (portalRoot: HTMLElement) => VNode,
): { app: App; portalRoot: HTMLElement } {
  const mountEl = doc.createElement('div');
  const portalRoot = doc.createElement('div');
  portalRoot.className = portalClassName;
  container.appendChild(mountEl);
  container.appendChild(portalRoot);
  const app = createApp(defineComponent({ setup: () => () => render(portalRoot) }));
  app.mount(mountEl);
  return { app, portalRoot };
}

export function mountFilterShortcutHost(input: MountFilterShortcutHostInput): FilterShortcutHost {
  const { ctx, version, preferences, activeFiltersBar } = input;
  const doc = input.doc ?? document;
  const getHref = input.getHref ?? (() => window.location.href);

  let disposed = false;
  let mounted: MountedOverlay | null = null;
  let dialogMounted: MountedOverlay | null = null;
  const floatingPortalRoot = shallowRef<HTMLElement | null>(null);
  let mountPending = false;
  let dialogMountPending = false;
  let observer: MutationObserver | null = null;
  let advancedClassObserver: MutationObserver | null = null;
  let observedAdvancedEl: Element | null = null;
  let layoutObserver: MutationObserver | null = null;
  let stopHistoryListeners: (() => void) | null = null;

  const openPopoverKey = shallowRef<string | null>(null);
  const settingsOpen = shallowRef(false);
  const initialPrefs = preferences.read();
  const enabled = shallowRef(initialPrefs.enableFilterShortcuts);
  const barPositionRef = shallowRef<FilterShortcutsPosition>(initialPrefs.filterShortcutsPosition);
  const barStickyRef = shallowRef(initialPrefs.filterShortcutsSticky);
  const shortcutsRef = shallowRef<readonly FilterShortcutDefinition[]>(
    normalizeFilterShortcutList(initialPrefs.filterShortcuts),
  );
  const initialActiveFilters = activeFiltersBar?.getState() ?? {
    activeOnly: false,
    activeCount: 0,
  };
  const activeFiltersOnlyRef = shallowRef(initialActiveFilters.activeOnly);
  const activeFiltersCountRef = shallowRef(initialActiveFilters.activeCount);
  const showActiveFiltersInBarRef = shallowRef(false);
  const unsubscribeActiveFilters = activeFiltersBar?.subscribe((state) => {
    activeFiltersOnlyRef.value = state.activeOnly;
    activeFiltersCountRef.value = state.activeCount;
  });
  let latestAppearance: Readonly<Preferences> = initialPrefs;

  const isTwoColumnActive = () => doc.documentElement?.getAttribute(TWO_COLUMN_ATTR) === 'active';

  /** 單欄時跟隨官方「隱藏篩選」一併隱藏；雙欄會強制展開篩選區，故不受影響 */
  const isOfficialFiltersHidden = () =>
    !isTwoColumnActive() &&
    Boolean(
      doc.querySelector(SEARCH_ADVANCED_SELECTOR)?.classList.contains(SEARCH_ADVANCED_HIDDEN_CLASS),
    );

  const isBarVisible = () =>
    enabled.value && isTradeSearchFormUrl(getHref()) && !isOfficialFiltersHidden();

  /**
   * 單一顯示原則：只有當「橫條在上方」或「雙欄實際生效」時（點擊只看已填不會造成按鈕向上飛出游標），
   * 才將「只看已填」整合進橫條最左側並隱藏藍區原按鈕；單欄且橫條在下方時退回藍區頂部。
   */
  const syncActiveFiltersPlacement = (barVisible: boolean) => {
    const integrate = Boolean(
      activeFiltersBar && barVisible && (barPositionRef.value === 'top' || isTwoColumnActive()),
    );
    showActiveFiltersInBarRef.value = integrate;
    activeFiltersBar?.setInlineToggleHidden(integrate);
  };

  const channel = createPoeEventCriteriaOverlayChannel();
  const controller = createFilterShortcutController({
    version,
    channel,
    preferences,
    subscribeFormChanges: (listener) =>
      subscribeSearchFormChanges(doc, listener, () => controller.refreshView()),
  });

  const updateShortcuts = (next: FilterShortcutDefinition[]) => {
    shortcutsRef.value = next;
    void preferences.update({ filterShortcuts: next });
  };

  const renderConfigurator = (portalRoot: HTMLElement) =>
    h(ConfigProvider, { teleportTo: portalRoot, scrollBody: false }, () =>
      h(FilterShortcutConfigurator, {
        open: settingsOpen.value,
        gameVersion: version,
        shortcuts: shortcutsRef.value,
        barPosition: barPositionRef.value,
        barSticky: barStickyRef.value,
        onUpdate: updateShortcuts,
        onUpdatePosition: (nextPosition: FilterShortcutsPosition) => {
          barPositionRef.value = nextPosition;
          void preferences.update({ filterShortcutsPosition: nextPosition });
          anchorHost();
        },
        onUpdateSticky: (nextSticky: boolean) => {
          barStickyRef.value = nextSticky;
          void preferences.update({ filterShortcutsSticky: nextSticky });
          anchorHost();
        },
        onRestoreDefaults: () => updateShortcuts(getDefaultFilterShortcuts(version)),
        onClose: () => {
          settingsOpen.value = false;
        },
      }),
    );

  const ensureDialogMounted = async () => {
    if (disposed || dialogMounted || dialogMountPending) return;
    dialogMountPending = true;
    try {
      const overlay = await mountShadowOverlay(
        ctx,
        doc,
        FILTER_SHORTCUT_DIALOG_HOST_TAG,
        (container, shadow, host) => {
          initializeOverlayContainer(container, shadow, FLOATING_HOST_CSS);
          applyOverlayAppearance(host, latestAppearance, latestAppearance.fontSizeScale ?? 1);
          const { app, portalRoot } = mountShadowVueApp(
            doc,
            container,
            'poexd-portal-root pointer-events-auto',
            renderConfigurator,
          );
          floatingPortalRoot.value = portalRoot;
          return { app, host };
        },
      );
      if (disposed) {
        overlay?.remove();
        return;
      }
      dialogMounted = overlay;
    } finally {
      dialogMountPending = false;
    }
  };

  const anchorHost = () => {
    const visible = isBarVisible();
    syncActiveFiltersPlacement(Boolean(mounted && visible));
    if (!mounted) return;
    mounted.host.hidden = !visible;
    if (!visible) {
      openPopoverKey.value = null;
      settingsOpen.value = false;
      return;
    }
    placeBarHost(doc, mounted.host, barPositionRef.value);
    const stickyEdge = resolveFilterShortcutStickyEdge(barPositionRef.value, barStickyRef.value);
    if (stickyEdge) mounted.host.setAttribute(FILTER_SHORTCUT_STICKY_ATTR, stickyEdge);
    else mounted.host.removeAttribute(FILTER_SHORTCUT_STICKY_ATTR);
  };

  const barHandlers = {
    onToggleActiveFilters: () => {
      activeFiltersBar?.toggle();
    },
    onToggle: async (key: string) => {
      settingsOpen.value = false;
      const result = await controller.toggle(key);
      // 完成一鍵切換時收合懸停選單，減少遮擋；僅於無預設值需手動挑選時維持開啟
      openPopoverKey.value = result.openPopover ? key : null;
    },
    onOpenPopover: (key: string) => {
      if (!settingsOpen.value) openPopoverKey.value = key;
    },
    onClosePopover: () => {
      openPopoverKey.value = null;
    },
    onSetNumeric: (key: string, value: FilterShortcutNumericValue | null) =>
      controller.setNumericValue(key, value),
    onPickOption: (key: string, value: string) => controller.pickOption(key, value),
    onClearOne: (key: string) => controller.clearOne(key),
    onClearAll: async () => {
      openPopoverKey.value = null;
      await controller.clearAll();
    },
    onOpenSettings: () => {
      openPopoverKey.value = null;
      settingsOpen.value = !settingsOpen.value;
      if (!settingsOpen.value) return;
      if (getFilterShortcutCatalog(version).source === 'fallback') {
        dispatchPoeEvent('poexd-request-live-trade-data');
      }
      void ensureDialogMounted();
    },
  };

  const renderBar = (portalRoot: HTMLElement) =>
    h(FilterShortcutHostApp, {
      // Popover 傳送到頂層浮動 Shadow Host（z-index: 2147483646），避免被市集表頭／排序／同步橫幅遮擋
      portal: floatingPortalRoot.value ?? portalRoot,
      entries: controller.entries.value,
      hasAnyOn: controller.hasAnyOn.value,
      openPopoverKey: openPopoverKey.value,
      settingsOpen: settingsOpen.value,
      barPosition: barPositionRef.value,
      showActiveFiltersToggle: showActiveFiltersInBarRef.value,
      activeFiltersOnly: activeFiltersOnlyRef.value,
      activeFiltersCount: activeFiltersCountRef.value,
      ...barHandlers,
    });

  const ensureMounted = async () => {
    if (disposed || mounted || mountPending) return;
    if (!enabled.value || !isTradeSearchFormUrl(getHref())) return;
    if (!doc.querySelector(SEARCH_CONTROLS_SELECTOR)) return;

    mountPending = true;
    try {
      ensureHostPageStyle(doc);
      const overlay = await mountShadowOverlay(
        ctx,
        doc,
        FILTER_SHORTCUT_HOST_TAG,
        (container, shadow, host) => {
          initializeOverlayContainer(container, shadow, SHADOW_HOST_CSS);
          applyOverlayAppearance(host, latestAppearance, latestAppearance.fontSizeScale ?? 1);
          const { app } = mountShadowVueApp(doc, container, 'poexd-portal-root', renderBar);
          return { app, host };
        },
      );
      if (disposed) {
        overlay?.remove();
        return;
      }
      mounted = overlay;
      anchorHost();
      // 同步掛載頂層浮動宿主，讓懸停 Popover 與設定彈窗共用最高層級（2147483646）
      void ensureDialogMounted();
    } finally {
      mountPending = false;
    }
  };

  const observeAdvancedClass = () => {
    if (!advancedClassObserver) return;
    const nextAdvancedEl = doc.querySelector(SEARCH_ADVANCED_SELECTOR);
    if (nextAdvancedEl === observedAdvancedEl) return;
    advancedClassObserver.disconnect();
    observedAdvancedEl = nextAdvancedEl;
    if (observedAdvancedEl) {
      advancedClassObserver.observe(observedAdvancedEl, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }
  };

  const sync = () => {
    if (disposed) return;
    observeAdvancedClass();
    if (!mounted) {
      syncActiveFiltersPlacement(false);
      void ensureMounted();
      return;
    }
    anchorHost();
  };

  const syncPreferences = (snapshot: Readonly<Preferences>) => {
    latestAppearance = snapshot;
    enabled.value = snapshot.enableFilterShortcuts;
    barPositionRef.value = snapshot.filterShortcutsPosition;
    barStickyRef.value = snapshot.filterShortcutsSticky;
    shortcutsRef.value = normalizeFilterShortcutList(snapshot.filterShortcuts);
    if (mounted) {
      applyOverlayAppearance(mounted.host, snapshot, snapshot.fontSizeScale ?? 1);
    }
    if (dialogMounted) {
      applyOverlayAppearance(dialogMounted.host, snapshot, snapshot.fontSizeScale ?? 1);
    }
    controller.refreshView();
    sync();
  };

  void controller.start().then(() => {
    if (!disposed) sync();
  });

  const observeHostDom = () => {
    if (typeof MutationObserver === 'undefined') return;
    observer = new MutationObserver(() => sync());
    const root = queryTradeRoot(doc) ?? doc.body ?? doc.documentElement;
    if (root) observer.observe(root, { childList: true, subtree: true });
    // 只針對 `.search-advanced` 本身監聽 class，避免市集根元素內搜尋結果列的 class 變動觸發回呼
    advancedClassObserver = new MutationObserver(() => sync());
    observeAdvancedClass();
    if (!doc.documentElement) return;
    // 雙欄開關切換會改變「隱藏篩選」是否生效與「只看已填」的擺放位置
    layoutObserver = new MutationObserver(() => sync());
    layoutObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: [TWO_COLUMN_ATTR],
    });
  };
  observeHostDom();

  // 切換「搜尋道具／以物易物」時官方先重繪搜尋面板、之後才改網址，DOM 變動當下讀到的仍是舊網址，
  // 因此網址變更後要再判斷一次是否顯示
  const handleHistoryChange = () => sync();
  const win = doc.defaultView;
  win?.addEventListener('popstate', handleHistoryChange);
  const stopHistoryEvent = listenPoeEvent('poexd-history-changed', handleHistoryChange);
  stopHistoryListeners = () => {
    win?.removeEventListener('popstate', handleHistoryChange);
    stopHistoryEvent();
  };

  return {
    sync,
    syncPreferences,
    refreshLocale() {
      controller.refreshView();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeActiveFilters?.();
      showActiveFiltersInBarRef.value = false;
      activeFiltersBar?.setInlineToggleHidden(false);
      observer?.disconnect();
      observer = null;
      advancedClassObserver?.disconnect();
      advancedClassObserver = null;
      observedAdvancedEl = null;
      layoutObserver?.disconnect();
      layoutObserver = null;
      stopHistoryListeners?.();
      stopHistoryListeners = null;
      openPopoverKey.value = null;
      settingsOpen.value = false;
      floatingPortalRoot.value = null;
      dialogMounted?.remove();
      dialogMounted = null;
      mounted?.remove();
      mounted = null;
      controller.dispose();
      doc.getElementById(FILTER_SHORTCUT_HOST_STYLE_ID)?.remove();
    },
  };
}
