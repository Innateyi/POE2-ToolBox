<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  Filter,
  GripHorizontal,
  Loader2,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
  ZoomIn,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollBar,
} from '@/components/ui/scroll-area';
import { t, type I18nKey } from '@/utils/i18n';
import {
  baseCurrencyOf,
  SIMILAR_RUN_LIMITS,
  SIMILAR_SORT_MODES,
  type SimilarSearchDraft,
  type SimilarSortMode,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';
import { resolveFilterOptionLabel } from '@/utils/trade-label-resolver';
import type { SimilarSessionState } from '@/entrypoints/content/logic/similar-search-session-state';
import type { SimilarSidebarPosition } from '@/entrypoints/content/logic/similar-search-panel-host';
import SimilarBatchFilters from './SimilarBatchFilters.vue';
import SimilarDraftEditor from './SimilarDraftEditor.vue';
import SimilarDroppedNotice from './SimilarDroppedNotice.vue';
import SimilarParetoChart from './SimilarParetoChart.vue';
import type { CraftStatText } from '@/utils/similar-item-search/craft-plan-text';
import {
  batchCriteriaPartsOf,
  droppedStatLabels,
  formatBasePrice,
  tabsOf,
  type BatchCriteriaPart,
  type DraftLineTranslator,
  type SimilarTabView,
} from './draft-rows';

type SimilarPanelStep = 'configure' | 'running' | 'results';

/**
 * 找相似面板（ADR-0020）：可拖曳／貼靠浮動視窗，依目前步驟切換「設定條件 → 搜尋中 → 檢視結果」三種清晰視圖。
 * 狀態皆來自工作階段；這裡只把使用者操作轉成事件，並依目前分頁情境呈現本批條件、Pareto 圖與彙整排序。
 */
const {
  state,
  version = 'poe1',
  homeKey,
  maxHeight = 640,
  detached = false,
  dragging = false,
  sidebarPosition = 'right',
  translateLine,
  craftStatText,
} = defineProps<{
  state: SimilarSessionState;
  version?: PoeVersion;
  homeKey: string;
  /** 依擺放位置算出的可用高度；內容超過時在面板內捲動 */
  maxHeight?: number;
  /** 是否已由使用者拖離預設側邊欄停靠位置 */
  detached?: boolean;
  /** 是否正在拖曳中 */
  dragging?: boolean;
  /** 目前側邊欄停靠方向，用於決定歸位圖示方向 */
  sidebarPosition?: SimilarSidebarPosition;
  /** 共用詞綴行翻譯器；未載入或英文語系時為 undefined，保留原文 */
  translateLine?: DraftLineTranslator;
  /** 詞綴代碼 → 市集寫法（Pareto 圖的 Craft Plan 提示用） */
  craftStatText?: CraftStatText;
}>();

const emit = defineEmits<{
  'update-draft': [update: (draft: SimilarSearchDraft) => SimilarSearchDraft];
  'reset-draft': [];
  start: [];
  'search-deeper': [];
  stop: [];
  activate: [key: string];
  'set-sort-mode': [mode: SimilarSortMode];
  'locate-result': [id: string];
  back: [];
  close: [];
  'drag-start': [event: PointerEvent];
  redock: [];
}>();

const running = computed(() => state.phase === 'running');
const hasResults = computed(() => state.batches.length > 0);
const hasSimilarityBatch = computed(() =>
  state.batches.some((batch) => batch.kind === 'similarity'),
);
const isViewingHome = computed(() => state.activeKey === homeKey);
const isViewingSimilarity = computed(() => state.activeKey === 'similarity');
/** 彙整批次改用官方欄位排序時，相似度／性價比／價格都不是目前的順序 */
const similarityFieldSorted = computed(() => Object.hasOwn(state.fieldSorts, 'similarity'));
const activeBatch = computed(() => state.batches.find((batch) => batch.key === state.activeKey));

/** 開始後切進結果視圖；使用者可隨時按「調整條件」切回設定視圖，再按「返回結果」切回 */
const editorOpen = shallowRef(true);
watch(
  () => [state.phase, state.sourceName] as const,
  ([phase], [prevPhase, prevSource]) => {
    if (phase === 'running') {
      editorOpen.value = false;
    } else if (
      phase === 'editing' &&
      (prevPhase !== 'editing' || state.sourceName !== prevSource)
    ) {
      editorOpen.value = true;
    }
  },
);

const panelStep = computed<SimilarPanelStep>(() => {
  if (running.value) return 'running';
  if (hasResults.value && !editorOpen.value) return 'results';
  return 'configure';
});

const stepBadgeText = computed(() => t(`similarSearch.step.${panelStep.value}` as I18nKey));

const tabs = computed(() => tabsOf(state.batches, homeKey));
const homeTab = computed(() => tabs.value.find((tab) => tab.kind === 'home'));
const batchTabs = computed(() => tabs.value.filter((tab) => tab.kind !== 'home'));
const droppedLabels = computed(() => droppedStatLabels(state.dropped, state.draft, translateLine));

const scopeTagText = computed(() => {
  const draft = state.draft;
  if (!draft) return '';
  if (draft.scope === 'base' && draft.baseType) return draft.baseType;
  return resolveFilterOptionLabel(draft.category, 'category', version);
});

const statusTagText = computed(() => {
  const status = state.draft?.status;
  if (!status) return '';
  return resolveFilterOptionLabel(status, 'status', version);
});

const headerContext = computed(() =>
  [state.sourceName, scopeTagText.value, statusTagText.value]
    .filter((part): part is string => Boolean(part))
    .join(' · '),
);

const draftSummary = computed(() => {
  const draft = state.draft;
  if (!draft) return '';
  const required = draft.stats.filter((stat) => stat.role === 'required').length;
  const reference = draft.stats.filter((stat) => stat.role === 'reference').length;
  const properties = draft.properties.filter((property) => property.enabled).length;
  const parts = [
    t(`similarSearch.goal.${draft.goal}` as I18nKey),
    t(`similarSearch.scope.${draft.scope}`),
    `${t('similarSearch.tolerance')} ${draft.tolerance}%`,
    ...(required > 0 ? [t('similarSearch.summaryRequired', { count: String(required) })] : []),
    ...(reference > 0 ? [t('similarSearch.summaryStats', { count: String(reference) })] : []),
    ...(properties > 0
      ? [t('similarSearch.summaryProperties', { count: String(properties) })]
      : []),
  ];
  return parts.join(' · ');
});

function formatCriteriaPart(part: BatchCriteriaPart): string {
  switch (part.kind) {
    case 'aggregated':
      return t('similarSearch.batchCriteria.aggregated', {
        batches: String(part.batches),
        items: String(part.items),
      });
    case 'strictStats':
      return t('similarSearch.batchCriteria.strictStats', { count: String(part.count) });
    case 'craftSlot':
      return t('similarSearch.batchCriteria.craftSlot', {
        affix: t(`similarSearch.craft.affix.${part.affix}` as I18nKey),
      });
    case 'countGate':
      return t('similarSearch.batchCriteria.countGate', {
        min: String(part.min),
        total: String(part.total),
      });
    case 'requiredStats':
      return t('similarSearch.batchCriteria.requiredStats', { count: String(part.count) });
    case 'properties':
      return t('similarSearch.batchCriteria.properties', { count: String(part.count) });
    case 'priceMin':
      return t('similarSearch.batchCriteria.priceMin', { min: part.label });
    case 'priceMax':
      return t('similarSearch.batchCriteria.priceMax', { max: part.label });
    case 'weightMin':
      return t('similarSearch.batchCriteria.weightMin', { min: String(part.value) });
    case 'sortPrice':
      return t('similarSearch.batchCriteria.sortPrice');
    case 'sortWeight':
      return t(
        part.marketWeighted
          ? 'similarSearch.batchCriteria.sortMarketWeight'
          : 'similarSearch.batchCriteria.sortWeight',
      );
    case 'dropped':
      return t('similarSearch.batchCriteria.dropped', { count: String(part.count) });
  }
}

/** 「本批條件」展開狀態：切換分頁時保留，方便逐批比對 */
const batchFiltersOpen = shallowRef(false);
const activeFilterRows = computed(() => activeBatch.value?.criteria?.filterRows ?? []);

const activeBatchCriteriaLabels = computed(() =>
  batchCriteriaPartsOf(activeBatch.value, state.batches).map(formatCriteriaPart),
);

const progressPercent = computed(() => {
  if (!running.value) return 0;
  const step = state.progress?.search ?? 0;
  const max = state.progress?.maxSearches ?? SIMILAR_RUN_LIMITS.searches;
  return Math.min(100, Math.max(15, Math.round((step / Math.max(1, max)) * 100)));
});

const TAB_TITLE_KEYS: Partial<Record<SimilarTabView['kind'], I18nKey>> = {
  strict: 'similarSearch.tab.strictTitle',
  floor: 'similarSearch.tab.floorTitle',
  ceiling: 'similarSearch.tab.ceilingTitle',
  staircase: 'similarSearch.tab.staircaseTitle',
  relaxed: 'similarSearch.tab.relaxedTitle',
  deeper: 'similarSearch.tab.deeperTitle',
  similarity: 'similarSearch.tab.similarityTitle',
};

/** 分頁提示：這一批用什麼條件找、怎麼排；craft 另外說明要求的詞綴位置與拿掉的參考詞綴 */
function tabTitle(tab: SimilarTabView): string | undefined {
  if (tab.kind !== 'craft' || !tab.craft) {
    const key = TAB_TITLE_KEYS[tab.kind];
    return key ? t(key) : undefined;
  }
  const [stat] = droppedStatLabels([tab.craft.statKey], state.draft, translateLine);
  return t('similarSearch.tab.craftTitle', {
    affix: t(`similarSearch.craft.affix.${tab.craft.affix}` as I18nKey),
    stat: stat ?? tab.craft.statKey,
  });
}

function tabLabel(tab: SimilarTabView): string {
  if (tab.kind === 'craft') return t('similarSearch.tab.craft', { n: String(tab.index ?? 1) });
  if (tab.kind === 'relaxed') return t('similarSearch.tab.relaxed', { n: String(tab.index ?? 1) });
  if (tab.kind === 'staircase') {
    return tab.priceMax !== undefined
      ? t('similarSearch.tab.staircaseCap', {
          cap: formatBasePrice(tab.priceMax, tab.priceCurrency),
        })
      : t('similarSearch.tab.staircase', { n: String(tab.index ?? 1) });
  }
  if (tab.kind === 'deeper') {
    if (tab.priceMax !== undefined) {
      return t('similarSearch.tab.deeperCap', {
        cap: formatBasePrice(tab.priceMax, tab.priceCurrency),
      });
    }
    if (tab.priceMin !== undefined) {
      return t('similarSearch.tab.deeperMin', {
        min: formatBasePrice(tab.priceMin, tab.priceCurrency),
      });
    }
    return t('similarSearch.tab.deeper', { n: String(tab.index ?? 1) });
  }
  return t(`similarSearch.tab.${tab.kind}` as I18nKey);
}

const statusText = computed(() => {
  const { progress, phase, reason, replaced, draft } = state;
  if (replaced) return t('similarSearch.replaced');
  if (phase === 'running') {
    if (progress) {
      const base = t(`similarSearch.progress.${progress.phase}` as I18nKey, {
        search: String(progress.search),
        max: String(progress.maxSearches),
      });
      const currency = baseCurrencyOf(draft?.version ?? version);
      const extras: string[] = [];
      if (progress.priceMax !== undefined) {
        extras.push(`≤ ${formatBasePrice(progress.priceMax, currency)}`);
      }
      if (progress.priceMin !== undefined) {
        extras.push(`≥ ${formatBasePrice(progress.priceMin, currency)}`);
      }
      return extras.length > 0 ? `${base} · ${extras.join(' ')}` : base;
    }
    return t('similarSearch.progress.preparing');
  }
  if (phase !== 'done' || !reason) return '';
  if (!hasResults.value && reason !== 'rate-limited' && reason !== 'error' && reason !== 'aborted')
    return t('similarSearch.noResults');
  return t(`similarSearch.reason.${reason}` as I18nKey);
});

const statusTone = computed(() =>
  state.phase === 'done' && (state.reason === 'rate-limited' || state.reason === 'error')
    ? 'text-destructive'
    : 'text-muted-foreground',
);

const startButtonLabel = computed(() => {
  if (!hasResults.value) return t('similarSearch.start');
  return state.draftModified ? t('similarSearch.applyAndSearch') : t('similarSearch.restart');
});

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button, input, a'));
}

