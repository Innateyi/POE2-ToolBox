/**
 * 釘選物品 pane 的狀態與動作。清單來自 `chrome.storage.local`（background 寫入），
 * 每件物品的暫時狀態（已售出、被搶先）只存在這個 pane 的記憶體。
 */
import { computed, onMounted, onUnmounted, readonly, ref, shallowRef } from 'vue';
import { useCurrencyRates } from '@/components/sidebar/composables/useCurrencyRates';
import { createPobItemExporter, type PobItemExporter } from '@/utils/pob-item-export';
import { LiveSearchFetchRateGate } from '@/entrypoints/content/logic/live-search-fetch-rate-gate';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { getActiveUiLocale, t, type I18nKey } from '@/utils/i18n';
import { translateTradeApiMessage } from '@/utils/trade-toast-translation';
import {
  buildPinnedItemSourceUrl,
  isSameRealm,
  travelToHideout,
  type HideoutTravelOutcome,
} from '@/utils/pinned-item-actions';
import { createPinnedItemClient } from '@/utils/pinned-item-client';
import {
  applyPinnedOrder,
  isSameLeague,
  PINNED_ITEM_LIMIT,
  type PinnedItemSnapshot,
} from '@/utils/pinned-items';
import { isPobExportableItem } from '@/utils/pob-item-text';
import { getPreferences } from '@/utils/preferences';
import type { ConversionCurrency } from '@/utils/price-comparison';
import { getPoeVersion, getTradeLeague } from '@/utils/trade-context';
import { getTradeResultCache } from '@/utils/trade-result-cache';

export type PinnedItemTransientState =
  | 'sold'
  | 'in-demand'
  | 'teleporting'
  | 'refreshing'
  | 'traveling';

let fetchGate: LiveSearchFetchRateGate | undefined;
let whisperGate: LiveSearchFetchRateGate | undefined;

const getFetchGate = () => (fetchGate ??= new LiveSearchFetchRateGate());
// whisper 會讓遊戲內角色傳送：被限速時不自動重送
const getWhisperGate = () =>
  (whisperGate ??= new LiveSearchFetchRateGate({ maxRateLimitRetries: 0 }));

const notify = (message: string, tone: 'success' | 'error') =>
  dispatchPoeEvent('poexd-toast', { message, tone });

const TRAVEL_MESSAGES: Record<HideoutTravelOutcome['status'], I18nKey> = {
  teleporting: 'pinnedItem.travel.teleporting',
  'in-demand': 'pinnedItem.travel.inDemand',
  sold: 'pinnedItem.travel.sold',
  'refresh-required': 'pinnedItem.travel.refreshRequired',
  'realm-mismatch': 'pinnedItem.realmMismatch',
  error: 'pinnedItem.travel.failed',
};

