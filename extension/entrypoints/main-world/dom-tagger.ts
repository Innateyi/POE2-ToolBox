import {
  clearPendingSearchSubmissions,
  ensureActiveBindingSession,
  extractLeagueAndModeFromUrl,
  getOfficialCategorySnapshot,
  setOfficialCategorySnapshot,
  batchUpdateAllCategories,
  clearAllFilterCategories,
  persistBindings,
  reconcileFilterBindings,
  rolloverBindingSession,
} from './category-binding-manager';
import { getVueStore } from './poe-runtime-reader';
import type { HostVuexStore } from './host-types';
import type { MainWorldBridge } from './bridge-bootstrap';
import { isDropdownOptionsMutation } from '@/utils/smart-search-dom';
import {
  resolveOfficialTierCategory,
  type OfficialTierCategoryResolution,
} from '@/utils/official-category-resolver';
import { getPoeVersion, type PoeVersion } from '@/utils/trade-context';

let activeBridge: MainWorldBridge | null = null;
let unlistenCategoryRequest: (() => void) | null = null;
let unlistenSetOfficialCategory: (() => void) | null = null;
let storeUnsubscribe: (() => void) | null = null;
let subscribedStore: HostVuexStore | null = null;
let hasEstablishedBaseline = false;
let baselineCategory: string | null = null;
let lastQueryOverride: unknown = undefined;
let currentOfficialResolution: OfficialTierCategoryResolution = { status: 'unavailable' };

export function getCurrentOfficialResolution(): OfficialTierCategoryResolution {
  return currentOfficialResolution;
}

export function setDomTaggerBridge(bridge: MainWorldBridge | null): void {
  if (unlistenCategoryRequest) {
    unlistenCategoryRequest();
    unlistenCategoryRequest = null;
  }
  if (unlistenSetOfficialCategory) {
    unlistenSetOfficialCategory();
    unlistenSetOfficialCategory = null;
  }
  activeBridge = bridge;
  if (bridge && typeof bridge.addListener === 'function') {
    unlistenCategoryRequest = bridge.addListener('poexd-request-official-category', () => {
      const hadBaseline = hasEstablishedBaseline;
      const { dispatched } = syncOfficialCategoryWithStatus();
      if (hadBaseline && !dispatched) {
        bridge.dispatchEvent('poexd-equipment-type-changed', {
          type: getOfficialCategorySnapshot(),
        });
      }
    });
    unlistenSetOfficialCategory = bridge.addListener('poexd-set-official-category', (detail) => {
      const option = typeof detail?.option === 'string' ? detail.option.trim() : '';
      if (!option) return;
      const store = getVueStore();
      if (!store || typeof store.commit !== 'function') return;
      store.commit('setPropertyFilter', {
        group: 'type_filters',
        index: 'category',
        value: { option },
      });
      syncOfficialCategoryWithStatus();
    });
  }
}

export function resetOfficialCategoryBaseline(): void {
  hasEstablishedBaseline = false;
  baselineCategory = null;
  lastQueryOverride = undefined;
  currentOfficialResolution = { status: 'unavailable' };
}

export function resetOfficialCategoryBaselineForTest(): void {
  resetOfficialCategoryBaseline();
  unsubscribeStore();
}

export function syncOfficialCategoryFromStore(
  queryOverride?: unknown,
): OfficialTierCategoryResolution {
  return syncOfficialCategoryWithStatus(queryOverride).resolution;
}

