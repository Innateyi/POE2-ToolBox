import { requestMainWorld, type PageGuideDemoAction } from '@/utils/cross-world-rpc';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { detectBrowserLocale } from '@/utils/locale-resolution';
import { clearResultReveal, revealFirstResult } from '@/utils/page-guide-reveal';
import type { Preferences, PreferencesModule } from '@/utils/preferences';
import { getPoeVersion as detectPoeVersion, type PoeVersion } from '@/utils/trade-context';
import {
  TWO_COLUMN_ATTR,
  TWO_COLUMN_COLLAPSE_BTN_CLASS,
  TWO_COLUMN_COLLAPSED_ATTR,
} from '@/utils/two-column-dom-contract';
import type { Ref } from 'vue';

const PAGE_GUIDE_DEMO_TIMEOUT_MS = 3000;

export interface FilterPaneSnapshot {
  selectedType: string;
  searchQuery: string;
}

export interface FilterPaneDemoHandle {
  isLoading: () => boolean;
  getSnapshot: () => FilterPaneSnapshot;
  restoreSnapshot: (snapshot: FilterPaneSnapshot) => void;
  selectTypeForDemo: (type: string) => void;
  setSearchQueryForDemo: (query: string) => void;
  findDemoLifeMod: () => { id: string; label: string } | null;
}

export interface PageGuideEnvironment {
  hostname: string;
  pathname?: string;
  browserLocale: string;
  browserLanguages?: readonly string[];
  /** 目前頁面網址；未提供時視為一般搜尋頁 */
  pageUrl?: string;
}

/**
 * Page Guide Session 唯一的外部依賴縫隙：
 * 正式環境由 Sidebar 透過 `attachHost` 注入殼層與瀏覽器配接器，測試則直接傳入 fake host。
 */
export interface PageGuideHost {
  // Preferences & reload
  preferences?: PreferencesModule | null;
  getPageLoadPreferences?: () => Readonly<Preferences> | null;
  getEnvironment?: () => PageGuideEnvironment;
  reload?: () => void;

  // Sidebar shell actions
  isCollapsed?: () => boolean;
  toggleCollapse?: () => void;
  openAffixModal?: () => void;
  closeAffixModal?: () => void;
  getFilterPaneHandle?: () => FilterPaneDemoHandle | null;
  getSidebarRoot?: () => ParentNode | null;
  getPoeVersion?: () => PoeVersion;

  // Main-world & UI effects
  requestDemo?: (action: PageGuideDemoAction) => Promise<boolean>;
  notify?: (message: string) => void;
  scrollIntoView?: (el: Element) => void;
  revealResults?: (enabled: boolean) => void;
  /** 雙欄模式下暫時展開／還原被收合的左側篩選欄；傳入 true 時回傳是否真的執行了暫時展開 */
  revealTwoColumnFilters?: (enabled: boolean) => boolean | void;

