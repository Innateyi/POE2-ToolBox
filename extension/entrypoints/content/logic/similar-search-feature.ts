/**
 * 在市集頁（一般搜尋頁與線上搜尋主控台）接上找相似（ADR-0020）：
 * 結果列的「相似」按鈕 → 工作階段 → 面板與列標記。
 * 搜尋由頁面端以使用者自己的登入送出；每一批結果經 Cross-World RPC 交給官方 store 顯示。
 */
import type { TradePageRole } from '@/utils/live-search-contract';
import type { Preferences } from '@/utils/preferences';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { listenPoeEvent } from '@/utils/event-contracts';
import { provideSimilarSearchEntry } from '@/utils/similar-search-entry';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradeResultCache } from '@/utils/trade-result-cache';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import type { ResultEnhancementPipeline } from './result-enhancement-pipeline';
import { createChromeSimilarHost } from './similar-search-chrome-host';
import {
  mountSimilarSearchPanelHost,
  type SimilarPanelAppearance,
} from './similar-search-panel-host';
import { SimilarSearchSession } from './similar-search-session';
import type { SimilarPanelAnchor } from './similar-search-session-state';

export interface InstallSimilarSearchInput {
  ctx: unknown;
  version: PoeVersion;
  pageRole?: TradePageRole;
  pipeline: Pick<ResultEnhancementPipeline, 'setSimilarSearchOpener' | 'setSimilarMarksView'>;
  cache: TradeResultCache;
  preferences: {
    read(): Readonly<Preferences>;
    subscribe(listener: (snapshot: Readonly<Preferences>) => void): () => void;
    update?: (patch: Partial<Preferences>) => unknown;
  };
  getLeague(): string | undefined;
  loadRates?: (league: string) => Promise<CurrencyRateSnapshot | undefined>;
  isPriceConversionSupported?: () => boolean;
}

const appearanceOf = (snapshot: Readonly<Preferences>): SimilarPanelAppearance => ({
  theme: snapshot.theme,
  themeCustomOverrides: snapshot.themeCustomOverrides,
  fontSizeScale: snapshot.fontSizeScale,
  densityScale: snapshot.densityScale,
  sidebarPosition: snapshot.sidebarPosition,
});

function anchorOf(element: Element): SimilarPanelAnchor {
  const { top, left, bottom, right } = element.getBoundingClientRect();
  return { top, left, bottom, right };
}

/** 官方結果列上可點擊排序的欄位；點下去官方會帶新的 sort 重新搜尋 */
const OFFICIAL_SORT_FIELD_SELECTOR = `${TRADE_RESULTS_SELECTOR} .row .s[data-field]`;

/**
 * 顯示找相似批次時攔下官方排序欄位的點擊（document capture 階段，早於官方 Vue handler），
 * 避免官方重新搜尋取代合成批次，改交給 `onSort` 在本地排序。官方本身略過連結上的點擊，這裡也一樣。
 */
export function installSimilarSortClickInterceptor(
  doc: Document,
  options: { isActive(): boolean; onSort(field: string): void },
): () => void {
  const handler = (event: MouseEvent) => {
    if (!options.isActive()) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('a')) return;
    const field = target.closest(OFFICIAL_SORT_FIELD_SELECTOR)?.getAttribute('data-field');
    if (!field) return;
    event.preventDefault();
    event.stopPropagation();
    options.onSort(field);
  };
  doc.addEventListener('click', handler, true);
  return () => doc.removeEventListener('click', handler, true);
}

export function installSimilarSearch(input: InstallSimilarSearchInput): () => void {
  const { version, pipeline, preferences } = input;
  const { host, dispose: disposeHost } = createChromeSimilarHost(input);
  const session = new SimilarSearchSession(host);
  // 結果列標記沿用面板的共用詞綴翻譯（ADR-0011），讓 Craft Plan 提示與面板同語系
  const syncMarks = () => {
    const view = session.activeView();
    pipeline.setSimilarMarksView(
      view ? { ...view, translateLine: (line: string) => panel.translateLine(line) } : undefined,
    );
  };
  const panel = mountSimilarSearchPanelHost({
    ctx: input.ctx,
    version,
    session,
    onTranslatorChange: syncMarks,
  });
  panel.syncAppearance(appearanceOf(preferences.read()));

  const stopPreferences = preferences.subscribe((snapshot) =>
    panel.syncAppearance(appearanceOf(snapshot)),
  );
  const stopMarks = session.subscribe(syncMarks);
  const stopOfficialSearch = listenPoeEvent('poexd-search-triggered', () => {
    void session.handleOfficialSearch();
  });
  const stopRemoved = listenPoeEvent('poexd-similar-search-removed', (payload) => {
    if (payload && typeof payload.localId === 'string')
      session.handleSimilarSearchRemoved(payload.localId);
  });
  const stopSortClicks = installSimilarSortClickInterceptor(document, {
    isActive: () => session.activeView() !== undefined,
    onSort: (field) => void session.sortActiveByField(field),
  });
  pipeline.setSimilarSearchOpener((resultId, row) => {
    void session.open(resultId, anchorOf(row));
  });
  // 釘選物品與結果看板的入口（一般搜尋頁與線上搜尋主控台皆提供）：面板貼齊側邊欄外側
  const stopEntry = provideSimilarSearchEntry({
    version,
    open: (item, anchor, options) =>
      void session.openItem(item, { ...anchorOf(anchor), placement: 'sidebar' }, options?.league),
  });

  return () => {
    stopEntry();
    stopSortClicks();
    pipeline.setSimilarSearchOpener(undefined);
    pipeline.setSimilarMarksView(undefined);
    stopOfficialSearch();
    stopRemoved();
    stopMarks();
    stopPreferences();
    void session.close();
    session.dispose();
    disposeHost();
    panel.dispose();
  };
}