function syncOfficialCategoryWithStatus(queryOverride?: unknown): {
  resolution: OfficialTierCategoryResolution;
  dispatched: boolean;
} {
  let dispatched = false;
  const emitCategoryChanged = (type: string | null) => {
    if (!activeBridge) return;
    activeBridge.dispatchEvent('poexd-equipment-type-changed', { type });
    dispatched = true;
  };

  const store = getVueStore();
  if (!store) {
    currentOfficialResolution = { status: 'unavailable' };
    return { resolution: currentOfficialResolution, dispatched };
  }

  if (queryOverride !== undefined) {
    lastQueryOverride = queryOverride;
  }

  const query =
    queryOverride ?? (store.state?.query || lastQueryOverride || store.state?.persistent);
  if (!query) {
    currentOfficialResolution = { status: 'unavailable' };
    return { resolution: currentOfficialResolution, dispatched };
  }

  const version: PoeVersion = typeof window !== 'undefined' ? getPoeVersion() : 'poe1';

  const resolution = resolveOfficialTierCategory(version, query);
  currentOfficialResolution = resolution;

  if (resolution.status === 'unavailable') {
    // 嚴格落實 unavailable：不更新 snapshot、不 batch clear、不修改 filters、不破壞 binding identity、不派發 clear
    return { resolution, dispatched };
  }

  const stats = store.state?.persistent?.stats || store.state?.query?.stats;

  if (resolution.status === 'known_category') {
    const nextCategory = resolution.category;
    if (!hasEstablishedBaseline) {
      hasEstablishedBaseline = true;
      baselineCategory = nextCategory;
      setOfficialCategorySnapshot(nextCategory);
      emitCategoryChanged(nextCategory);
    } else if (baselineCategory !== nextCategory) {
      baselineCategory = nextCategory;
      setOfficialCategorySnapshot(nextCategory);
      if (stats) {
        store._withCommit(() => {
          batchUpdateAllCategories(stats, nextCategory);
        });
      }
      emitCategoryChanged(nextCategory);
    } else if (getOfficialCategorySnapshot() !== nextCategory) {
      // 官方 save(true) 會以 gzip slug (H4sI...) 呼叫 history.pushState 觸發 session rollover，
      // 把新 session 的 officialCategorySnapshot 清為 null；此時 baselineCategory 已是 nextCategory，
      // 需把 snapshot 補寫回新 session，否則之後掛載或打開的 FilterPane 會讀到 null（退回胸甲）
      setOfficialCategorySnapshot(nextCategory);
    }
  } else if (resolution.status === 'known_cleared') {
    if (!hasEstablishedBaseline) {
      hasEstablishedBaseline = true;
      baselineCategory = null;
      setOfficialCategorySnapshot(null);
      emitCategoryChanged(null);
    } else if (baselineCategory !== null) {
      baselineCategory = null;
      setOfficialCategorySnapshot(null);
      if (stats) {
        store._withCommit(() => {
          clearAllFilterCategories(stats);
        });
      }
      emitCategoryChanged(null);
    }
  }

  return { resolution, dispatched };
}

export function unsubscribeStore(): void {
  if (storeUnsubscribe) {
    try {
      storeUnsubscribe();
    } catch {
      // safe fallback
    }
    storeUnsubscribe = null;
  }
  subscribedStore = null;
}

/** 僅異動搜尋結果列表與分頁的 Vuex mutation，不影響篩選表單分類或詞綴 DOM */
const RESULT_ONLY_MUTATIONS: ReadonlySet<string> = new Set([
  'setSearchActive',
  'addSearchQuery',
  'addSearchResult',
  'clearSearchResults',
  'removeCurrentSearch',
  'setItemForSearchResult',
  'resetActiveUnreadHits',
]);

function readMutationType(mutation: unknown): string | undefined {
  if (!mutation || typeof mutation !== 'object') return undefined;
  const type = (mutation as { type?: unknown }).type;
  return typeof type === 'string' ? type : undefined;
}

function ensureStoreSubscribed(store: HostVuexStore) {
  if (subscribedStore === store && storeUnsubscribe) return;
  unsubscribeStore();
  subscribedStore = store;
  if (typeof store.subscribe === 'function') {
    const unsub = store.subscribe((mutation) => {
      const type = readMutationType(mutation);
      if (type && RESULT_ONLY_MUTATIONS.has(type)) return;
      syncOfficialCategoryFromStore();
      tagFilterDomElements();
    });
    if (typeof unsub === 'function') {
      storeUnsubscribe = unsub;
    }
  }
}

export function saveAllCategoriesToSessionStorage() {
  const store = getVueStore();
  if (!store) return;
  const stats = store.state?.persistent?.stats || store.state?.query?.stats;
  if (!stats) return;

  persistBindings(stats);
}

export function isStatFilterGroup(group: Element): boolean {
  const header = group.querySelector('.filter-group-header');
  if (header) {
    if (header.querySelector('.filter-select') !== null) return true;
    if (header.querySelector('.multiselect') !== null) return true;
    if (header.querySelector('.filter-group-select') !== null) return true;
  }
  const inputs = Array.from(group.querySelectorAll('input'));
  return inputs.some(
    (i) =>
      i.placeholder &&
      (i.placeholder.includes('+') ||
        i.placeholder.toLowerCase().includes('filter') ||
        i.placeholder.includes('屬性') ||
        i.placeholder.includes('過濾')),
  );
}

