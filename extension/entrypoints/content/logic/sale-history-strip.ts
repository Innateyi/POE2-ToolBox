/**
 * 官方「交易紀錄」頁頂端的 Market Analytics 狀態列（ADR-0025）：
 * 顯示這個聯盟已封存的售出筆數與上次同步時間，提供「立即同步」與「開啟市集統計」。
 * 放在 shadow root 內，不受官方樣式影響也不影響官方版面。
 */
import { describeSyncOutcome, formatTime } from '@/components/market-analytics/format';
import { t } from '@/utils/i18n';
import type { SalePartition } from '@/utils/market-analytics/sale-record';
import { OFFICIAL_TRADE_NAV_CHILD_SELECTOR } from '@/utils/trade-navigation-selectors';
import type {
  SaleLedgerStatus,
  SaleSyncOutcome,
  SaleSyncTarget,
} from '@/utils/market-analytics/sale-ledger-coordinator';
import { appendShadowHostStyle } from './shadow-host-style';
import { queryTradeRoot } from '@/utils/trade-page-dom';
import { splitPoe2LocalePrefix } from '@/utils/trade-route-boundary';

const HISTORY_PATH = /^\/trade2?\/history(?:\/|$)/;
const HOST_ATTR = 'data-poexd-sale-strip';
const PATH_CHECK_MS = 2000;

export function isTradeHistoryPath(pathname: string): boolean {
  return HISTORY_PATH.test(splitPoe2LocalePrefix(pathname).tradePathname);
}

export interface SaleHistoryStripDeps {
  readonly doc: Document;
  readonly pathname: () => string;
  readonly loadStatus: (partition: SalePartition) => Promise<SaleLedgerStatus>;
  readonly syncNow: (target: SaleSyncTarget) => Promise<SaleSyncOutcome>;
  readonly openPage: () => Promise<unknown>;
  readonly onChange: (listener: () => void) => () => void;
  /** 頁內 SPA 路由變化時立即通知（缺省時退回定時檢查路徑） */
  readonly onRouteChange?: (listener: () => void) => () => void;
}

// 顏色一律用 oklch()（主題契約不允許原始 hex 色碼）
const STRIP_STYLES = `
  :host { all: initial !important; display: block !important; }
  .strip {
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    margin: 6px 0; padding: 8px 12px;
    border: 1px solid oklch(0.52 0.04 76);
    background: oklch(0.245 0.006 250 / 0.96);
    color: oklch(0.92 0.03 82);
    font: 13px/1.4 system-ui, sans-serif;
  }
  .meta { color: oklch(0.72 0.02 82); font-variant-numeric: tabular-nums; }
  .note { color: oklch(0.8 0.08 82); }
  .note[data-tone='error'] { color: oklch(0.72 0.16 28); }
  .actions { margin-left: auto; display: flex; gap: 8px; }
  button {
    font: inherit; cursor: pointer; padding: 3px 10px;
    border: 1px solid oklch(0.52 0.04 76);
    background: oklch(0.3 0.01 250); color: inherit;
  }
  button:hover:not(:disabled) { background: oklch(0.36 0.02 250); }
  button:disabled { cursor: default; opacity: 0.6; }
`;

