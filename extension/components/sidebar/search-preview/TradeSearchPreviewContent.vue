<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  Plus,
  RotateCcw,
  Save,
  Search,
  Undo2,
} from '@lucide/vue';
import {
  rangeText,
  statFilterRangeText,
  STATUS_LABELS,
} from '@/components/injected/criteria-overlay-labels';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { OverlayTarget } from '@/utils/criteria-overlay';
import { t } from '@/utils/i18n';
import { extractStatDomain } from '@/utils/stat-domain';
import { getOfficialStatDomains } from '@/utils/trade-label-resolver';
import type { StatFilterBound, StatGroupType } from '@/utils/trade-query-tuning';
import {
  extractSocketFilterColors,
  isSocketFilterField,
  translateStatLines,
} from '@/utils/trade-stat-dictionary';
import type { ExtractedFilterItem } from '@/utils/trade-url-codec';
import type { TradeSearchPreviewData } from '../composables/useTradeSearchPreview';
import ItemPreviewHeader from '../item-preview/ItemPreviewHeader.vue';
import PreviewStatRow from '../item-preview/PreviewStatRow.vue';
import {
  PREVIEW_CARD_CLASS,
  PREVIEW_COMPACT_SELECT_CLASS,
  PREVIEW_META_BLOCK_CLASS,
  PREVIEW_TAG_CLASS,
  PREVIEW_TOOLBAR_CLASS,
} from '../item-preview/preview-classes';
import TradeSearchPreviewFilterGroup, {
  type DisplayedFilterGroup,
  type DisplayedFilterItem,
} from './TradeSearchPreviewFilterGroup.vue';
import TradeSearchPreviewStatGroupCard from './TradeSearchPreviewStatGroupCard.vue';
import { formatStatTitle, useOptionalTradeSearchPreviewContext } from './search-preview-context';

const {
  previewData: previewDataProp = null,
  resetKey: resetKeyProp,
  canOverlay: canOverlayProp = false,
  canUndo: canUndoProp = false,
  overlayBusy: overlayBusyProp = false,
  overlayHint: overlayHintProp = '',
  sourceName: sourceNameProp = '',
  closable: closableProp = false,
  canOpenSearch: canOpenSearchProp = false,
  canTune: canTuneProp = false,
  isModified: isModifiedProp = false,
  canOverwrite: canOverwriteProp = false,
  overwriteLabel: overwriteLabelProp = '',
  overwriteTitle: overwriteTitleProp = '',
  canTuneStatus: canTuneStatusProp = true,
  overwriteBusy: overwriteBusyProp = false,
} = defineProps<{
  previewData?: TradeSearchPreviewData | null;
  /** 用於區分「切換新搜尋目標」與「暫存微調 criteria 更新」的重置鍵；省略時跟隨 previewData。 */
  resetKey?: TradeSearchPreviewData | string | number | null;
  /** 目前頁面有官方搜尋表單時才可疊加（見 GLOSSARY.md「Criteria Overlay」）。 */
  canOverlay?: boolean;
  canUndo?: boolean;
  overlayBusy?: boolean;
  /** 無法疊加時給使用者的原因（例如不在搜尋頁）。 */
  overlayHint?: string;
  /** 預覽來源的名稱（書籤、歷史紀錄或常用詞綴群組），顯示在標題列。 */
  sourceName?: string;
  /** 固定顯示的預覽在標題列提供關閉鈕；滑過即顯示的預覽不需要。 */
  closable?: boolean;
  /** 書籤／歷史等帶有網址的預覽可顯示快捷開啟搜尋按鈕。 */
  canOpenSearch?: boolean;
  /** 是否允許在預覽中臨時勾選與修改詞綴數值／上架狀態。 */
  canTune?: boolean;
  /** 目前預覽的條件是否已經與原始搜尋不同。 */
  isModified?: boolean;
  /** 書籤預覽提供「覆蓋回書籤」按鈕。 */
  canOverwrite?: boolean;
  /** 覆蓋按鈕的文字與提示；省略時為「覆蓋回書籤」 */
  overwriteLabel?: string;
  overwriteTitle?: string;
  /** 微調時可改上架狀態；常用詞綴群組只有詞綴，不提供 */
  canTuneStatus?: boolean;
  overwriteBusy?: boolean;
}>();