/**
 * 是否為傭兵傭兵證的搜尋：物品類型是傭兵證，或表單已有傭兵技能群組／傭兵條件。
 * 內容腳本據此決定是否在一般條件群組上提供傭兵按鈕。
 */
export function isMercenarySearch(
  disc: unknown,
  stats: ReadonlyArray<{ type?: unknown; filters?: ReadonlyArray<{ id?: unknown }> }>,
): boolean {
  if (disc === 'mercenary_warrant') return true;
  return stats.some(
    (group) =>
      group?.type === 'mercenary' ||
      (group?.filters ?? []).some(
        (filter) => typeof filter?.id === 'string' && filter.id.startsWith('mercenary.'),
      ),
  );
}

export function tagFilterDomElements(explicitCategory?: string | null) {
  const store = getVueStore();
  if (!store) {
    console.warn('[PoeXD Inject] tagFilterDomElements: 找不到 Vuex store');
    return;
  }
  ensureStoreSubscribed(store);
  const resolution = syncOfficialCategoryFromStore();

  const stats = store.state?.persistent?.stats || store.state?.query?.stats;
  if (!stats) {
    console.warn('[PoeXD Inject] tagFilterDomElements: 找不到 stats');
    return;
  }

  // 區分 Last trusted snapshot 與 Current initialization eligibility：
  // 1. Snapshot 保留上一個可信 official category，保護既有 filters 不被 clear/overwrite。
  // 2. 只有當下 structured query resolution 為 known_category 時，才能拿 category 初始化真正的新 filter。
  // 3. 若為 known_cleared 或 unavailable，新 filter 保持 unbound (null)。
  const officialCategory =
    explicitCategory !== undefined
      ? explicitCategory
      : resolution.status === 'known_category'
        ? resolution.category
        : null;
  store._withCommit(() => {
    reconcileFilterBindings(stats, officialCategory);
  });

  const allGroups = document.querySelectorAll('.search-advanced-pane.brown .filter-group');
  const groups = Array.from(allGroups).filter(isStatFilterGroup);
  const mercenarySearch = isMercenarySearch(store.state?.persistent?.disc, stats) ? '1' : '0';

  groups.forEach((group, gIdx) => {
    if (!stats[gIdx] || !stats[gIdx].filters) {
      console.warn(`[PoeXD Inject] tagFilterDomElements: stats[${gIdx}] 或其 filters 屬性不存在`);
      return;
    }
    const groupType = typeof stats[gIdx].type === 'string' ? stats[gIdx].type : '';
    if (group.getAttribute('data-poexd-group-type') !== groupType) {
      group.setAttribute('data-poexd-group-type', groupType);
    }
    if (group.getAttribute('data-poexd-mercenary-search') !== mercenarySearch) {
      group.setAttribute('data-poexd-mercenary-search', mercenarySearch);
    }
    const filterElements = group.querySelectorAll('.filter-group-body .filter:not(.filter-padded)');

    filterElements.forEach((filterEl, fIdx) => {
      const filter = stats[gIdx].filters?.[fIdx];
      if (filter && filter.id) {
        if (filterEl.getAttribute('data-poexd-stat-id') !== filter.id) {
          filterEl.setAttribute('data-poexd-stat-id', filter.id);
        }

        if (filter.poexdBindingId) {
          if (filterEl.getAttribute('data-poexd-binding-id') !== filter.poexdBindingId) {
            filterEl.setAttribute('data-poexd-binding-id', filter.poexdBindingId);
          }
        } else if (filterEl.hasAttribute('data-poexd-binding-id')) {
          filterEl.removeAttribute('data-poexd-binding-id');
        }

        if (filter.poexdCategory) {
          if (filterEl.getAttribute('data-poexd-category') !== filter.poexdCategory) {
            filterEl.setAttribute('data-poexd-category', filter.poexdCategory);
          }
        } else if (filterEl.hasAttribute('data-poexd-category')) {
          filterEl.removeAttribute('data-poexd-category');
        }

        if (filter.poexdModGroup) {
          if (filterEl.getAttribute('data-poexd-mod-group') !== filter.poexdModGroup) {
            filterEl.setAttribute('data-poexd-mod-group', filter.poexdModGroup);
          }
        } else if (filterEl.hasAttribute('data-poexd-mod-group')) {
          filterEl.removeAttribute('data-poexd-mod-group');
        }

        if (filter.poexdPageGuideDemo) {
          if (filterEl.getAttribute('data-poexd-page-guide-demo') !== 'true') {
            filterEl.setAttribute('data-poexd-page-guide-demo', 'true');
          }
        } else if (filterEl.hasAttribute('data-poexd-page-guide-demo')) {
          filterEl.removeAttribute('data-poexd-page-guide-demo');
        }
      } else {
        console.warn(`[PoeXD Inject] 群組 ${gIdx} 的第 ${fIdx} 個詞綴在 Vuex 中沒有對應資料或 id`);
      }
    });
  });
}

