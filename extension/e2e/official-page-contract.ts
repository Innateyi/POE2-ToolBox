/**
 * 擴充功能依賴的官方交易頁面契約：DOM 選擇器與 Vuex store 形狀。
 *
 * 兩邊共用同一份清單：
 * - 實機金絲雀（`e2e/canary/official-page-canary.ts`）拿它檢查真正的官方頁面，官方改版時第一時間發現。
 * - 離線 E2E（`e2e/offline/contract.offline.ts`）拿 `offline: true` 的項目檢查替身頁，確保替身頁沒有和官方脫節。
 *
 * 新功能開始依賴官方的某個結構時，把它加進這裡；替身頁有實作的標成 `offline: true`。
 *
 * 官方有兩種頁框（見 `utils/trade-page-dom.ts`）：舊版 `.wrapper > .content > #trade`，與 PoE 2 專屬網域
 * 的新版 `body > #app > nav.poe2-nav, main.trade__main`。這裡的選擇器兩種都要認得，
 * 本檔不 import 擴充程式碼（金絲雀直接以 Node 執行），所以字面值與 `trade-page-dom.ts` 保持一致。
 */

/** 市集根元素：舊版 `#trade`、新版 `main.trade__main` */
const TRADE_ROOT = ':is(#trade, main.trade__main)';

export interface DomCheck {
  readonly id: string;
  readonly selector: string;
  /** 依賴這個結構的擴充功能模組，失敗時方便追查 */
  readonly usedBy: string;
  /** 替身頁也有實作，離線 E2E 會檢查 */
  readonly offline: boolean;
}

/** 搜尋頁本身（不需要有結果） */
export const SEARCH_PAGE_DOM: readonly DomCheck[] = [
  {
    id: 'app-root',
    selector: TRADE_ROOT,
    usedBy: 'initial-page-load-gate, poe-runtime-reader',
    offline: true,
  },
  {
    id: 'search-panel',
    selector: `${TRADE_ROOT} .search-panel`,
    usedBy: 'live-search-console-host-guard',
    offline: true,
  },
  {
    id: 'search-name-input',
    selector: '.search-panel .search-bar .search-left input',
    usedBy: 'search-observation-session（搜尋紀錄名稱）',
    offline: true,
  },
  {
    id: 'search-advanced',
    selector: '.search-panel .search-advanced',
    usedBy: 'stat-group-template-slots',
    offline: true,
  },
  {
    id: 'search-controls',
    selector: '.search-panel .controls .search-btn',
    usedBy: 'live-search-console-host-guard',
    offline: false,
  },
  {
    id: 'results-root',
    selector: `${TRADE_ROOT} .results`,
    usedBy: 'trade-results-root（結果列的所有功能）',
    offline: true,
  },
  {
    id: 'result-count-row',
    selector: '.results > .row.row-total',
    usedBy: 'result-board-runtime（結果數旁的看板捷徑）',
    offline: true,
  },
  {
    id: 'result-count-heading',
    selector: '.results .row-total h3',
    usedBy: 'market-translation-page（結果筆數標題中文化）',
    offline: false,
  },
  {
    id: 'result-layout-buttons',
    selector: '.results .row-total button[title]',
    usedBy: 'market-translation-page（結果版型按鈕提示中文化）',
    offline: false,
  },
  {
    id: 'resultset',
    selector: '.results .resultset',
    usedBy: 'result-board-runtime',
    offline: true,
  },
  {
    id: 'result-load-more',
    selector: '.results .load-more-btn',
    usedBy: 'result-board-runtime（批次載入更多）, two-column-layout（滑底自動載入）',
    offline: false,
  },
  {
    id: 'trade-wrapper',
    selector: '.container-fluid .content .wrapper, body > #app > main.trade__main',
    usedBy: 'two-column-layout, two-column-frame-styles（雙欄視窗鎖定與最大寬度置中）',
    offline: false,
  },
  {
    id: 'trade-navigation',
    selector: '#trade > .trade__navigation, body > #app > nav.poe2-nav .trade__navigation',
    usedBy: 'two-column-layout, live-search-console-host-guard, sale-history-strip',
    offline: false,
  },
  {
    id: 'page-header-logo',
    selector: '.wrapper > .logo, body > #app > nav.poe2-nav > .poe2-nav__logo-container',
    usedBy: 'two-column-layout, two-column-header-styles（自動收合頂部的觸發 Logo）',
    offline: false,
  },
  {
    id: 'account-bar',
    selector: '#statusBar, body > #app > .account-bar',
    usedBy:
      'sale-history-capture（頁首登入帳號偵測，避免誤抓搜尋結果賣家連結）, two-column-header-styles, live-search-console-host-guard',
    offline: false,
  },
  {
    id: 'trade-top',
    selector: `${TRADE_ROOT} > .top`,
    usedBy: 'two-column-layout（左側篩選欄容器）',
    offline: false,
  },
  {
    id: 'trade-results-direct',
    selector: `${TRADE_ROOT} > .results`,
    usedBy: 'two-column-layout（右欄結果容器與直接掛載觀測）',
    offline: false,
  },
  {
    id: 'toast-container',
    selector: '.toast-container',
    usedBy: 'trade-toast-translation（官方提示訊息中文化）',
    offline: false,
  },
  {
    id: 'search-advanced-pane-blue',
    selector: '.search-panel .search-advanced-pane.blue',
    usedBy: 'two-column-layout（屬性過濾區）',
    offline: false,
  },
  {
    id: 'search-advanced-pane-brown',
    selector: '.search-panel .search-advanced-pane.brown',
    usedBy: 'two-column-layout（詞綴篩選區）',
    offline: false,
  },
];