const emit = defineEmits<{
  overlay: [target: OverlayTarget];
  undo: [];
  close: [];
  'open-search': [mode: 'current' | 'new-tab'];
  'set-status': [status: string];
  'set-stat-group-disabled': [groupIndex: number, disabled: boolean];
  'set-stat-group-bound': [groupIndex: number, bound: 'min' | 'max', value: number | null];
  'set-stat-group-type': [groupIndex: number, type: StatGroupType];
  'set-stat-filter-disabled': [groupIndex: number, filterIndex: number, disabled: boolean];
  'set-stat-filter-bound': [
    groupIndex: number,
    filterIndex: number,
    bound: StatFilterBound,
    value: number | null,
  ];
  /** 換掉詞綴條件的網域前綴；allowed 為這個代碼可切換的前綴 */
  'set-stat-filter-domain': [
    groupIndex: number,
    filterIndex: number,
    domain: string,
    allowed: readonly string[],
  ];
  'reset-tune': [];
  'overwrite-bookmark': [];
}>();

const ctx = useOptionalTradeSearchPreviewContext();

const previewData = computed(() => (ctx ? ctx.previewData.value : previewDataProp));
const resetKey = computed(() => (ctx ? ctx.resetKey.value : resetKeyProp));
const canOverlay = computed(() => (ctx ? ctx.canOverlay.value : canOverlayProp));
const canUndo = computed(() => (ctx ? ctx.canUndo.value : canUndoProp));
const overlayBusy = computed(() => (ctx ? ctx.overlayBusy.value : overlayBusyProp));
const overlayHint = computed(() => (ctx ? ctx.overlayHint.value : overlayHintProp));
const sourceName = computed(() => (ctx ? ctx.sourceName.value : sourceNameProp));
const closable = computed(() => (ctx ? ctx.closable.value : closableProp));
const canOpenSearch = computed(() => (ctx ? ctx.canOpenSearch.value : canOpenSearchProp));
const canTune = computed(() => (ctx ? ctx.canTune.value : canTuneProp));
const isModified = computed(() => (ctx ? ctx.isModified.value : isModifiedProp));
const canOverwrite = computed(() => (ctx ? ctx.canOverwrite.value : canOverwriteProp));
const overwriteLabel = computed(() => (ctx ? ctx.overwriteLabel.value : overwriteLabelProp));
const overwriteTitle = computed(() => (ctx ? ctx.overwriteTitle.value : overwriteTitleProp));
const canTuneStatus = computed(() => (ctx ? ctx.canTuneStatus.value : canTuneStatusProp));
const overwriteBusy = computed(() => (ctx ? ctx.overwriteBusy.value : overwriteBusyProp));

const onClose = () => (ctx ? ctx.onClose() : emit('close'));
const onOverlay = (target: OverlayTarget) =>
  ctx ? ctx.onOverlay(target) : emit('overlay', target);
const onUndo = () => (ctx ? ctx.onUndo() : emit('undo'));
const onOpenSearch = (mode: 'current' | 'new-tab') =>
  ctx ? ctx.onOpenSearch(mode) : emit('open-search', mode);
const onSetStatus = (status: string) =>
  ctx ? ctx.onSetStatus(status) : emit('set-status', status);
const onSetStatGroupDisabled = (groupIndex: number, disabled: boolean) =>
  ctx
    ? ctx.onSetStatGroupDisabled(groupIndex, disabled)
    : emit('set-stat-group-disabled', groupIndex, disabled);
const onSetStatGroupBound = (groupIndex: number, bound: 'min' | 'max', value: number | null) =>
  ctx
    ? ctx.onSetStatGroupBound(groupIndex, bound, value)
    : emit('set-stat-group-bound', groupIndex, bound, value);
const onSetStatGroupType = (groupIndex: number, type: StatGroupType) =>
  ctx ? ctx.onSetStatGroupType(groupIndex, type) : emit('set-stat-group-type', groupIndex, type);
const onSetStatFilterDisabled = (groupIndex: number, filterIndex: number, disabled: boolean) =>
  ctx
    ? ctx.onSetStatFilterDisabled(groupIndex, filterIndex, disabled)
    : emit('set-stat-filter-disabled', groupIndex, filterIndex, disabled);