function handleHeaderPointerDown(event: PointerEvent): void {
  if (isInteractiveTarget(event.target)) return;
  emit('drag-start', event);
}

function handleHeaderDblClick(event: MouseEvent): void {
  if (!detached || isInteractiveTarget(event.target)) return;
  emit('redock');
}
</script>

<template>
  <div
    class="flex w-[var(--pxd-similar-panel-width,600px)] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-md border border-border/80 bg-background text-foreground shadow-2xl transition-[border-color,box-shadow] duration-150"
    :class="dragging ? 'border-primary/60 ring-1 ring-primary/30' : ''"
    data-similar-panel
    :data-phase="state.phase"
    :data-step="panelStep"
    :data-detached="detached ? 'true' : 'false'"
    :data-compact="panelStep !== 'configure' ? 'true' : 'false'"
    :style="{ maxHeight: `${maxHeight}px` }"
  >
    <!-- 可拖曳標題列：目前步驟徽章、來源名稱、範圍／販售狀態標籤、歸位與關閉 -->
    <header
      data-similar-drag-handle
      class="flex shrink-0 select-none touch-none items-center gap-[var(--pxd-space-sm)] border-b border-border/60 bg-muted/30 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)]"
      :class="dragging ? 'cursor-grabbing' : 'cursor-grab'"
      :title="
        detached ? t('similarSearch.dragHandleDetachedTitle') : t('similarSearch.dragHandleTitle')
      "
      @pointerdown="handleHeaderPointerDown"
      @dblclick="handleHeaderDblClick"
    >
      <GripHorizontal
        class="size-[var(--control-icon-sm)] shrink-0 text-muted-foreground/60"
        aria-hidden="true"
      />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <div class="flex min-w-0 items-center gap-[var(--pxd-space-xs)]">
          <strong
            class="shrink-0 text-[length:var(--pxd-font-section-title)] font-bold tracking-[0.5px]"
            >{{ t('similarSearch.title') }}</strong
          >
          <span
            data-similar-step-badge
            class="shrink-0 rounded-sm border px-[var(--pxd-space-xs)] py-0 text-[length:var(--pxd-font-micro)] font-medium leading-[1.4]"
            :class="
              panelStep === 'results'
                ? 'border-primary/40 bg-primary/12 text-primary'
                : 'border-border/70 bg-background/70 text-muted-foreground'
            "
            >{{ stepBadgeText }}</span
          >
        </div>
        <!-- 來源物品與搜尋範圍、販售狀態合成一行淡色說明，不再堆疊標籤 -->
        <span
          v-if="headerContext"
          data-similar-header-context
          class="truncate text-[length:var(--pxd-font-caption)] text-muted-foreground"
          :title="headerContext"
          >{{ headerContext }}</span
        >
      </div>
      <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
        <Button
          v-if="detached"
          size="icon-sm"
          variant="ghost"
          class="opacity-75 hover:opacity-100"
          data-similar-redock
          :aria-label="t('similarSearch.redock')"
          :title="t('similarSearch.redock')"
          @click="emit('redock')"
        >
          <PanelLeft v-if="sidebarPosition === 'left'" aria-hidden="true" />
          <PanelRight v-else aria-hidden="true" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          class="opacity-75 hover:opacity-100"
          data-similar-close
          :aria-label="t('similarSearch.close')"
          :title="t('similarSearch.close')"
          @click="emit('close')"
          ><X aria-hidden="true"
        /></Button>
      </div>
    </header>

    <!-- 步驟 1：設定條件（專注編輯，不混雜結果分頁與圖表） -->
    <ScrollAreaRoot
      v-if="panelStep === 'configure' && state.draft"
      class="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      data-similar-scroll
    >
      <ScrollAreaViewport class="min-h-0 w-full flex-1">
        <div class="pb-[var(--pxd-space-xs)]">
          <SimilarDraftEditor
            :draft="state.draft"
            :version="version"
            :disabled="false"
            :can-reset="state.draftModified"
            :tier-ladders="state.tierLadders"
            :translate-line="translateLine"
            @update="(update) => emit('update-draft', update)"
            @reset="emit('reset-draft')"
          />
        </div>
      </ScrollAreaViewport>
      <ScrollBar />
      <ScrollAreaCorner />
    </ScrollAreaRoot>

    <!-- 步驟 2／3 共用頂部條件摘要列（結果視圖可按「調整條件」切回步驟 1） -->
    <div
      v-if="panelStep !== 'configure' && state.draft"
      class="flex shrink-0 items-center gap-[var(--pxd-space-sm)] border-b border-border/60 bg-muted/20 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)]"
      data-similar-summary
    >
      <span
        class="min-w-0 flex-1 truncate text-[length:var(--pxd-font-caption)] text-muted-foreground"
        :title="draftSummary"
        >{{ draftSummary }}</span
      >
      <Button
        v-if="panelStep === 'results'"
        size="sm"
        variant="ghost"
        class="shrink-0"
        data-similar-edit
        @click="editorOpen = true"
      >
        <SlidersHorizontal aria-hidden="true" />
        {{ t('similarSearch.editDraft') }}
      </Button>
    </div>

    <!-- 步驟 3：檢視結果（與步驟 2 執行中已抵達的即時批次） -->
    <template v-if="panelStep !== 'configure'">
      <div
        v-if="panelStep === 'results' && droppedLabels.length > 0"
        class="shrink-0 border-b border-border/50 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)]"
      >
        <SimilarDroppedNotice
          data-similar-dropped
          :title="t('similarSearch.dropped', { count: String(droppedLabels.length) })"
          :labels="droppedLabels"
        />
      </div>

      <section v-if="tabs.length > 0" class="flex shrink-0 flex-col">
        <nav
          class="flex flex-wrap items-center gap-[var(--pxd-space-xs)] px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)]"
          data-similar-tabs
        >
          <Button
            v-if="homeTab"
            size="sm"
            :variant="state.activeKey === homeTab.key ? 'default' : 'secondary'"
            :data-similar-tab="homeTab.key"
            :aria-pressed="state.activeKey === homeTab.key"
            :title="t('similarSearch.tab.homeTitle')"
            :disabled="running"
            @click="emit('activate', homeTab.key)"
          >
            <ArrowLeft aria-hidden="true" />
            {{ tabLabel(homeTab) }}
          </Button>
          <span
            v-if="homeTab && batchTabs.length > 0"
            class="mx-[var(--pxd-space-xs)] h-[var(--control-icon-default)] w-px shrink-0 bg-border/60"
            aria-hidden="true"
          />
          <Button
            v-for="tab in batchTabs"
            :key="tab.key"
            size="sm"
            :variant="state.activeKey === tab.key ? 'default' : 'secondary'"
            :data-similar-tab="tab.key"
            :data-similar-tab-kind="tab.kind"
            :aria-pressed="state.activeKey === tab.key"
            :title="tabTitle(tab)"
            :disabled="running"
            @click="emit('activate', tab.key)"
          >
            {{ tabLabel(tab) }}
            <span v-if="tab.total !== undefined" class="opacity-75 tabular-nums">{{
              t('similarSearch.total', { total: `${tab.total}${tab.inexact ? '+' : ''}` })
            }}</span>
          </Button>
        </nav>

        <!-- 步驟 3 情境區：依目前檢視「我的搜尋 / 彙整 / 單一批次」決定顯示內容 -->
        <template v-if="panelStep === 'results'">
          <!-- 切回「我的搜尋」時：隱藏所有相似分析工具，僅顯示輕量提示與一鍵切回 -->
          <div
            v-if="isViewingHome"
            data-similar-home-notice
            class="flex items-center justify-between gap-[var(--pxd-space-sm)] border-t border-border/40 bg-muted/15 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
          >
            <span class="min-w-0 flex-1">{{ t('similarSearch.homeNotice') }}</span>
            <Button
              v-if="hasSimilarityBatch"
              size="sm"
              variant="secondary"
              class="shrink-0"
              data-similar-return-similar
              @click="emit('activate', 'similarity')"
            >
              {{ t('similarSearch.returnToSimilar') }}
            </Button>
          </div>

          <template v-else-if="activeBatch">
            <!-- 本批次實際啟用的查詢條件摘要 -->
            <div
              v-if="activeBatchCriteriaLabels.length > 0"
              data-similar-batch-criteria
              class="flex flex-wrap items-center gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)] border-t border-border/40 bg-muted/15 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              <span class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)] font-medium">
                <Filter class="size-[var(--control-icon-sm)] shrink-0" aria-hidden="true" />
                <span>{{ t('similarSearch.batchCriteria.label') }}</span>
              </span>
              <span class="min-w-0 flex-1 text-foreground/90">{{
                activeBatchCriteriaLabels.join(' · ')
              }}</span>
              <Button
                v-if="activeFilterRows.length > 0"
                size="sm"
                variant="ghost"
                class="-my-[var(--pxd-space-xs)] shrink-0"
                data-similar-batch-filters-toggle
                :aria-expanded="batchFiltersOpen"
                @click="batchFiltersOpen = !batchFiltersOpen"
              >
                {{ t('similarSearch.batchFilter.toggle') }}
                <ChevronDown
                  class="size-[var(--control-icon-sm)] transition-transform"
                  :class="batchFiltersOpen ? 'rotate-180' : ''"
                  aria-hidden="true"
                />
              </Button>
            </div>
            <SimilarBatchFilters
              v-if="batchFiltersOpen && activeFilterRows.length > 0"
              class="border-t border-border/40 bg-muted/10"
              :rows="activeFilterRows"
              :draft="state.draft"
              :translate-line="translateLine"
            />

            <!-- 情境式 2D 價格 vs 相似度 Pareto 散佈圖（彙整常駐；單一批次僅在有價差分布時顯示） -->
            <SimilarParetoChart
              v-if="state.paretoChart"
              :chart="state.paretoChart"
              :scoped="!isViewingSimilarity"
              :stat-text="craftStatText"
              :translate-line="translateLine"
              @locate="(id) => emit('locate-result', id)"
            />

            <!-- 彙整批次專屬排序列（切到單一批次時隱藏，不造成作用域混淆） -->
            <div
              v-if="isViewingSimilarity && state.priceOrderAvailable && hasSimilarityBatch"
              class="flex flex-wrap items-center justify-between gap-[var(--pxd-space-xs)] border-t border-border/40 bg-muted/20 px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
              data-sort-scoped="active"
              data-similar-sort
            >
              <span
                class="inline-flex items-center gap-[var(--pxd-space-xs)] text-muted-foreground"
              >
                <ArrowUpDown class="size-[var(--control-icon-sm)] shrink-0" aria-hidden="true" />
                <span>{{ t('similarSearch.sortAggregated') }}</span>
              </span>
              <div
                class="inline-flex items-center gap-[var(--pxd-space-xs)] rounded-md border border-border/60 bg-background/60 p-[var(--pxd-space-xs)]"
              >
                <Button
                  v-for="mode in SIMILAR_SORT_MODES"
                  :key="mode"
                  size="sm"
                  variant="ghost"
                  :data-similar-sort-mode="mode"
                  :title="t(`similarSearch.sort.${mode}Title` as I18nKey)"
                  :aria-pressed="state.sortMode === mode && !similarityFieldSorted"
                  @click="emit('set-sort-mode', mode)"
                  >{{ t(`similarSearch.sort.${mode}` as I18nKey) }}</Button
                >
              </div>
            </div>
          </template>
        </template>
      </section>
    </template>

    <!-- 底部狀態列與依步驟聚焦的動作鈕 -->
    <footer class="relative flex shrink-0 flex-col border-t border-border/60 bg-muted/15">
      <!-- 搜尋中步驟進度條 -->
      <div
        v-if="panelStep === 'running'"
        class="h-0.5 w-full overflow-hidden bg-muted"
        data-similar-progress-bar
        aria-hidden="true"
      >
        <div
          class="h-full bg-primary transition-[width] duration-200 ease-out"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>

      <div
        class="flex flex-wrap items-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)]"
      >
        <Button
          v-if="panelStep === 'configure' && hasResults"
          size="sm"
          variant="ghost"
          data-similar-collapse
          @click="editorOpen = false"
        >
          <ArrowLeft aria-hidden="true" />
          {{ t('similarSearch.backToResults') }}
        </Button>

        <span
          class="inline-flex min-w-0 flex-1 items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)]"
          :class="panelStep === 'running' ? 'text-muted-foreground' : statusTone"
          data-similar-status
        >
          <Loader2
            v-if="panelStep === 'running'"
            class="size-[var(--control-icon-sm)] shrink-0 animate-spin text-primary"
            aria-hidden="true"
          />
          <span
            v-if="(panelStep !== 'configure' || !hasResults) && statusText"
            class="truncate"
            :title="statusText"
            >{{ statusText }}</span
          >
        </span>

        <!-- 步驟 1（設定條件）：主動作開始／重搜 -->
        <Button
          v-if="panelStep === 'configure'"
          size="sm"
          data-similar-start
          :disabled="!state.draft"
          @click="emit('start')"
        >
          <RefreshCw v-if="hasResults" aria-hidden="true" />
          <Search v-else aria-hidden="true" />
          {{ startButtonLabel }}
        </Button>

        <!-- 步驟 2（搜尋中）：只留停止鈕 -->
        <Button
          v-else-if="panelStep === 'running'"
          size="sm"
          variant="outline"
          data-similar-stop
          :title="t('similarSearch.stopTitle')"
          @click="emit('stop')"
        >
          <Square class="fill-current" aria-hidden="true" />
          {{ t('similarSearch.stop') }}
        </Button>

        <!-- 步驟 3（檢視結果）：聚焦「深入搜尋」主行動與「清除結果」次行動 -->
        <template v-else>
          <Button
            size="sm"
            variant="outline"
            data-similar-back
            :title="t('similarSearch.clearResultsTitle')"
            @click="emit('back')"
          >
            <Trash2 aria-hidden="true" />
            {{ t('similarSearch.clearResults') }}
          </Button>
          <Button
            v-if="state.canSearchDeeper"
            size="sm"
            data-similar-deeper
            :title="t('similarSearch.searchDeeperTitle')"
            @click="emit('search-deeper')"
          >
            <ZoomIn aria-hidden="true" />
            {{ t('similarSearch.searchDeeper') }}
          </Button>
          <Button
            v-else
            size="sm"
            variant="outline"
            data-similar-start
            :disabled="!state.draft"
            @click="emit('start')"
          >
            <RefreshCw aria-hidden="true" />
            {{ t('similarSearch.restart') }}
          </Button>
        </template>
      </div>
    </footer>
  </div>
</template>
