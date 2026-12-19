<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import { RefreshCw, Settings, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TooltipProvider } from '@/components/ui/tooltip';
import { provideSaleCurrency } from '@/components/market-analytics/currency-context';
import LedgerSettingsDrawer from '@/components/market-analytics/LedgerSettingsDrawer.vue';
import ItemDetailView from '@/components/market-analytics/item-detail/ItemDetailView.vue';
import SalesFilterBar from '@/components/market-analytics/SalesFilterBar.vue';
import SalesKpiRow from '@/components/market-analytics/SalesKpiRow.vue';
import SalesRanking from '@/components/market-analytics/SalesRanking.vue';
import SalesTable from '@/components/market-analytics/SalesTable.vue';
import SalesTrendChart from '@/components/market-analytics/SalesTrendChart.vue';
import SyncQuotaStatus from '@/components/market-analytics/SyncQuotaStatus.vue';
import { describeSyncQuota } from '@/components/market-analytics/sync-quota';
import { createChromeSalesHost } from '@/components/market-analytics/sales-workspace/chrome-host';
import { createSaleModAnalyzer } from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { parseFocusHash } from '@/utils/market-analytics/page-focus';
import { useLedgerManagement } from '@/components/market-analytics/useLedgerManagement';
import { accountLabel, formatSyncQuota } from '@/components/market-analytics/format';
import { getActiveDisplayLocaleRef, t } from '@/utils/i18n';
import { loadExtensionJson } from '@/utils/extension-json-cache';
import { loadCurrencyNames } from '@/utils/market-analytics/sale-text-localizer';

const { host, toasts } = createChromeSalesHost();
const workspace = createSalesAnalyticsWorkspace(host, {
  analyzer: createSaleModAnalyzer(loadExtensionJson),
});
const ledger = useLedgerManagement(workspace, host);

const loadError = shallowRef<string | null>(null);
const settingsOpen = shallowRef(false);

// 通貨圖示依遊戲版本；其他通貨的譯名來自官方 trade-static
const gameVersion = computed(() => workspace.source.value?.gameVersion ?? 'poe1');
const currencyNames = shallowRef<Readonly<Record<string, string>>>({});
const displayLocale = getActiveDisplayLocaleRef();
watch(
  [gameVersion, displayLocale],
  async ([version, locale]) => {
    try {
      const names = await loadCurrencyNames(loadExtensionJson, { version, locale });
      if (version === gameVersion.value && locale === displayLocale.value)
        currencyNames.value = names;
    } catch (error) {
      console.warn('[MarketAnalytics] 無法載入通貨譯名，改顯示通貨代碼:', error);
      currencyNames.value = {};
    }
  },
  { immediate: true },
);
provideSaleCurrency({
  version: gameVersion,
  localizedName: (code) => currencyNames.value[code],
});

/**
 * 內容區的狀態：載入中 → 這個聯盟沒有紀錄 → 這段日期沒有成交 → 有資料。
 * 只有「有資料」才顯示關鍵數字、營收圖與表格；其他狀態只留一句說明，不放一排空白的 0。
 */
const phase = computed(() => {
  if (workspace.isLoading.value && workspace.records.value.length === 0) return 'loading';
  if (workspace.records.value.length === 0) return 'no-records';
  if (workspace.kpis.value.count === 0) return 'empty-range';
  return 'ready';
});
const emptyMessage = computed(() =>
  workspace.sourceOptions.value.length === 0
    ? t('marketAnalytics.partition.empty')
    : t('marketAnalytics.league.empty'),
);
const syncBlockedMessage = computed(() => {
  const state = workspace.syncability.value;
  if (state.ok) return undefined;
  return state.reason === 'account-mismatch'
    ? t('marketAnalytics.sync.accountMismatch', { account: accountLabel(state.openAccount) })
    : t('marketAnalytics.sync.viewOnly');
});
const noRecordsMessage = computed(() =>
  workspace.canSync.value
    ? t('marketAnalytics.partition.noRecords')
    : (syncBlockedMessage.value ?? t('marketAnalytics.sync.viewOnly')),
);
const onGranularity = (value: unknown) => {
  if (value === 'day' || value === 'week') workspace.setGranularity(value);
};

// 進入詳細檢視時捲到頂端（總覽的關鍵數字與營收圖會收起來），返回時回到原本看到的位置
let overviewScroll = 0;
watch(
  () => workspace.targetKey.value,
  async (next, previous) => {
    if (next === previous) return;
    if (previous === null) overviewScroll = window.scrollY;
    await nextTick();
    window.scrollTo({ top: next === null ? overviewScroll : 0 });
  },
);

