/**
 * 市集頁與官網其他頁之間的邊界。
 *
 * `pathofexile2.com` 整站是同一個單頁應用：從 `/home` 點進 `/trade`、或從市集點回 `/home` 都不會重新載入頁面。
 * 擴充在市集頁要在 `document_start` 注入 API 攔截器並初始化，沒辦法在單頁應用中途掛上或乾淨卸載，
 * 所以跨過這條邊界時改走原生整頁導航：
 * - 點擊跨邊界的 `<a>` 連結時，在 capture 階段攔斷 SPA 路由、讓瀏覽器直接原生導航（不重載、不多發 API）。
 * - 程式化 `router.push` 或瀏覽器上一頁／下一頁跨過邊界時，兜底重新載入一次。
 */

/**
 * 只有 PoE 2 的官方網域：市集頁是 `/trade/search/poe2/...`、API 是 `/api/trade/...`，
 * 且整站為單一 SPA。集中定義於此（無額外相依），讓 `trade-route-entry` 維持極小體積並由 `utils/trade-realms.ts` 共用。
 */
export const POE2_ONLY_WILDCARD_DOMAINS: readonly string[] = ['pathofexile2.com'];
export const POE2_ONLY_EXACT_HOSTS: readonly string[] = ['poe2.kakaogames.com'];

/** `pathofexile2.com` 的語系路徑前綴（對齊官網 Vue Router `/:lang(...)`） */
export const POE2_LOCALE_PATH_PREFIXES = [
  'en',
  'br',
  'ru',
  'th',
  'de',
  'fr',
  'es',
  'jp',
  'tr',
  'kr',
] as const;

export type Poe2LocalePathPrefix = (typeof POE2_LOCALE_PATH_PREFIXES)[number];

const POE2_LOCALE_PREFIX_SET: ReadonlySet<string> = new Set(POE2_LOCALE_PATH_PREFIXES);

export function isPoe2LocalePathPrefix(
  segment: string | undefined,
): segment is Poe2LocalePathPrefix {
  return !!segment && POE2_LOCALE_PREFIX_SET.has(segment.toLowerCase());
}

/**
 * 拆出 `pathofexile2.com` 可選的首段語系前綴（如 `/br/trade/search/poe2` → `br` + `/trade/search/poe2`）。
 * 雙斜線 `//br/trade` 不視為合法首段前綴，與 manifest match pattern 對齊。
 */
export function splitPoe2LocalePrefix(pathname: string): {
  localePrefix?: Poe2LocalePathPrefix;
  tradePathname: string;
} {
  if (!pathname.startsWith('/')) return { tradePathname: pathname };
  const first = pathname.split('/')[1]?.toLowerCase();
  if (!isPoe2LocalePathPrefix(first)) return { tradePathname: pathname };
  return {
    localePrefix: first,
    tradePathname: pathname.slice(first.length + 1) || '/',
  };
}

/** PoE 2 專屬 SPA 網域的整站 match pattern，供非市集頁監看跨入市集邊界 */
export const POE2_SPA_SITE_MATCH_PATTERNS: readonly string[] = [
  ...POE2_ONLY_WILDCARD_DOMAINS.map((domain) => `*://*.${domain}/*`),
  ...POE2_ONLY_EXACT_HOSTS.map((host) => `*://${host}/*`),
];

function buildTradeExcludePatterns(hostPattern: string, includeLocalePrefixes: boolean): string[] {
  return [
    `*://${hostPattern}/trade`,
    `*://${hostPattern}/trade/*`,
    `*://${hostPattern}/trade?*`,
    `*://${hostPattern}/trade2`,
    `*://${hostPattern}/trade2/*`,
    `*://${hostPattern}/trade2?*`,
    ...(includeLocalePrefixes
      ? POE2_LOCALE_PATH_PREFIXES.flatMap((lang) => [
          `*://${hostPattern}/${lang}/trade`,
          `*://${hostPattern}/${lang}/trade/*`,
          `*://${hostPattern}/${lang}/trade?*`,
        ])
      : []),
  ];
}

/** PoE 2 專屬 SPA 網域的市集路徑排除清單（含 `/trade`、`/trade2` 與 `/:lang/trade`，不誤排 `/tradehouse`） */
export const POE2_SPA_TRADE_EXCLUDE_PATTERNS: readonly string[] = [
  ...POE2_ONLY_WILDCARD_DOMAINS.flatMap((domain) => buildTradeExcludePatterns(`*.${domain}`, true)),
  ...POE2_ONLY_EXACT_HOSTS.flatMap((host) => buildTradeExcludePatterns(host, false)),
];

/** 市集頁路徑：首段（或可選 `/:lang` 前綴之後）為 `/trade`、`/trade2` 與其下的路由，不誤判 `//trade` */
export function isTradePagePath(pathname: string): boolean {
  const { tradePathname } = splitPoe2LocalePrefix(pathname);
  const first = tradePathname.split('/')[1]?.toLowerCase();
  return first === 'trade' || first === 'trade2';
}