const onSetStatFilterBound = (
  groupIndex: number,
  filterIndex: number,
  bound: StatFilterBound,
  value: number | null,
) =>
  ctx
    ? ctx.onSetStatFilterBound(groupIndex, filterIndex, bound, value)
    : emit('set-stat-filter-bound', groupIndex, filterIndex, bound, value);
const onSetStatFilterDomain = (
  groupIndex: number,
  filterIndex: number,
  domain: string,
  allowed: readonly string[],
) =>
  ctx
    ? ctx.onSetStatFilterDomain(groupIndex, filterIndex, domain, allowed)
    : emit('set-stat-filter-domain', groupIndex, filterIndex, domain, allowed);
const onResetTune = () => (ctx ? ctx.onResetTune() : emit('reset-tune'));
const onOverwriteBookmark = () => (ctx ? ctx.onOverwriteBookmark() : emit('overwrite-bookmark'));

const STATUS_OPTION_ORDER = ['securable', 'available', 'online', 'onlineleague', 'any'] as const;
/** 詞綴條件區塊的摺疊鍵；篩選類別直接使用其 sectionKey（皆以 `_filters` 結尾，不會衝突）。 */
const STATS_SECTION_KEY = '__stats__';

const criteria = computed(() => previewData.value?.criteria);
const statGroups = computed(() => criteria.value?.statGroups ?? []);

const statusOptions = computed(() => {
  const current = criteria.value?.status;
  return current && !STATUS_OPTION_ORDER.includes(current as (typeof STATUS_OPTION_ORDER)[number])
    ? [current, ...STATUS_OPTION_ORDER]
    : [...STATUS_OPTION_ORDER];
});

const hasCriteria = computed(() => {
  const c = criteria.value;
  return Boolean(c && (c.item || c.status || c.statGroups.length > 0 || c.fields.length > 0));
});

/** 整個預覽只有單一詞綴群組且無其他條件時，工具列的「全部疊加」已涵蓋，略過卡片內重複疊加鈕 */
const isSingleStatGroupOnly = computed(() => {
  const c = criteria.value;
  return Boolean(
    statGroups.value.length === 1 &&
    filterGroups.value.length === 0 &&
    !c?.item &&
    !c?.status &&
    !c?.fields.length,
  );
});

function hasSection(section: string): boolean {
  return Boolean(criteria.value?.fields.some((f) => f.section === section));
}

function describeStatRow(statId: string) {
  return {
    domain: extractStatDomain(statId),
    lines: translateStatLines(statId, previewData.value?.gameVersion),
  };
}

/** 攤平的詞綴（舊版 metadata）只顯示範圍文字 */
function flatRangeText(stat: { weight?: number; min?: number; max?: number }): string {
  return statFilterRangeText(stat, 'weight');
}

const stats = computed(() => previewData.value?.meta?.stats ?? []);

const filters = computed<ExtractedFilterItem[]>(() => {
  const list = previewData.value?.meta?.filters;
  return Array.isArray(list) ? list : [];
});

const displayedStatGroups = computed(() =>
  statGroups.value.map((group) => ({
    group,
    rows: group.filters.map((filter) => ({
      filter,
      ...describeStatRow(filter.id),
      // 可微調時才提供切換；同一個代碼後綴在市集上有兩種以上前綴才顯示選單
      domains: canTune.value
        ? getOfficialStatDomains(filter.id, previewData.value?.gameVersion ?? 'poe1')
        : [],
    })),
  })),
);

const displayedStats = computed(() =>
  stats.value.map((stat) => ({
    stat,
    ...describeStatRow(stat.id),
  })),
);

const filterGroups = computed<DisplayedFilterGroup[]>(() => {
  const groupMap = new Map<string, DisplayedFilterItem[]>();
  for (const item of filters.value) {
    const socketColors = isSocketFilterField(item.fieldKey, item.sectionKey)
      ? extractSocketFilterColors(item.value)
      : [];
    const entry: DisplayedFilterItem = {
      ...item,
      socketColors,
      socketRange: socketColors.length > 0 ? rangeText(item.value) : '',
    };
    groupMap.set(item.sectionKey, [...(groupMap.get(item.sectionKey) ?? []), entry]);
  }
  return Array.from(groupMap, ([key, groupFilters]) => ({
    key,
    filters: groupFilters,
  }));
});