  // Deterministic timing & DOM queries
  wait?: (ms: number) => Promise<void>;
  queryPage?: <E extends Element = HTMLElement>(selector: string) => E | null;
  querySidebar?: <E extends Element = HTMLElement>(selector: string) => E | null;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

function defaultEnvironment(): PageGuideEnvironment {
  return {
    hostname: typeof window !== 'undefined' && window.location ? window.location.hostname : '',
    pathname:
      typeof window !== 'undefined' && window.location ? window.location.pathname : undefined,
    browserLocale: detectBrowserLocale(),
    browserLanguages: typeof navigator !== 'undefined' ? navigator.languages : undefined,
    pageUrl: typeof window !== 'undefined' && window.location ? window.location.href : undefined,
  };
}

/**
 * 封裝 Page Guide 對官方頁面 DOM、側邊欄殼層與主世界 RPC 的橋接，
 * 讓偏好設定、互動示範腳本與狀態機只透過統一介面操作外部環境。
 */
export function createPageGuideHostBridge(attachedHost: Readonly<Ref<PageGuideHost | null>>) {
  let revealedTwoColumnFilters = false;

  const getEnvironment = (): PageGuideEnvironment =>
    attachedHost.value?.getEnvironment?.() ?? defaultEnvironment();

  const getSidebarRoot = (): ParentNode | null =>
    attachedHost.value?.getSidebarRoot ? attachedHost.value.getSidebarRoot() : document;

  const queryPage = <E extends Element = HTMLElement>(selector: string): E | null => {
    if (attachedHost.value?.queryPage) {
      return attachedHost.value.queryPage<E>(selector);
    }
    return typeof document !== 'undefined' ? document.querySelector<E>(selector) : null;
  };

  const querySidebar = <E extends Element = HTMLElement>(selector: string): E | null => {
    if (attachedHost.value?.querySidebar) {
      return attachedHost.value.querySidebar<E>(selector);
    }
    const root = getSidebarRoot() ?? (typeof document !== 'undefined' ? document : null);
    return root ? root.querySelector<E>(selector) : null;
  };

  const roots = () => ({ page: document, sidebar: getSidebarRoot() });

  const wait = (ms: number): Promise<void> =>
    attachedHost.value?.wait
      ? attachedHost.value.wait(ms)
      : new Promise((resolve) => setTimeout(resolve, ms));

  const isCollapsed = (): boolean => attachedHost.value?.isCollapsed?.() ?? false;

  const canToggleCollapse = (): boolean => Boolean(attachedHost.value?.toggleCollapse);

  const toggleCollapse = (): void => {
    attachedHost.value?.toggleCollapse?.();
  };

  const openAffixModal = (): void => {
    attachedHost.value?.openAffixModal?.();
  };

  const closeAffixModal = (): void => {
    attachedHost.value?.closeAffixModal?.();
  };

  const getFilterPaneHandle = (): FilterPaneDemoHandle | null =>
    attachedHost.value?.getFilterPaneHandle?.() ?? null;

  const getPoeVersion = (): PoeVersion => {
    if (attachedHost.value?.getPoeVersion) return attachedHost.value.getPoeVersion();
    try {
      return detectPoeVersion();
    } catch {
      return 'poe2';
    }
  };

  const requestDemo = async (action: PageGuideDemoAction): Promise<boolean> => {
    if (attachedHost.value?.requestDemo) {
      return attachedHost.value.requestDemo(action);
    }
    return (
      await requestMainWorld(
        'page-guide.demo',
        { action },
        { timeoutMs: PAGE_GUIDE_DEMO_TIMEOUT_MS },
      )
    ).ok;
  };

  const notify = (message: string): void => {
    if (attachedHost.value?.notify) {
      attachedHost.value.notify(message);
      return;
    }
    dispatchPoeEvent('poexd-toast', { message });
  };

  const scrollIntoView = (el: Element, { instant = false } = {}): void => {
    if (attachedHost.value?.scrollIntoView) {
      attachedHost.value.scrollIntoView(el);
      return;
    }
    el.scrollIntoView?.({
      block: 'center',
      inline: 'nearest',
      behavior: instant || prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const revealResults = (enabled: boolean): void => {
    if (attachedHost.value?.revealResults) {
      attachedHost.value.revealResults(enabled);
      return;
    }
    if (enabled) revealFirstResult();
    else clearResultReveal();
  };

  const clickTwoColumnToggleWhen = (collapsed: boolean): boolean => {
    if (typeof document === 'undefined') return false;
    const root = document.documentElement;
    if (root.getAttribute(TWO_COLUMN_ATTR) !== 'active') return false;
    if ((root.getAttribute(TWO_COLUMN_COLLAPSED_ATTR) === 'true') !== collapsed) return false;
    const btn = queryPage<HTMLButtonElement>(`.${TWO_COLUMN_COLLAPSE_BTN_CLASS}`);
    if (!btn) return false;
    btn.click();
    return true;
  };

  const ensureTwoColumnFiltersVisible = (): void => {
    if (revealedTwoColumnFilters) return;
    if (attachedHost.value?.revealTwoColumnFilters) {
      if (attachedHost.value.revealTwoColumnFilters(true) === true) revealedTwoColumnFilters = true;
      return;
    }
    if (clickTwoColumnToggleWhen(true)) revealedTwoColumnFilters = true;
  };

  const restoreTwoColumnFilters = (): void => {
    if (!revealedTwoColumnFilters) return;
    revealedTwoColumnFilters = false;
    if (attachedHost.value?.revealTwoColumnFilters) {
      attachedHost.value.revealTwoColumnFilters(false);
      return;
    }
    clickTwoColumnToggleWhen(false);
  };

  const reload = (): void => {
    if (attachedHost.value?.reload) {
      attachedHost.value.reload();
      return;
    }
    if (typeof window !== 'undefined') window.location.reload();
  };

  return {
    getEnvironment,
    getSidebarRoot,
    queryPage,
    querySidebar,
    roots,
    wait,
    isCollapsed,
    canToggleCollapse,
    toggleCollapse,
    openAffixModal,
    closeAffixModal,
    getFilterPaneHandle,
    getPoeVersion,
    requestDemo,
    notify,
    scrollIntoView,
    revealResults,
    ensureTwoColumnFiltersVisible,
    restoreTwoColumnFilters,
    reload,
  };
}

export type PageGuideHostBridge = ReturnType<typeof createPageGuideHostBridge>;