// 每 30 秒重算一次，讓限速解除或額度回補後按鈕與文字跟著恢復
const now = shallowRef(Date.now());
const clock = setInterval(() => {
  now.value = Date.now();
}, 30_000);
const quota = computed(() => describeSyncQuota(ledger.status.value, now.value));
// 短時間上限常常只擋幾十秒：在解除的那一刻就重算，不用等下一個 30 秒
let release: ReturnType<typeof setTimeout> | undefined;
watch(
  () => (quota.value.kind === 'throttled' || quota.value.kind === 'locked' ? quota.value.until : 0),
  (until) => {
    clearTimeout(release);
    const wait = until - Date.now();
    if (until > 0) {
      release = setTimeout(
        () => {
          now.value = Date.now();
        },
        Math.max(0, wait) + 250,
      );
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  clearInterval(clock);
  clearTimeout(release);
});
const syncButtonTitle = computed(() => {
  if (workspace.partition.value && !workspace.canSync.value) {
    return syncBlockedMessage.value;
  }
  if (!quota.value.manualAllowed) return formatSyncQuota(quota.value);
  // 看「全部帳號」時同步的是分頁上登入的帳號
  const target = workspace.syncPartition.value;
  return workspace.showsAllAccounts.value && target
    ? t('marketAnalytics.sync.accountTarget', { account: accountLabel(target.account) })
    : undefined;
});

const onFocus = () => {
  if (!loadError.value) void workspace.refreshSources().catch(() => undefined);
};

/** 從市集分頁開啟時網址帶著那個分頁的版本與聯盟；選取後清掉，同一個分頁再開一次也會重新選 */
const takeFocusFromHash = () => {
  if (!location.hash) return false;
  const focus = parseFocusHash(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  if (focus) workspace.queueFocus(focus);
  return focus !== undefined;
};
const onHashChange = () => {
  if (!takeFocusFromHash() || loadError.value) return;
  ledger.refreshAll().catch((error: unknown) => {
    console.warn('[MarketAnalytics] 依分頁切換版本與聯盟後重新讀取失敗:', error);
  });
};
onBeforeUnmount(() => {
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('hashchange', onHashChange);
});

onMounted(async () => {
  window.addEventListener('focus', onFocus);
  window.addEventListener('hashchange', onHashChange);
  takeFocusFromHash();
  try {
    await ledger.refreshAll();
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error);
  }
});
</script>

<template>
  <TooltipProvider :delay-duration="150">
    <div
      data-ma-page
      class="flex min-h-screen flex-col bg-background text-[length:var(--pxd-font-body)] text-foreground"
    >
      <header class="ma-chrome-bar border-b">
        <div
          class="mx-auto flex min-h-14 max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-6 py-2"
        >
          <div class="flex items-center gap-4">
            <h1 class="ma-heading m-0 text-[length:var(--pxd-font-heading)]">
              {{ t('marketAnalytics.title') }}
            </h1>
            <span class="h-4 w-px bg-[var(--pxd-o-divider)]" aria-hidden="true" />
            <nav class="flex items-stretch gap-1" aria-label="modules">
              <span
                data-ma-module="sales"
                aria-current="page"
                class="border-b-2 border-[var(--pxd-o-mark,var(--primary))] px-2.5 py-1.5 text-[length:var(--pxd-font-secondary)] font-medium text-[var(--pxd-o-title,var(--foreground))]"
              >
                {{ t('marketAnalytics.module.sales') }}
              </span>
              <span
                data-ma-module="price-watch"
                aria-disabled="true"
                class="border-b-2 border-transparent px-2.5 py-1.5 text-[length:var(--pxd-font-secondary)] text-muted-foreground/75"
              >
                {{ t('marketAnalytics.module.priceWatch') }}
                <span class="ml-1 text-[length:var(--pxd-font-micro)] text-muted-foreground/65">
                  {{ t('marketAnalytics.module.soon') }}
                </span>
              </span>
            </nav>
          </div>

          <div class="ml-auto flex min-w-0 items-center gap-3">
            <SyncQuotaStatus
              v-if="ledger.status.value"
              :last-sync-at="ledger.status.value.lastSyncAt"
              :quota="quota"
            />
            <Button
              size="sm"
              :disabled="!workspace.canSync.value || ledger.isSyncing.value || !quota.manualAllowed"
              :title="syncButtonTitle"
              data-ma-sync-now
              @click="ledger.syncNow()"
            >
              <RefreshCw
                class="size-3.5"
                :class="ledger.isSyncing.value ? 'animate-spin' : ''"
                aria-hidden="true"
              />
              {{
                ledger.isSyncing.value
                  ? t('marketAnalytics.sync.syncing')
                  : t('marketAnalytics.sync.now')
              }}
            </Button>
            <Button
              variant="outline"
              size="sm"
              :aria-label="t('marketAnalytics.settings.title')"
              :title="t('marketAnalytics.settings.title')"
              data-ma-settings-toggle
              @click="settingsOpen = true"
            >
              <Settings class="size-[var(--control-icon-default)]" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>

      <SalesFilterBar :workspace="workspace" />

      <LedgerSettingsDrawer v-model:open="settingsOpen" :ledger="ledger" />

      <div v-if="loadError" class="border-b border-destructive/40 bg-destructive/10">
        <p class="m-0 mx-auto max-w-[1440px] px-6 py-3 text-destructive">
          {{ t('marketAnalytics.error', { message: loadError }) }}
        </p>
      </div>

      <div
        v-if="ledger.unidentified.value"
        data-ma-unidentified
        class="border-b border-[var(--pxd-o-edge)] bg-[var(--pxd-o-selected)]"
      >
        <div class="mx-auto flex max-w-[1440px] flex-wrap items-center gap-3 px-6 py-2.5">
          <span class="text-[length:var(--pxd-font-secondary)] text-foreground">
            {{
              t('marketAnalytics.unidentified.notice', { count: ledger.unidentified.value.count })
            }}
          </span>
          <Button
            v-for="account in ledger.mergeTargets.value"
            :key="account"
            variant="outline"
            size="sm"
            @click="ledger.mergeInto(account)"
          >
            {{ t('marketAnalytics.unidentified.mergeInto', { account: accountLabel(account) }) }}
          </Button>
          <span
            v-if="ledger.mergeTargets.value.length === 0"
            class="text-[length:var(--pxd-font-caption)] text-muted-foreground"
          >
            {{ t('marketAnalytics.unidentified.noTarget') }}
          </span>
        </div>
      </div>

      <main class="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-6 py-6">
        <div
          v-if="!loadError && !workspace.isLoading.value && !workspace.partition.value"
          data-ma-empty
          class="ma-panel max-w-[680px] p-6"
        >
          <p class="m-0 leading-relaxed text-muted-foreground">
            {{ emptyMessage }}
          </p>
        </div>

        <template v-else-if="workspace.partition.value">
          <div
            v-if="phase === 'loading'"
            data-ma-loading
            class="ma-panel max-w-[480px] p-6 text-muted-foreground"
          >
            {{ t('marketAnalytics.loading') }}
          </div>
          <div
            v-else-if="phase === 'no-records'"
            data-ma-no-records
            class="ma-panel max-w-[680px] p-6"
          >
            <p class="m-0 leading-relaxed text-muted-foreground">
              {{ noRecordsMessage }}
            </p>
          </div>
          <div
            v-else-if="phase === 'empty-range'"
            data-ma-empty-range
            class="ma-panel flex max-w-[680px] flex-wrap items-center gap-4 p-6 text-muted-foreground"
          >
            <span>{{ t('marketAnalytics.range.empty') }}</span>
            <Button
              v-if="workspace.rangePreset.value !== 'all'"
              variant="outline"
              size="sm"
              data-ma-show-all
              @click="workspace.setRangePreset('all')"
            >
              {{ t('marketAnalytics.range.showAll') }}
            </Button>
          </div>

          <!-- 單一物品詳細檢視 -->
          <ItemDetailView
            v-else-if="workspace.target.value"
            class="ma-enter"
            :target="workspace.target.value"
            :detail="workspace.itemDetail.value"
            :kpis="workspace.targetKpis.value"
            :rows="workspace.detailRows.value"
            :sales="workspace.detailSales.value"
            :filters="workspace.modFilters.value"
            :focus-mod="workspace.focusMod.value"
            :focus-series="workspace.focusSeries.value"
            :focus-values="workspace.focusValues.value"
            :localizer="workspace.localizer.value"
            :day-filter="workspace.selectedDay.value"
            @close="workspace.clearComparison"
            @focus="workspace.focusOn"
            @set-filter="workspace.setModFilter"
            @clear-filters="workspace.clearModFilters"
            @clear-day="workspace.selectedDay.value = null"
            @export-csv="workspace.exportCsv"
          />

          <!-- 總覽：KPI 帶 → 雙欄分析首屏（左趨勢圖／右營收排行）→ 全寬售出明細表 -->
          <template v-else>
            <SalesKpiRow
              :kpis="workspace.kpis.value"
              :localizer="workspace.localizer.value"
              @jump="workspace.jumpToSale"
            />

            <div class="grid items-stretch gap-6 lg:grid-cols-[minmax(0,1.75fr)_minmax(340px,1fr)]">
              <section class="ma-panel flex min-w-0 flex-col" data-ma-trend>
                <header
                  class="ma-panel-header flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                >
                  <div class="flex items-center gap-2">
                    <h2 class="ma-section-title m-0 text-[length:var(--pxd-font-section-title)]">
                      {{ t('marketAnalytics.trend.title') }}
                    </h2>
                    <button
                      v-if="workspace.selectedDay.value"
                      type="button"
                      data-active="true"
                      class="ma-chip inline-flex h-6 cursor-pointer items-center gap-1 px-2 text-[length:var(--pxd-font-micro)] tabular-nums"
                      :aria-label="
                        t('marketAnalytics.trend.clearFilter', {
                          date: workspace.selectedDay.value,
                        })
                      "
                      @click="workspace.selectedDay.value = null"
                    >
                      {{ workspace.selectedDay.value }}
                      <X class="size-3" aria-hidden="true" />
                    </button>
                  </div>
                  <ToggleGroup
                    :model-value="workspace.granularity.value"
                    type="single"
                    variant="outline"
                    size="sm"
                    @update:model-value="onGranularity"
                  >
                    <ToggleGroupItem value="day">{{
                      t('marketAnalytics.trend.day')
                    }}</ToggleGroupItem>
                    <ToggleGroupItem value="week">{{
                      t('marketAnalytics.trend.week')
                    }}</ToggleGroupItem>
                  </ToggleGroup>
                </header>
                <div class="flex flex-1 items-center px-4 py-3">
                  <SalesTrendChart
                    :buckets="workspace.trend.value"
                    :selected="workspace.selectedDay.value"
                    :granularity="workspace.granularity.value"
                    :show-value="workspace.canConvert.value"
                    @select="workspace.toggleDay"
                  />
                </div>
              </section>

              <aside data-ma-rail class="ma-panel flex min-h-0 min-w-0 flex-col">
                <SalesRanking
                  :rows="workspace.ranking.value"
                  :kind="workspace.rankingKind.value"
                  :selected="workspace.targetKey.value"
                  :show-kinds="workspace.hasMixedKinds.value"
                  :show-value="workspace.canConvert.value"
                  @update:kind="workspace.rankingKind.value = $event"
                  @select="workspace.selectTarget"
                />
              </aside>
            </div>

            <SalesTable
              :rows="workspace.tableRows.value"
              :query="workspace.query.value"
              :currency="workspace.currency.value"
              :currencies="workspace.currencies.value"
              :highlighted="workspace.highlightedItemId.value"
              :localizer="workspace.localizer.value"
              :day-filter="workspace.selectedDay.value"
              :show-value="workspace.canConvert.value"
              :show-account="workspace.showsAllAccounts.value"
              @update:query="workspace.query.value = $event"
              @update:currency="workspace.currency.value = $event"
              @open="workspace.openSale"
              @clear-day="workspace.selectedDay.value = null"
              @export-csv="workspace.exportCsv"
            />
          </template>
        </template>
      </main>

      <footer class="border-t border-[var(--pxd-o-divider-soft)]">
        <p
          class="m-0 mx-auto max-w-[1440px] px-6 py-4 text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          {{ t('marketAnalytics.privacyNote') }}
        </p>
      </footer>

      <div
        class="pointer-events-none fixed bottom-6 right-6 z-(--pxd-z-toast) flex flex-col items-end gap-2"
        aria-live="polite"
      >
        <div
          v-for="toast in toasts"
          :key="toast.id"
          role="status"
          class="ma-toast pointer-events-auto px-4 py-2.5 text-[length:var(--pxd-font-secondary)]"
          :class="
            toast.tone === 'error'
              ? 'border-l-2 border-l-destructive text-destructive'
              : toast.tone === 'success'
                ? 'ma-lead-accent text-[var(--pxd-o-title,var(--foreground))]'
                : 'text-foreground'
          "
        >
          {{ toast.message }}
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>