let activeTaggerObserver: MutationObserver | null = null;
let activeReadinessObserver: MutationObserver | null = null;
let activeObservedElement: Element | null = null;
let isSyncingRoute = false;

export function stopDomTagger() {
  if (activeTaggerObserver) {
    activeTaggerObserver.disconnect();
    activeTaggerObserver = null;
  }
  if (activeReadinessObserver) {
    activeReadinessObserver.disconnect();
    activeReadinessObserver = null;
  }
  activeObservedElement = null;
  unsubscribeStore();
}

function startTaggerOnElement(searchAdvanced: Element) {
  if (activeReadinessObserver) {
    activeReadinessObserver.disconnect();
    activeReadinessObserver = null;
  }
  if (activeTaggerObserver && activeObservedElement === searchAdvanced) {
    tagFilterDomElements();
    return;
  }
  if (activeTaggerObserver) {
    activeTaggerObserver.disconnect();
    activeTaggerObserver = null;
  }
  activeObservedElement = searchAdvanced;
  tagFilterDomElements();
  activeTaggerObserver = new MutationObserver((mutations) => {
    // 官網可搜尋下拉在輸入時會一次替換數百個 <li> 選項，不影響已選詞綴與群組結構，直接略過以免每鍵重標
    if (mutations.length > 0 && mutations.every(isDropdownOptionsMutation)) {
      return;
    }
    tagFilterDomElements();
  });
  activeTaggerObserver.observe(searchAdvanced, {
    childList: true,
    subtree: true,
  });
}

export function syncDomTaggerRoute(navType?: 'pushState' | 'replaceState') {
  // rollover / session 初始化會呼叫 history.replaceState 寫入 __poexdSessionId，禁止重入避免無限遞迴
  if (isSyncingRoute) return;
  isSyncingRoute = true;
  try {
    const { league, mode, searchSlug } = extractLeagueAndModeFromUrl();
    const isSearch = mode === 'search';

    if (!isSearch) {
      stopDomTagger();
      clearPendingSearchSubmissions();
      resetOfficialCategoryBaseline();
      rolloverBindingSession({ league, mode, searchSlug });
      return;
    }

    ensureActiveBindingSession({
      league,
      mode,
      searchSlug,
      navigationType: navType,
    });

    const currentObserved = document.querySelector('.search-advanced-items');
    if (currentObserved) {
      startTaggerOnElement(currentObserved);
      return;
    }

    if (activeReadinessObserver) {
      return;
    }

    const root = document.body || document.documentElement;
    if (!root) return;

    activeReadinessObserver = new MutationObserver(() => {
      const routeNow = extractLeagueAndModeFromUrl();
      if (routeNow.mode !== 'search') {
        stopDomTagger();
        clearPendingSearchSubmissions();
        resetOfficialCategoryBaseline();
        rolloverBindingSession({
          league: routeNow.league,
          mode: routeNow.mode,
          searchSlug: routeNow.searchSlug,
        });
        return;
      }
      ensureActiveBindingSession({
        league: routeNow.league,
        mode: routeNow.mode,
        searchSlug: routeNow.searchSlug,
      });
      const el = document.querySelector('.search-advanced-items');
      if (el) {
        startTaggerOnElement(el);
      }
    });

    activeReadinessObserver.observe(root, {
      childList: true,
      subtree: true,
    });
  } finally {
    isSyncingRoute = false;
  }
}

export function initDomTagger(bridge?: MainWorldBridge) {
  if (bridge) {
    setDomTaggerBridge(bridge);
  }
  syncDomTaggerRoute();
}