/**
 * 結果列內部：只要有任一列符合就算通過（物品種類不同，結構也不同，例如通貨沒有詞綴）。
 * 選擇器相對於 `.results .resultset .row[data-id]`。
 */
export const RESULT_ROW_SELECTOR = '.results .resultset .row[data-id]';

export const RESULT_ROW_DOM: readonly DomCheck[] = [
  {
    id: 'row-left',
    selector: ':scope > .left',
    usedBy: 'result-left-actions（PoB 複製、外部連結、釘選按鈕）',
    offline: true,
  },
  {
    id: 'row-copy-btn',
    selector: ':scope > .left > .copy',
    usedBy: 'live-search-result-display（主控台來源標籤防重疊順移）',
    offline: false,
  },
  {
    id: 'row-search-by-btn',
    selector: ':scope > .left > .searchBy',
    usedBy: 'live-search-result-display（主控台來源標籤防重疊順移）',
    offline: false,
  },
  {
    id: 'row-item-popup',
    selector: ':scope > .middle .item-popup',
    usedBy: 'result-pob-copy, market-result-translator',
    offline: true,
  },
  {
    id: 'row-item-popup-additional',
    selector: ':scope > .middle .itemPopupAdditional',
    usedBy:
      'result-item-normalizer-inline（PoE 2 符文覆寫行內附註：[data-field="dps"|"pdps"|"edps"|"ar"|"ev"|"es"|"ward"]）',
    offline: false,
  },
  {
    id: 'row-item-popup-property',
    selector: ':scope > .middle .item-popup__property',
    usedBy:
      'result-item-normalizer-inline（PoE 2 符文覆寫盾牌格擋／權杖精魂行內附註：[data-field="block"|"spirit"]）',
    offline: false,
  },
  {
    id: 'row-item-header',
    selector: '.item-popup__header-line',
    usedBy:
      'market-result-translator, result-board-runtime（看板品名搜尋，含漢化後品名）, result-hover-card（懸停卡避開品名）',
    offline: true,
  },
  {
    id: 'row-item-header-rarity',
    selector:
      '.item-popup__header--rare, .item-popup__header--magic, .item-popup__header--unique, .item-popup__header--normal',
    usedBy: 'market-result-translator（依稀有／魔法標題樣式決定隨機名與魔法前後綴還原）',
    offline: false,
  },
  {
    id: 'row-stat-field',
    selector: '[data-field^="stat."]',
    usedBy: 'result-mod-quick-filter, market-result-translator, result-board-runtime',
    offline: true,
  },
  {
    id: 'row-mod-line-lc',
    selector: '.s.lc',
    usedBy: 'result-board-runtime（看板漢化詞綴搜尋）',
    offline: false,
  },
  {
    id: 'row-mod-tier-badge',
    selector: '.lc.l.pr, .lc.l.su',
    usedBy: 'result-board-runtime（看板階級搜尋）',
    offline: false,
  },
  {
    id: 'row-mod-range',
    selector: '.item-mod > .lc.l .d',
    usedBy: 'result-mod-ranges（常駐顯示詞綴階級與數值範圍）',
    offline: false,
  },
  {
    id: 'row-mod-tier-name',
    selector: '.item-mod > .lc.r .d',
    usedBy: 'market-result-translator（詞綴右側前／後綴階級名稱翻譯與中英並列副標）',
    offline: false,
  },
  {
    id: 'row-price-field',
    selector: '[data-field="price"]',
    usedBy: 'result-price-presenter, result-ordering-coordinator',
    offline: true,
  },
  {
    id: 'row-price',
    selector: '.price',
    usedBy: 'result-price-presenter',
    offline: true,
  },
  {
    id: 'row-indexed-time',
    selector: '[data-field="indexed"] small',
    usedBy: 'market-result-translator',
    offline: false,
  },
];