/** 有依群組的條件時以群組內詞綴計數，否則沿用攤平的 metadata。 */
const statCount = computed(() =>
  statGroups.value.length > 0
    ? statGroups.value.reduce((sum, g) => sum + g.filters.length, 0)
    : stats.value.length,
);

const totalDetailsCount = computed(() => statCount.value + filters.value.length);

const sectionKeys = computed<string[]>(() => {
  if (!previewData.value?.meta || previewData.value.loading || previewData.value.isLegacy) {
    return [];
  }
  return [
    ...(statCount.value > 0 ? [STATS_SECTION_KEY] : []),
    ...filterGroups.value.map((group) => group.key),
  ];
});

const hasTags = computed(() => Boolean(previewData.value?.realmLabel || previewData.value?.league));
const headerTitle = computed(() => sourceName.value || t('common.searchPreview'));

const collapsedKeys = shallowRef<ReadonlySet<string>>(new Set());
const rootRef = useTemplateRef<HTMLElement>('rootRef');
/**
 * 第一次展開／摺疊時鎖定目前高度作為最小高度：摺疊不會讓 tooltip 縮小，
 * 避免浮動定位重新計算後位移、滑鼠落在 tooltip 外而關閉。展開不會超過原始高度，因此同樣穩定。
 */
const lockedHeight = shallowRef<number | null>(null);

function lockHeight(): void {
  if (lockedHeight.value !== null) return;
  const height = rootRef.value?.offsetHeight ?? 0;
  if (height > 0) lockedHeight.value = height;
}

// 切換預覽的搜尋目標時才重設摺疊與鎖定高度（暫存微調／還原僅換掉 criteria 時保留現狀）
watch(
  () => (resetKey.value !== undefined ? resetKey.value : previewData.value),
  () => {
    collapsedKeys.value = new Set();
    lockedHeight.value = null;
  },
);

const allExpanded = computed(() => sectionKeys.value.every((key) => !collapsedKeys.value.has(key)));

function isCollapsed(key: string): boolean {
  return collapsedKeys.value.has(key);
}