/** 沒有 Navigation API 的瀏覽器（Firefox）改用輪詢偵測程式化網址變化 */
const POLL_INTERVAL_MS = 500;

interface NavigationLike {
  addEventListener(type: 'currententrychange', listener: () => void): void;
  removeEventListener(type: 'currententrychange', listener: () => void): void;
}

export interface TradeRouteBoundaryOptions {
  /** 這個腳本是在市集頁（true）還是官網其他頁（false）載入的 */
  insideTrade: boolean;
  win?: Window & { navigation?: NavigationLike };
  /** 額外的網址變化通知（市集頁有主世界轉來的 `pushState`／`replaceState` 事件） */
  subscribe?: (onChange: () => void) => () => void;
  reload?: () => void;
}

function isUnmodifiedPrimaryClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function tradeRouteLocale(pathname: string): Poe2LocalePathPrefix {
  return splitPoe2LocalePrefix(pathname).localePrefix ?? 'en';
}

function crossesTradeBoundary(
  nextPathname: string,
  insideTrade: boolean,
  initialLocale: Poe2LocalePathPrefix,
): boolean {
  const nextInside = isTradePagePath(nextPathname);
  if (nextInside !== insideTrade) return true;
  // 市集內切換語系前綴（如 `/trade` ↔ `/br/trade`）時，`market-translation*.content.ts`
  // 與頁面語系快取需靠整頁導航／重載重新初始化。
  return insideTrade && tradeRouteLocale(nextPathname) !== initialLocale;
}

function isCrossBoundaryAnchorClick(
  event: MouseEvent,
  win: Window,
  insideTrade: boolean,
  initialLocale: Poe2LocalePathPrefix,
): boolean {
  if (!isUnmodifiedPrimaryClick(event)) return false;
  const rawTarget = event.target as (Element & { parentElement?: Element | null }) | null;
  const targetEl =
    rawTarget && typeof rawTarget.closest === 'function'
      ? rawTarget
      : (rawTarget?.parentElement ?? null);
  const anchor = targetEl?.closest('a[href]');
  if (!anchor || anchor.hasAttribute('download')) return false;

  const linkTarget = anchor.getAttribute('target');
  if (linkTarget && linkTarget.toLowerCase() !== '_self') return false;

  const rawHref = anchor.getAttribute('href');
  if (!rawHref || rawHref.startsWith('#')) return false;

  let resolved: URL;
  try {
    resolved = new URL(rawHref, win.location.href);
  } catch {
    return false;
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return false;
  if (resolved.origin !== win.location.origin) return false;
  return crossesTradeBoundary(resolved.pathname, insideTrade, initialLocale);
}

/** 網址跨過市集邊界（或市集內切換語系前綴）時切為原生導航或重新載入一次；回傳停止監看的函式 */
export function watchTradeRouteBoundary(options: TradeRouteBoundaryOptions): () => void {
  const win = options.win ?? window;
  // 若初始路徑本身就與宣告側不符（例如 match pattern 區分大小寫或比對到 `/tradehouse`），
  // 直接退出，避免啟動後立刻觸發無限重載迴圈。
  if (isTradePagePath(win.location.pathname) !== options.insideTrade) {
    return () => {};
  }

  const initialLocale = tradeRouteLocale(win.location.pathname);
  const reload =
    options.reload ??
    (() => {
      win.stop?.();
      win.location.reload();
    });
  const cleanups: Array<() => void> = [];
  let reloading = false;

  const check = () => {
    if (
      reloading ||
      !crossesTradeBoundary(win.location.pathname, options.insideTrade, initialLocale)
    )
      return;
    reloading = true;
    stop();
    reload();
  };
  const stop = () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };

  // 在 document capture 階段攔截跨邊界的 `<a>` 點擊並僅呼叫 stopPropagation（不呼叫
  // stopImmediatePropagation／preventDefault）：既阻斷下方 `<a>` 上的官網 SPA 路由接管，
  // 又讓同掛在 document capture 的線上搜尋主控台防誤點守衛（live-search-console-host-guard）
  // 仍能執行 preventDefault() 取消導航。
  const onClick = (event: MouseEvent) => {
    if (reloading || !isCrossBoundaryAnchorClick(event, win, options.insideTrade, initialLocale)) {
      return;
    }
    event.stopPropagation();
  };
  win.document?.addEventListener('click', onClick, true);
  cleanups.push(() => win.document?.removeEventListener('click', onClick, true));

  win.addEventListener('popstate', check);
  cleanups.push(() => win.removeEventListener('popstate', check));
  const navigation = win.navigation;
  if (navigation) {
    navigation.addEventListener('currententrychange', check);
    cleanups.push(() => navigation.removeEventListener('currententrychange', check));
  } else {
    const timer = win.setInterval(check, POLL_INTERVAL_MS);
    cleanups.push(() => win.clearInterval(timer));
  }
  if (options.subscribe) cleanups.push(options.subscribe(check));
  return stop;
}