export function createSaleHistoryStrip(deps: SaleHistoryStripDeps) {
  let partition: SalePartition | null = null;
  let host: HTMLElement | null = null;
  let parts: {
    summary: HTMLElement;
    meta: HTMLElement;
    note: HTMLElement;
    sync: HTMLButtonElement;
  } | null = null;
  let pathTimer: ReturnType<typeof setInterval> | undefined;
  let syncing = false;
  /** 只套用最後一次讀取的結果，避免慢回應蓋掉新狀態 */
  let renderToken = 0;

  const unmount = () => {
    host?.remove();
    host = null;
    parts = null;
    if (pathTimer !== undefined) clearInterval(pathTimer);
    pathTimer = undefined;
  };

  const mount = () => {
    if (host?.isConnected && parts) return parts;
    const doc = deps.doc;
    host = doc.createElement('div');
    host.setAttribute(HOST_ATTR, '');
    const shadow = host.attachShadow({ mode: 'open' });
    appendShadowHostStyle(shadow, STRIP_STYLES);
    const strip = doc.createElement('div');
    strip.className = 'strip';
    strip.setAttribute('role', 'status');
    const summary = doc.createElement('span');
    const meta = doc.createElement('span');
    meta.className = 'meta';
    const note = doc.createElement('span');
    note.className = 'note';
    const actions = doc.createElement('span');
    actions.className = 'actions';
    const sync = doc.createElement('button');
    sync.type = 'button';
    sync.setAttribute('data-sale-strip-sync', '');
    sync.addEventListener('click', () => void runSync());
    const open = doc.createElement('button');
    open.type = 'button';
    open.setAttribute('data-sale-strip-open', '');
    open.textContent = t('marketAnalytics.strip.open');
    open.addEventListener('click', () => {
      void deps.openPage().catch((error: unknown) => {
        console.warn('[MarketAnalytics] 無法開啟市集統計:', error);
      });
    });
    actions.append(sync, open);
    strip.append(summary, meta, note, actions);
    shadow.appendChild(strip);
    // 放在官方頂部選單下方：放在最上面會壓到官方置中的 logo
    const navigation = doc.querySelector(OFFICIAL_TRADE_NAV_CHILD_SELECTOR);
    if (navigation) navigation.after(host);
    else (queryTradeRoot(doc) ?? doc.body).prepend(host);
    parts = { summary, meta, note, sync };
    if (!deps.onRouteChange) {
      pathTimer = setInterval(() => {
        if (!isTradeHistoryPath(deps.pathname())) unmount();
      }, PATH_CHECK_MS);
    }
    return parts;
  };

  const setNote = (message: string, tone: string) => {
    if (!parts) return;
    parts.note.textContent = message;
    parts.note.dataset.tone = tone;
  };

  const renderSync = () => {
    if (!parts) return;
    parts.sync.disabled = syncing;
    parts.sync.textContent = syncing
      ? t('marketAnalytics.sync.syncing')
      : t('marketAnalytics.sync.now');
  };

  const refresh = async () => {
    const target = partition;
    if (!target || !isTradeHistoryPath(deps.pathname())) {
      unmount();
      return;
    }
    const token = ++renderToken;
    let status: SaleLedgerStatus;
    try {
      status = await deps.loadStatus(target);
    } catch (error) {
      console.warn('[MarketAnalytics] 無法讀取售出紀錄狀態:', error);
      return;
    }
    if (!isTradeHistoryPath(deps.pathname())) {
      unmount();
      return;
    }
    if (token !== renderToken || target !== partition) return;
    const view = mount();
    view.summary.textContent = t('marketAnalytics.strip.archived', { count: status.count });
    view.meta.textContent = status.lastSyncAt
      ? t('marketAnalytics.sync.lastSync', { time: formatTime(status.lastSyncAt) })
      : t('marketAnalytics.sync.never');
    renderSync();
  };

  const runSync = async () => {
    const target = partition;
    if (!target || syncing) return;
    syncing = true;
    renderSync();
    try {
      const outcome = await deps.syncNow({
        gameVersion: target.gameVersion,
        realm: target.realm,
        league: target.league,
      });
      const { message, tone } = describeSyncOutcome(outcome);
      setNote(message, tone);
    } catch (error) {
      console.warn('[MarketAnalytics] 立即同步失敗:', error);
      setNote(t('marketAnalytics.sync.result.http', { status: 0 }), 'error');
    } finally {
      syncing = false;
      renderSync();
    }
    await refresh();
  };

  const stopChange = deps.onChange(() => void refresh());
  const stopRouteChange = deps.onRouteChange?.(() => {
    if (!isTradeHistoryPath(deps.pathname())) {
      renderToken += 1;
      unmount();
      return;
    }
    if (partition && !host?.isConnected) void refresh();
  });

  return {
    /** history 回應帶出聯盟後呼叫；同一分割重複呼叫只會重新整理 */
    async show(next: SalePartition) {
      partition = next;
      await refresh();
    },
    destroy() {
      stopChange();
      stopRouteChange?.();
      partition = null;
      unmount();
    },
  };
}