export function usePinnedItems() {
  const version = getPoeVersion();
  const client = createPinnedItemClient(version);
  const items = shallowRef<PinnedItemSnapshot[]>([]);
  const showAllLeagues = shallowRef(false);
  const states = ref<Record<string, PinnedItemTransientState>>({});
  const currentLeague = shallowRef<string | undefined>(getTradeLeague());
  const currentOrigin = window.location.origin;
  const enablePriceComparison = shallowRef(true);
  const priceConversionCurrency = shallowRef<ConversionCurrency>('auto');
  const { rates: currencyRates, ensureRates: ensureCurrencyRates } = useCurrencyRates({
    version,
    resolveLeague: () => currentLeague.value,
  });
  let pobExporter: PobItemExporter | undefined;
  let unsubscribe: (() => void) | undefined;
  let unsubscribePrefs: (() => void) | undefined;
  let stopRouteListener: (() => void) | undefined;
  let listVersion = 0;
  let disposed = false;

  const syncCurrentLeague = () => {
    currentLeague.value = getTradeLeague();
  };

  const visibleItems = computed(() => {
    const league = currentLeague.value;
    return showAllLeagues.value || !league
      ? items.value
      : items.value.filter((item) => isSameLeague(item.league, league));
  });
  const hiddenCount = computed(() => items.value.length - visibleItems.value.length);
  const isSold = (item: PinnedItemSnapshot) =>
    item.sold === true || states.value[item.id] === 'sold';
  const soldVisibleCount = computed(() => visibleItems.value.filter(isSold).length);

  const setState = (id: string, state: PinnedItemTransientState | undefined) => {
    const { [id]: _removed, ...rest } = states.value;
    states.value = state ? { ...rest, [id]: state } : rest;
  };

  /** 儲存層更新後同步清除已不存在或已被重新釘選覆寫的暫態 sold 狀態 */
  const reconcileSoldStates = (next: readonly PinnedItemSnapshot[]) => {
    const persistedSoldIds = new Set(next.filter((entry) => entry.sold === true).map((e) => e.id));
    let changed = false;
    const updated: Record<string, PinnedItemTransientState> = {};
    for (const [id, state] of Object.entries(states.value)) {
      if (state === 'sold' && !persistedSoldIds.has(id)) {
        changed = true;
        continue;
      }
      updated[id] = state;
    }
    if (changed) states.value = updated;
  };

  onMounted(() => {
    syncCurrentLeague();
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', syncCurrentLeague);
      stopRouteListener = listenPoeEvent('poexd-history-changed', syncCurrentLeague);
    }
    void getPreferences(version).then((outcome) => {
      if (disposed || !outcome.ok) return;
      unsubscribePrefs = outcome.value.subscribe((snapshot) => {
        if (disposed) return;
        enablePriceComparison.value = snapshot.enablePriceComparison;
        priceConversionCurrency.value = snapshot.priceConversionCurrency;
      });
    });
    unsubscribe = client.subscribe((next) => {
      if (disposed) return;
      listVersion += 1;
      items.value = next;
      reconcileSoldStates(next);
    });
    const initialListVersion = listVersion;
    void client
      .list()
      .then((next) => {
        if (disposed || listVersion !== initialListVersion) return;
        items.value = next;
        reconcileSoldStates(next);
      })
      .catch((error: unknown) => {
        if (!disposed) console.warn('[PoeXD] 讀取釘選清單失敗:', error);
      });
  });
  onUnmounted(() => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', syncCurrentLeague);
    }
    stopRouteListener?.();
    stopRouteListener = undefined;
    unsubscribe?.();
    unsubscribePrefs?.();
  });

  const sameRealm = (item: PinnedItemSnapshot) => isSameRealm(item, currentOrigin);
  const canCopyPob = (item: PinnedItemSnapshot) => isPobExportableItem(item.item);
  const sourceUrl = (item: PinnedItemSnapshot) => buildPinnedItemSourceUrl(item);

  async function copyWhisper(item: PinnedItemSnapshot) {
    if (disposed || !item.listing.whisper) return;
    if (!sameRealm(item)) {
      notify(t('pinnedItem.realmMismatch'), 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(item.listing.whisper);
      if (!disposed) notify(t('pinnedItem.toast.whisperCopied'), 'success');
    } catch {
      if (!disposed) notify(t('pinnedItem.toast.copyFailed'), 'error');
    }
  }

  async function travel(item: PinnedItemSnapshot) {
    if (disposed || isSold(item)) return;
    const current = states.value[item.id];
    if (current === 'refreshing' || current === 'traveling') return;
    const continueInDemand = current === 'in-demand';
    const cache = getTradeResultCache();
    const outcome = await travelToHideout(
      item,
      {
        currentOrigin,
        getCachedListing: (id) => cache.get(id)?.listing,
        rememberResult: (raw, sourceSearchId) =>
          cache.ingestResult(raw, { sourceSearchId, league: item.league }),
        fetchGate: getFetchGate(),
        whisperGate: getWhisperGate(),
      },
      {
        continueInDemand,
        onPhaseChange: (phase) => {
          if (!disposed) setState(item.id, phase);
        },
      },
    );
    if (disposed) return;
    const nextState: PinnedItemTransientState | undefined =
      outcome.status === 'sold' ||
      outcome.status === 'in-demand' ||
      outcome.status === 'teleporting'
        ? outcome.status
        : undefined;
    setState(item.id, nextState);
    if (outcome.status === 'sold') {
      listVersion += 1;
      items.value = items.value.map((entry) =>
        entry.id === item.id ? { ...entry, sold: true } : entry,
      );
      void client.markSold(item.id);
    }
    const message = t(TRAVEL_MESSAGES[outcome.status]);
    const uiLocale = getActiveUiLocale();
    const detail =
      outcome.status === 'error'
        ? uiLocale === 'en'
          ? outcome.message
          : translateTradeApiMessage(outcome.message, uiLocale)
        : '';
    // 錯誤訊息只帶官方回應的說明文字（並套用共用中文化），不含 token
    notify(
      outcome.status === 'error' ? `${message} ${detail}` : message,
      outcome.status === 'teleporting' ? 'success' : 'error',
    );
  }

  async function copyPob(item: PinnedItemSnapshot) {
    if (disposed) return;
    pobExporter ??= createPobItemExporter(version);
    await pobExporter.copyItem(item.item, item.locale);
  }

  function openSource(item: PinnedItemSnapshot) {
    const url = sourceUrl(item);
    if (url) window.open(url, '_blank', 'noopener');
  }

  async function unpin(item: PinnedItemSnapshot) {
    if (disposed) return;
    const outcome = await client.unpin(item.id);
    if (!disposed && !outcome.ok) notify(t('pinnedItem.toast.failed'), 'error');
  }

  /** 拖曳排序：先在畫面上套用新順序，再交給背景寫入；失敗時提示並讀回儲存的順序 */
  async function reorder(ids: readonly string[]) {
    if (disposed) return;
    const reorderVersion = ++listVersion;
    items.value = applyPinnedOrder(items.value, ids);
    const outcome = await client.reorder(ids).catch(() => undefined);
    if (disposed || outcome?.ok) return;
    notify(t('pinnedItem.toast.failed'), 'error');
    const fallback = await client.list().catch(() => undefined);
    if (disposed || listVersion !== reorderVersion || !fallback) return;
    items.value = fallback;
    reconcileSoldStates(fallback);
  }

  const resolveTargetLeague = () =>
    showAllLeagues.value || !currentLeague.value ? undefined : currentLeague.value;

  async function clearVisible() {
    if (disposed) return;
    const count = visibleItems.value.length;
    if (count === 0) return;
    const league = resolveTargetLeague();
    const message = league
      ? t('pinnedItem.dialog.clearLeagueConfirm', { count, league })
      : t('pinnedItem.dialog.clearAllConfirm', { count });
    const title = league ? t('pinnedItem.clearLeague') : t('pinnedItem.clearAll');
    const confirm = (window as { poexdConfirm?: (msg: string, title?: string) => Promise<boolean> })
      .poexdConfirm;
    const confirmed = confirm
      ? await confirm(message, title)
      : typeof window.confirm === 'function'
        ? window.confirm(message)
        : false;
    if (disposed || !confirmed) return;
    const outcome = await client.clear(league);
    if (!disposed && !outcome.ok) notify(t('pinnedItem.toast.failed'), 'error');
  }

  async function clearSold() {
    if (disposed) return;
    const outcome = await client.clearSold(resolveTargetLeague());
    if (!disposed && !outcome.ok) notify(t('pinnedItem.toast.failed'), 'error');
  }

  return {
    version,
    items,
    visibleItems,
    hiddenCount,
    soldVisibleCount,
    showAllLeagues,
    states,
    currencyRates,
    enablePriceComparison,
    priceConversionCurrency,
    ensureCurrencyRates,
    currentLeague: readonly(currentLeague),
    limit: PINNED_ITEM_LIMIT,
    isSold,
    sameRealm,
    canCopyPob,
    sourceUrl,
    copyWhisper,
    travel,
    copyPob,
    openSource,
    unpin,
    reorder,
    clearVisible,
    clearSold,
  };
}