function toggleSection(key: string): void {
  lockHeight();
  const next = new Set(collapsedKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsedKeys.value = next;
}

function toggleAll(): void {
  lockHeight();
  collapsedKeys.value = allExpanded.value ? new Set(sectionKeys.value) : new Set();
}

const statsChevronClass = computed(
  () =>
    `size-[var(--control-icon-sm)] shrink-0 text-muted-foreground transition-transform ${
      isCollapsed(STATS_SECTION_KEY) ? '' : 'rotate-90'
    }`,
);
</script>

<template>
  <div
    v-if="previewData"
    ref="rootRef"
    :style="lockedHeight ? { minHeight: `${lockedHeight}px` } : undefined"
    class="trade-search-preview-popover bookmark-preview-popover flex min-h-0 flex-1 flex-col text-[length:var(--pxd-font-body)]"
  >
    <!-- 固定標題列（比照詞綴選擇器）：來源名稱、標籤與關閉鈕，不隨內容捲動 -->
    <ItemPreviewHeader
      :title="headerTitle"
      :closable="closable"
      :modified="isModified"
      @close="onClose"
    >
      <template v-if="hasTags" #tags>
        <span
          v-if="previewData.realmLabel"
          :class="['preview-tag realm-tag', PREVIEW_TAG_CLASS.secondary]"
        >
          {{ previewData.realmLabel }}
        </span>
        <span
          v-if="previewData.league"
          :class="['preview-tag league-tag', PREVIEW_TAG_CLASS.muted]"
          :title="previewData.league"
        >
          {{ previewData.league }}
        </span>
      </template>
    </ItemPreviewHeader>

    <!-- 整合式單行頂部工具列：左側搜尋與微調存回、右側摺疊與疊加，固定單行避免微調時面板上下位移 -->
    <div
      v-if="canOpenSearch || isModified || sectionKeys.length > 1 || canOverlay || overlayHint"
      :class="PREVIEW_TOOLBAR_CLASS"
    >
      <div
        v-if="canOpenSearch || isModified"
        class="preview-search-row flex min-w-0 shrink-0 items-center gap-[var(--pxd-space-xs)]"
      >
        <Button
          v-if="canOpenSearch"
          variant="secondary"
          size="sm"
          class="preview-overlay-btn border-transparent px-[var(--pxd-space-sm)] shadow-none"
          data-test="preview-open-current"
          :title="t('bookmark.row.openSearch')"
          @click="onOpenSearch('current')"
        >
          <Search aria-hidden="true" />{{ t('bookmark.row.openSearch') }}
        </Button>
        <Button
          v-if="canOpenSearch"
          variant="ghost"
          size="icon-sm"
          class="preview-overlay-btn shrink-0 text-foreground/80"
          data-test="preview-open-new-tab"
          :title="t('common.openNewTab')"
          :aria-label="t('common.openNewTab')"
          @click="onOpenSearch('new-tab')"
        >
          <ExternalLink aria-hidden="true" />
          <span class="sr-only">{{ t('common.openNewTab') }}</span>
        </Button>
        <span
          v-if="canOpenSearch && isModified"
          class="h-4 w-px shrink-0 bg-border/60"
          aria-hidden="true"
        />
        <Button
          v-if="canOverwrite && isModified"
          variant="outline"
          size="sm"
          class="preview-overlay-btn border-primary/50 bg-primary/10 px-[var(--pxd-space-sm)] text-primary shadow-none"
          data-test="preview-overwrite-bookmark"
          :title="overwriteTitle || t('searchPreview.action.overwriteBookmarkTitle')"
          :disabled="overwriteBusy"
          @click="onOverwriteBookmark"
        >
          <Save aria-hidden="true" />{{
            overwriteLabel || t('searchPreview.action.overwriteBookmark')
          }}
        </Button>
        <Button
          v-if="isModified"
          variant="ghost"
          size="icon-sm"
          class="preview-overlay-btn shrink-0"
          data-test="preview-reset-tune"
          :title="t('searchPreview.action.resetTuneTitle')"
          :aria-label="t('searchPreview.action.resetTune')"
          @click="onResetTune"
        >
          <RotateCcw aria-hidden="true" />
          <span class="sr-only">{{ t('searchPreview.action.resetTune') }}</span>
        </Button>
      </div>

      <div
        v-if="sectionKeys.length > 1 || canOverlay || overlayHint"
        class="preview-action-row ml-auto flex min-w-0 flex-1 items-center justify-end gap-[var(--pxd-space-xs)]"
      >
        <Button
          v-if="sectionKeys.length > 1"
          variant="ghost"
          size="icon-sm"
          class="preview-toggle-all shrink-0"
          :title="allExpanded ? t('common.collapseAll') : t('common.expandAll')"
          :aria-label="allExpanded ? t('common.collapseAll') : t('common.expandAll')"
          @click="toggleAll"
        >
          <ChevronsDownUp v-if="allExpanded" aria-hidden="true" />
          <ChevronsUpDown v-else aria-hidden="true" />
          <span class="sr-only">{{
            allExpanded ? t('common.collapseAll') : t('common.expandAll')
          }}</span>
        </Button>
        <div
          v-if="canOverlay"
          class="preview-overlay-actions flex shrink-0 items-center gap-[var(--pxd-space-xs)]"
        >
          <Button
            variant="ghost"
            size="sm"
            class="preview-overlay-btn px-[var(--pxd-space-sm)] text-foreground/85"
            data-test="preview-overlay-all"
            :title="t('searchPreview.action.overlayAllTitle')"
            :disabled="overlayBusy || !hasCriteria"
            @click="onOverlay({ kind: 'all' })"
          >
            <Plus aria-hidden="true" />{{ t('searchPreview.action.overlayAll') }}
          </Button>
          <Button
            v-if="canUndo"
            variant="ghost"
            size="icon-sm"
            class="preview-overlay-btn shrink-0"
            data-test="preview-overlay-undo"
            :title="t('common.undoLastOverlay')"
            :aria-label="t('common.undo')"
            :disabled="overlayBusy"
            @click="onUndo"
          >
            <Undo2 aria-hidden="true" />
            <span class="sr-only">{{ t('common.undo') }}</span>
          </Button>
        </div>
        <span
          v-else-if="overlayHint"
          class="preview-overlay-hint min-w-0 truncate text-[length:var(--pxd-font-caption)] text-muted-foreground"
          data-test="preview-overlay-hint"
          :title="overlayHint"
          >{{ overlayHint }}</span
        >
      </div>
    </div>

    <div
      class="preview-body min-h-0 flex-1 overflow-y-auto pxd-scrollbar p-[var(--pxd-pane-padding)]"
    >
      <div
        v-if="previewData.loading"
        class="preview-loading py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-body)] text-muted-foreground"
      >
        {{ t('searchPreview.loading') }}
      </div>

      <div
        v-else-if="previewData.isLegacy"
        class="preview-legacy py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-body)] text-muted-foreground"
      >
        {{ t('searchPreview.decodeFailed') }}
      </div>

      <div
        v-else-if="previewData.meta"
        class="preview-content flex flex-col gap-[var(--pxd-space-md)]"
      >
        <div
          v-if="
            previewData.meta.name ||
            previewData.meta.type ||
            (criteria && (criteria.status || (canTune && canTuneStatus)))
          "
          :class="[PREVIEW_META_BLOCK_CLASS, 'flex flex-col gap-[var(--pxd-space-xs)]']"
        >
          <div
            v-if="previewData.meta.name || previewData.meta.type"
            class="preview-section item-names flex items-center justify-between gap-[var(--pxd-space-sm)]"
          >
            <div
              class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-[var(--pxd-space-md)] gap-y-[var(--pxd-space-xs)] leading-[1.25]"
            >
              <div v-if="previewData.meta.name" class="preview-item-name text-foreground">
                <span class="text-muted-foreground">{{ t('searchPreview.label.item') }}</span>
                <span class="highlight-unique font-semibold text-foreground">{{
                  previewData.meta.name
                }}</span>
              </div>
              <div v-if="previewData.meta.type" class="preview-item-type text-muted-foreground">
                {{ t('searchPreview.label.base')
                }}<span class="text-foreground">{{ previewData.meta.type }}</span>
              </div>
            </div>
            <Button
              v-if="canOverlay && criteria?.item"
              variant="ghost"
              size="icon-sm"
              class="preview-overlay-icon shrink-0"
              data-test="preview-overlay-item"
              :title="t('searchPreview.action.overlayItemTitle')"
              :disabled="overlayBusy"
              @click="onOverlay({ kind: 'item' })"
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>

          <div
            v-if="criteria && (criteria.status || (canTune && canTuneStatus))"
            class="preview-section preview-status flex items-center justify-between gap-[var(--pxd-space-md)] text-[length:var(--pxd-font-body)]"
            :class="
              previewData.meta.name || previewData.meta.type
                ? 'border-t border-border/30 pt-[var(--pxd-space-xs)]'
                : ''
            "
          >
            <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-sm)]">
              <span class="shrink-0 text-muted-foreground">{{
                t('searchPreview.label.status')
              }}</span>
              <Select
                v-if="canTune && canTuneStatus"
                :model-value="criteria.status || undefined"
                @update:model-value="(val) => onSetStatus(String(val))"
              >
                <SelectTrigger
                  size="sm"
                  :class="PREVIEW_COMPACT_SELECT_CLASS"
                  data-test="preview-status-select"
                >
                  <SelectValue>{{
                    criteria.status
                      ? (STATUS_LABELS[criteria.status] ?? criteria.status)
                      : t('searchPreview.statusUnset')
                  }}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="option in statusOptions" :key="option" :value="option">
                    {{ STATUS_LABELS[option] ?? option }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <span v-else-if="criteria.status" class="text-foreground">{{
                STATUS_LABELS[criteria.status] ?? criteria.status
              }}</span>
            </div>
            <Button
              v-if="canOverlay && criteria.status"
              variant="ghost"
              size="icon-sm"
              class="preview-overlay-icon shrink-0"
              data-test="preview-overlay-status"
              :title="t('searchPreview.action.overlayStatusTitle')"
              :disabled="overlayBusy"
              @click="onOverlay({ kind: 'status' })"
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div v-if="statCount > 0" class="preview-section">
          <div
            class="preview-section-header mb-[var(--pxd-space-xs)] flex items-center gap-[var(--pxd-space-xs)] pr-[var(--pxd-space-xs)]"
          >
            <button
              type="button"
              class="preview-section-toggle flex min-w-0 flex-1 items-center gap-[var(--pxd-space-sm)] rounded-md px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-left text-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              :aria-expanded="!isCollapsed(STATS_SECTION_KEY)"
              @click="toggleSection(STATS_SECTION_KEY)"
            >
              <ChevronRight :class="statsChevronClass" aria-hidden="true" />
              <span
                class="preview-section-title min-w-0 truncate text-[length:var(--pxd-font-section-title)] font-semibold text-current"
              >
                {{ t('searchPreview.section.stats') }}
              </span>
              <span
                class="preview-section-count shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
              >
                ({{ statCount }})
              </span>
            </button>
            <Button
              v-if="canOverlay && statGroups.length > 1"
              variant="ghost"
              size="icon-sm"
              class="preview-overlay-icon shrink-0"
              data-test="preview-overlay-stats"
              :title="t('searchPreview.action.overlayAllStatsTitle')"
              :disabled="overlayBusy"
              @click="onOverlay({ kind: 'stats' })"
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
          <div
            v-if="statGroups.length > 0"
            v-show="!isCollapsed(STATS_SECTION_KEY)"
            class="preview-stats-list flex flex-col gap-[var(--pxd-space-sm)]"
          >
            <TradeSearchPreviewStatGroupCard
              v-for="(group, groupIndex) in statGroups"
              :key="groupIndex"
              :group="group"
              :group-index="groupIndex"
              :rows="displayedStatGroups[groupIndex].rows"
              :game-version="previewData.gameVersion"
              :can-tune="canTune"
              :can-overlay="canOverlay"
              :overlay-busy="overlayBusy"
              :is-single-stat-group-only="isSingleStatGroupOnly"
              @overlay="onOverlay({ kind: 'stat-group', index: groupIndex })"
              @set-group-disabled="(disabled) => onSetStatGroupDisabled(groupIndex, disabled)"
              @set-group-bound="(bound, value) => onSetStatGroupBound(groupIndex, bound, value)"
              @set-group-type="(type) => onSetStatGroupType(groupIndex, type)"
              @set-filter-disabled="
                (filterIndex, disabled) =>
                  onSetStatFilterDisabled(groupIndex, filterIndex, disabled)
              "
              @set-filter-bound="
                (filterIndex, bound, value) =>
                  onSetStatFilterBound(groupIndex, filterIndex, bound, value)
              "
              @set-filter-domain="
                (filterIndex, domain, allowed) =>
                  onSetStatFilterDomain(groupIndex, filterIndex, domain, allowed)
              "
            />
          </div>
          <div
            v-else
            v-show="!isCollapsed(STATS_SECTION_KEY)"
            :class="['preview-stats-list', PREVIEW_CARD_CLASS]"
          >
            <PreviewStatRow
              v-for="(item, idx) in displayedStats"
              :key="idx"
              :domain="item.domain"
              :version="previewData.gameVersion"
              :lines="item.lines"
              :title="formatStatTitle(item.lines, item.stat.id)"
              wrap
              :range-text="flatRangeText(item.stat)"
            />
          </div>
        </div>

        <TradeSearchPreviewFilterGroup
          v-for="group in filterGroups"
          :key="group.key"
          :group="group"
          :game-version="previewData.gameVersion"
          :collapsed="isCollapsed(group.key)"
          :can-overlay="canOverlay && hasSection(group.key)"
          :overlay-busy="overlayBusy"
          @toggle="toggleSection(group.key)"
          @overlay="onOverlay({ kind: 'section', section: group.key })"
        />

        <div
          v-if="totalDetailsCount === 0 && !criteria?.status"
          class="preview-empty py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-body)] text-muted-foreground"
        >
          {{ t('searchPreview.emptyCriteria') }}
        </div>
      </div>
    </div>
  </div>
</template>