/** 寫入官方 Vuex store 時需要的 mutation（official-livesearch-adapter、official-similar-search-adapter） */
export const STORE_MUTATIONS = [
  'addSearchQuery',
  'setSearchActive',
  'addSearchResult',
  'setItemForSearchResult',
  'clearSearchResults',
  'removeCurrentSearch',
] as const;

export interface CheckResult {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface PageInspection {
  readonly url: string;
  readonly rowCount: number;
  readonly results: readonly CheckResult[];
}

export interface InspectInput {
  readonly searchPage: readonly DomCheck[];
  readonly rowSelector: string;
  readonly row: readonly DomCheck[];
  readonly mutations: readonly string[];
  /** 頁面上沒有結果列時，結果列檢查記為失敗（true）或略過（false） */
  readonly requireRows: boolean;
  /** 是否檢查官網 poe-next 語系與 static_ 結構（實機金絲雀開啟；離線替身頁略過） */
  readonly checkPoeNext?: boolean;
}

/**
 * 在頁面裡執行（`page.evaluate`），所以不能引用模組內其他東西，所需資料全部從參數傳入。
 * 只讀取 DOM 與 store，不呼叫任何 mutation，也不發任何請求。
 */
export function inspectOfficialPage(input: InspectInput): PageInspection {
  const results: CheckResult[] = [];
  for (const check of input.searchPage) {
    const count = document.querySelectorAll(check.selector).length;
    results.push({ id: check.id, ok: count > 0, detail: `${check.selector} → ${count}` });
  }

  const rows = Array.from(document.querySelectorAll(input.rowSelector));
  for (const check of input.row) {
    if (rows.length === 0) {
      results.push({
        id: check.id,
        ok: !input.requireRows,
        detail: input.requireRows ? '頁面上沒有結果列' : '略過：頁面上沒有結果列',
      });
      continue;
    }
    const matched = rows.filter((row) => row.querySelector(check.selector) !== null).length;
    results.push({
      id: check.id,
      ok: matched > 0,
      detail: `${check.selector} → ${matched}/${rows.length} 列`,
    });
  }

  type Store = {
    state?: { transient?: { searches?: unknown; search?: Record<string, unknown> } };
    _mutations?: Record<string, unknown>;
    _withCommit?: unknown;
  };
  type Vue3Component = {
    proxy?: Record<string, unknown>;
    subTree?: unknown;
  };
  type Vue3VNode = {
    component?: Vue3Component | null;
    children?: unknown;
    suspense?: { activeBranch?: unknown } | null;
    ssContent?: unknown;
  };
  // 與 poe-runtime-reader 的 getVueStore 一致：舊版頁框掛在 #trade，新版頁框（pathofexile2.com）掛在 #app
  type VueHost = Element & {
    __vue_app__?: {
      config?: {
        globalProperties?: {
          $store?: Store;
          $router?: { push?: unknown; replace?: unknown };
        };
      };
      _context?: { provides?: Record<string, unknown> };
      _container?: { _vnode?: Vue3VNode | null } | null;
      _instance?: Vue3Component | null;
    };
    _vnode?: Vue3VNode | null;
  };
  let store: Store | undefined;
  let storePath = '';
  for (const selector of ['#trade', '#app']) {
    const host = document.querySelector(selector) as VueHost | null;
    if (host?.__vue_app__?.config?.globalProperties?.$store) {
      store = host.__vue_app__.config.globalProperties.$store;
      storePath = `${selector}.__vue_app__.config.globalProperties.$store`;
    }
    if (store) break;
  }
  results.push({
    id: 'store',
    ok: Boolean(store),
    detail: store ? storePath : '#trade / #app 上都找不到 Vuex store',
  });
  if (store) {
    const transient = store.state?.transient;
    results.push({
      id: 'store-searches',
      ok: Array.isArray(transient?.searches),
      detail: `state.transient.searches 是 ${Array.isArray(transient?.searches) ? '陣列' : typeof transient?.searches}`,
    });
    results.push({
      id: 'store-active-search',
      ok: Boolean(transient?.search) && 'active' in (transient?.search ?? {}),
      detail: 'state.transient.search.active',
    });
    results.push({
      id: 'store-with-commit',
      ok: typeof store._withCommit === 'function',
      detail: `_withCommit 是 ${typeof store._withCommit}`,
    });
    const missing = input.mutations.filter((name) => !store._mutations?.[name]);
    results.push({
      id: 'store-mutations',
      ok: missing.length === 0,
      detail: missing.length === 0 ? input.mutations.join(', ') : `缺少 ${missing.join(', ')}`,
    });
  }

  if (input.checkPoeNext) {
    const localeCtx = (
      window as unknown as {
        localeContext?: { createTranslate?: unknown; addTranslationSource?: unknown };
      }
    ).localeContext;
    const hasLocaleCtx =
      typeof localeCtx?.createTranslate === 'function' &&
      typeof localeCtx?.addTranslationSource === 'function';
    results.push({
      id: 'locale-context',
      ok: hasLocaleCtx,
      detail: hasLocaleCtx
        ? 'window.localeContext.{createTranslate,addTranslationSource}'
        : 'window.localeContext 缺少 createTranslate 或 addTranslationSource',
    });

    // Vue app：舊版頁框掛在 #trade，新版頁框（pathofexile2.com）掛在 #app
    const tradeHost = (document.querySelector('#trade') ??
      document.querySelector('body > #app')) as VueHost | null;

    // 與 poe-runtime-reader.ts（TRADE_ROOT_SEARCH_MAX_DEPTH = 12）對齊：
    // inspectOfficialPage 須自給自足以供 page.evaluate 序列化，故於此內聯相同的評分式廣度搜尋
    const rootComp =
      tradeHost?.__vue_app__?._container?._vnode?.component ??
      tradeHost?._vnode?.component ??
      tradeHost?.__vue_app__?._instance;
    const isValidLoaded = (value: unknown): boolean =>
      typeof value === 'boolean' ||
      (Boolean(value) &&
        typeof value === 'object' &&
        typeof (value as { state?: unknown }).state === 'string');
    const scoreTradeProxy = (p: unknown): number => {
      if (!p || typeof p !== 'object') return 0;
      const rec = p as Record<string, unknown>;
      let methods = 0;
      if (typeof rec.save === 'function') methods += 1;
      if (typeof rec.updateUrl === 'function') methods += 1;
      if (typeof rec.setPropertyFilterGroupDisabled === 'function') methods += 1;
      if (methods === 0) return 0;
      return methods + (isValidLoaded(rec.loaded) ? 1 : 0);
    };
    const bestTradeRoot: {
      proxy: Record<string, unknown> | null;
      depth: number;
      score: number;
    } = { proxy: null, depth: -1, score: 0 };
    const considerTradeProxy = (proxy: unknown, depth: number): boolean => {
      const score = scoreTradeProxy(proxy);
      if (score > bestTradeRoot.score) {
        bestTradeRoot.score = score;
        bestTradeRoot.proxy = proxy as Record<string, unknown>;
        bestTradeRoot.depth = depth;
      }
      return bestTradeRoot.score === 4;
    };
    if (rootComp && !considerTradeProxy(rootComp.proxy, 0)) {
      const visited = new Set<unknown>();
      const queue: Array<{ node: unknown; depth: number }> = [{ node: rootComp.subTree, depth: 1 }];
      while (queue.length > 0) {
        const { node, depth } = queue.shift()!;
        if (!node || typeof node !== 'object' || depth > 12 || visited.has(node)) continue;
        visited.add(node);
        const vnode = node as Vue3VNode;
        if (vnode.component && !visited.has(vnode.component)) {
          visited.add(vnode.component);
          if (considerTradeProxy(vnode.component.proxy, depth)) break;
          if (vnode.component.subTree) {
            queue.push({ node: vnode.component.subTree, depth: depth + 1 });
          }
        }
        if (vnode.suspense?.activeBranch) {
          queue.push({ node: vnode.suspense.activeBranch, depth: depth + 1 });
        }
        if (vnode.ssContent) {
          queue.push({ node: vnode.ssContent, depth: depth + 1 });
        }
        if (Array.isArray(vnode.children)) {
          for (const child of vnode.children) {
            if (child && typeof child === 'object') {
              queue.push({ node: child, depth: depth + 1 });
            }
          }
        }
      }
    }
    const tradeRootProxy = bestTradeRoot.proxy;
    const tradeRootDepth = bestTradeRoot.depth;
    const missingRootApi: string[] = [];
    if (tradeRootProxy) {
      for (const method of ['save', 'updateUrl', 'setPropertyFilterGroupDisabled']) {
        if (typeof tradeRootProxy[method] !== 'function') missingRootApi.push(method);
      }
      if (!isValidLoaded(tradeRootProxy.loaded)) missingRootApi.push('loaded');
    }
    results.push({
      id: 'trade-root',
      ok: Boolean(tradeRootProxy) && missingRootApi.length === 0,
      detail: !tradeRootProxy
        ? '#trade／#app 元件子樹中找不到 Trade 主元件（save / updateUrl / setPropertyFilterGroupDisabled）'
        : missingRootApi.length === 0
          ? `depth ${tradeRootDepth}：save, updateUrl, setPropertyFilterGroupDisabled, loaded`
          : `depth ${tradeRootDepth} 缺少 ${missingRootApi.join(', ')}`,
    });

    const staticProvides = tradeHost?.__vue_app__?._context?.provides?.static_;
    // 新版頁框（pathofexile2.com）的 static_ 由巢狀元件 provide，Trade 主元件 inject 後掛在 proxy 上
    const staticFromRoot = tradeRootProxy?.static_;
    let staticObj: Record<string, unknown> | null = null;
    let staticSource = '';
    if (staticProvides && typeof staticProvides === 'object') {
      staticObj = staticProvides as Record<string, unknown>;
      staticSource = '<app>.__vue_app__._context.provides.static_';
    } else if (staticFromRoot && typeof staticFromRoot === 'object') {
      staticObj = staticFromRoot as Record<string, unknown>;
      staticSource = `Trade 主元件 proxy.static_（depth ${tradeRootDepth}）`;
    }
    const missingStaticFields: string[] = [];
    if (staticObj) {
      if (!Array.isArray(staticObj.propertyFilters)) missingStaticFields.push('propertyFilters');
      if (!Array.isArray(staticObj.knownStats)) missingStaticFields.push('knownStats');
      if (
        !staticObj.knownStatsFlat ||
        typeof staticObj.knownStatsFlat !== 'object' ||
        Array.isArray(staticObj.knownStatsFlat)
      ) {
        missingStaticFields.push('knownStatsFlat');
      }
    }
    results.push({
      id: 'trade-static',
      ok: Boolean(staticObj) && missingStaticFields.length === 0,
      detail: !staticObj
        ? '#trade／#app 上找不到 provides.static_ 或 proxy.static_'
        : missingStaticFields.length === 0
          ? `${staticSource}（propertyFilters / knownStats / knownStatsFlat）`
          : `${staticSource} 缺少 ${missingStaticFields.join(', ')}`,
    });

    const router = tradeHost?.__vue_app__?.config?.globalProperties?.$router;
    const hasRouter = typeof router?.push === 'function' && typeof router?.replace === 'function';
    results.push({
      id: 'trade-router',
      ok: hasRouter,
      detail: hasRouter
        ? '<app>.__vue_app__.config.globalProperties.$router.{push,replace}'
        : '#trade／#app 上找不到 $router.push 或 $router.replace',
    });

    // 與 smart-search-dropdown-takeover 相同：在元件樹中找根元素為 .multiselect 且 ctx 有 filterOptions 的實例
    // （必須去重並設節點上限，否則循環參照會卡死頁面）
    type MultiselectComponent = Vue3Component & {
      ctx?: Record<string, unknown>;
      vnode?: { el?: unknown };
      type?: { render?: unknown };
      render?: unknown;
    };
    const REQUIRED_MULTISELECT_METHODS = [
      'filterOptions',
      'updateSearch',
      'pointerSet',
      'select',
      'deactivate',
    ] as const;
    let multiselectCount = 0;
    let filterOptionsArity = -1;
    const missingMethods = new Set<string>();
    let hasContentWrapperInRender = false;
    if (rootComp) {
      const seen = new Set<unknown>();
      const pending: unknown[] = [rootComp];
      while (pending.length > 0 && seen.size < 50_000) {
        const node = pending.shift();
        if (!node || typeof node !== 'object' || seen.has(node)) continue;
        seen.add(node);
        const vnode = node as Vue3VNode;
        const component = (vnode.component ?? node) as MultiselectComponent;
        const el = component.vnode?.el;
        const filterOptions = component.ctx?.filterOptions;
        const isMultiselect = el instanceof Element && el.classList.contains('multiselect');
        if (isMultiselect && typeof filterOptions === 'function') {
          multiselectCount += 1;
          filterOptionsArity = filterOptions.length;
          for (const name of REQUIRED_MULTISELECT_METHODS) {
            if (typeof component.ctx?.[name] !== 'function') missingMethods.add(name);
          }
          const renderFn = component.type?.render ?? component.render;
          if (String(renderFn ?? '').includes('multiselect__content-wrapper')) {
            hasContentWrapperInRender = true;
          }
        }
        if (vnode.component) pending.push(vnode.component);
        if ('subTree' in component) pending.push(component.subTree);
        if (vnode.suspense?.activeBranch) pending.push(vnode.suspense.activeBranch);
        if (Array.isArray(vnode.children)) pending.push(...vnode.children);
      }
    }
    const missingList = [...missingMethods];
    results.push({
      id: 'smart-search-dropdown',
      ok:
        multiselectCount > 0 &&
        filterOptionsArity === 4 &&
        missingList.length === 0 &&
        hasContentWrapperInRender,
      detail:
        multiselectCount === 0
          ? '找不到 ctx 上有 filterOptions 的官方 multiselect 實例'
          : missingList.length > 0
            ? `${multiselectCount} 個 multiselect，缺少方法：${missingList.join(', ')}`
            : !hasContentWrapperInRender
              ? `${multiselectCount} 個 multiselect 的 render 中找不到 multiselect__content-wrapper`
              : `${multiselectCount} 個 multiselect，filterOptions 參數 ${filterOptionsArity} 個（預期 4），具備 updateSearch/pointerSet/select/deactivate 與 multiselect__content-wrapper`,
    });
  }

  return { url: location.origin + location.pathname, rowCount: rows.length, results };
}
