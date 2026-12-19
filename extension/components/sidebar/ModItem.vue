<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import type { ModGroup, ModTier } from './types';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { ArrowRight, Lock, Search } from '@lucide/vue';
import { t } from '@/utils/i18n';
import { formatAffixDisplayText } from '@/utils/affix-lexicon';
import {
  dispatchModTagClick,
  formatMatchedModTagsKey,
  getModTagLabel,
  getModTagTone,
  orderDisplayModTags,
} from '@/utils/mod-tag-catalog';
import { formatMutexConflictList } from '@/utils/mod-mutex';
import {
  getFirstOfficialId,
  hasAnyOfficialId,
  isPartialCompoundIds,
  isTierLockedByItemLevelMax,
} from './utils';
import { useSharedResizeObserver } from './composables/useSharedResizeObserver';
import { useFilterAffixListContext } from './filter-affix-context';

/** +N 尚未渲染時的預估寬度（px），渲染後改用實際寬度校正 */
const OVERFLOW_CHIP_ESTIMATED_WIDTH = 26;
/** 子像素寬度誤差容忍（px） */
const SUBPIXEL_TOLERANCE = 0.5;

interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileHighlightRegex(rawQuery: string | undefined): RegExp | null {
  const query = rawQuery?.trim() ?? '';
  if (!query) return null;
  const tokens = query
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;
  const pattern = tokens.map(escapeRegExp).join('|');
  if (!pattern) return null;
  try {
    return new RegExp(pattern, 'gi');
  } catch {
    return null;
  }
}

function splitHighlightSegments(rawText: string, regex: RegExp | null): HighlightSegment[] {
  const text = formatAffixDisplayText(rawText);
  if (!text) return [];
  if (!regex) return [{ text, highlighted: false }];

  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    if (match[0].length === 0) continue;
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      segments.push({
        text: text.slice(lastIndex, matchIndex),
        highlighted: false,
      });
    }
    segments.push({
      text: match[0],
      highlighted: true,
    });
    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({
      text: text.slice(lastIndex),
      highlighted: false,
    });
  }

  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}

const {
  mod,
  affinity,
  isExpanded = false,
  isSelected = false,
  demoHighlighted = false,
  mutexConflictLabels,
} = defineProps<{
  mod: ModGroup;
  affinity: string;
  isExpanded?: boolean;
  isSelected?: boolean;
  demoHighlighted?: boolean;
  /** 與目前待套用清單中哪些前後綴互斥（只做提示，不影響勾選與套用） */
  mutexConflictLabels?: readonly string[];
}>();

const affixContext = useFilterAffixListContext();
const effectiveSearchQuery = affixContext.searchQuery;
const effectiveItemLevelMax = affixContext.itemLevelMax;
const effectiveShowModTags = affixContext.showModTags;
const highlightRegex = computed(() => compileHighlightRegex(effectiveSearchQuery.value));

const isPartialIds = computed(() => isPartialCompoundIds(mod.ids));

const modNameSegments = computed(() =>
  isPartialIds.value
    ? []
    : splitHighlightSegments(mod.displayTemplate || mod.key, highlightRegex.value),
);

const modSubLines = computed(() => {
  if (!isPartialIds.value) return [];
  const raw = mod.displayTemplate || mod.key;
  return raw.split('|||||').map((part, idx) => ({
    segments: splitHighlightSegments(part.trim(), highlightRegex.value),
    hasId: Boolean(mod.ids?.[idx]),
  }));
});

const tierHighlightSegments = computed(() =>
  isExpanded && mod.tiers
    ? mod.tiers.map((tier) =>
        splitHighlightSegments(tier.displayKey || tier.key, highlightRegex.value),
      )
    : [],
);

const primaryOfficialId = computed(() => getFirstOfficialId(mod));

const hasOfficialId = computed(() => hasAnyOfficialId(mod));

const tierHasOfficialId = (tier: ModTier) => hasAnyOfficialId(tier) || hasOfficialId.value;

const isTierItemLevelLocked = (tier: ModTier) => {
  return isTierLockedByItemLevelMax(tier.level, effectiveItemLevelMax.value);
};

const isTierSelectable = (tier: ModTier) => {
  return tierHasOfficialId(tier) && !isTierItemLevelLocked(tier);
};

const isTierRowSelected = (tier: ModTier, idx: number) => {
  if (isTierItemLevelLocked(tier)) return false;
  return affixContext.isTierSelected(idx, mod, affinity);
};

const getTierSelectTitle = (tier: ModTier) => {
  if (isTierItemLevelLocked(tier)) {
    return t('modItem.selectTier.itemLevelTooHigh', {
      level: tier.level,
      max: effectiveItemLevelMax.value ?? '',
    });
  }
  return tierHasOfficialId(tier) ? t('modItem.selectTier.title') : t('modItem.select.unsupported');
};

const handleToggleExpand = () => {
  affixContext.toggleExpand(mod.id);
};

const handleToggleSelect = () => {
  if (!hasOfficialId.value) return;
  affixContext.toggleSelect(mod, affinity);
};

const handleToggleTierSelect = (tier: ModTier, idx: number) => {
  if (!isTierSelectable(tier)) return;
  affixContext.toggleTierSelect(mod, tier, idx, affinity);
};

const handleAddFilter = () => {
  affixContext.addFilter(mod, affinity);
};

const handleAddTierFilter = (tier: ModTier) => {
  affixContext.addTierFilter(mod, tier, affinity);
};

const handleToggleTag = (tag: string) => {
  affixContext.toggleTag(tag);
};

const handleToggleExcludeTag = (tag: string) => {
  affixContext.toggleExcludeTag(tag);
};

const resolveTierNumber = (tier: ModTier, idx: number): number => {
  return affixContext.getTierNumber(tier, idx, mod);
};

const allDisplayTags = computed(() => orderDisplayModTags(mod.tags));
const selectedTagSet = affixContext.selectedTagSet;
const excludedTagSet = affixContext.excludedTagSet;
const relevantSelectedTagsKey = computed(() =>
  formatMatchedModTagsKey(allDisplayTags.value, selectedTagSet.value),
);
const relevantExcludedTagsKey = computed(() =>
  formatMatchedModTagsKey(allDisplayTags.value, excludedTagSet.value),
);
const isTagActive = (tag: string) => selectedTagSet.value.has(tag);
const isTagExcluded = (tag: string) => excludedTagSet.value.has(tag);
const handleTagClick = (event: MouseEvent, tag: string) => {
  dispatchModTagClick(event, tag, handleToggleTag, handleToggleExcludeTag);
};

// 未展開時同行標籤的 +N 計數：依實際寬度推算放得下幾顆，其餘交由 CSS 換行裁切
const showInlineTags = computed(
  () => effectiveShowModTags.value && !isExpanded && allDisplayTags.value.length > 0,
);
const mainZoneRef = useTemplateRef<HTMLElement>('mainZoneRef');
const inlineTagsRef = useTemplateRef<HTMLElement>('inlineTagsRef');
const overflowChipRef = useTemplateRef<HTMLElement>('overflowChipRef');
const hiddenTagCount = shallowRef(0);

let lastObservedWidth = -1;
let measureToken = 0;

const measureHiddenTags = () => {
  const token = ++measureToken;
  const container = inlineTagsRef.value;
  const chips = container
    ? Array.from(container.querySelectorAll<HTMLElement>('[data-mod-tag]'))
    : [];
  if (!container || chips.length === 0) {
    hiddenTagCount.value = 0;
    return;
  }
  const firstChipRect = chips[0].getBoundingClientRect();
  // 元件仍在 display: none（例如彈窗尚未顯示）時略過，等顯示觸發 ResizeObserver 再算
  if (firstChipRect.width === 0 && firstChipRect.height === 0) {
    hiddenTagCount.value = 0;
    return;
  }

  const gap = parseFloat(getComputedStyle(chips[0]).marginLeft) || 0;
  const chipWidths = chips.map((chip) => chip.getBoundingClientRect().width + gap);
  const overflowChip = overflowChipRef.value;
  const overflowGap = overflowChip
    ? parseFloat(getComputedStyle(overflowChip).marginLeft) || gap
    : gap;
  const overflowWidth = overflowChip
    ? overflowChip.getBoundingClientRect().width + overflowGap
    : OVERFLOW_CHIP_ESTIMATED_WIDTH + overflowGap;
  // 可用寬度 = 標籤區 + 目前已顯示的 +N（以不含 +N 為基準重新計算，避免放大視窗後卡在舊狀態）
  const available = container.getBoundingClientRect().width + (overflowChip ? overflowWidth : 0);
  const total = chipWidths.reduce((sum, w) => sum + w, 0);
  if (total <= available + SUBPIXEL_TOLERANCE) {
    hiddenTagCount.value = 0;
    return;
  }
  const limit = available - overflowWidth;
  let used = 0;
  let fitCount = 0;
  for (const width of chipWidths) {
    if (used + width > limit) break;
    used += width;
    fitCount++;
  }
  const nextHidden = chips.length - fitCount;
  hiddenTagCount.value = nextHidden;

  // 單次校正：+N 渲染後對齊實際被 CSS 換行裁切的顆數，避免誤差且絕不遞迴
  if (nextHidden > 0) {
    void nextTick(() => {
      if (token !== measureToken) return;
      const el = inlineTagsRef.value;
      if (!el) return;
      const box = el.getBoundingClientRect();
      if (box.height === 0) return;
      const currentChips = Array.from(el.querySelectorAll<HTMLElement>('[data-mod-tag]'));
      const clipped = currentChips.filter(
        (chip) => chip.getBoundingClientRect().top >= box.bottom - 1,
      ).length;
      if (clipped > 0) {
        hiddenTagCount.value = clipped;
      }
    });
  }
};

// 僅在顯示行內標籤且寬度實際變動時重算：無標籤／展開／關閉標籤時自動解除觀察，且忽略長詞綴折行造成的高度變化
const observedMainZoneRef = computed(() => (showInlineTags.value ? mainZoneRef.value : null));
useSharedResizeObserver(observedMainZoneRef, (entry) => {
  const width = entry.contentRect.width;
  if (Math.abs(width - lastObservedWidth) < SUBPIXEL_TOLERANCE) return;
  lastObservedWidth = width;
  measureHiddenTags();
});
watch(
  () =>
    [
      showInlineTags.value,
      allDisplayTags.value,
      relevantSelectedTagsKey.value,
      relevantExcludedTagsKey.value,
    ] as const,
  ([inline], prev) => {
    if (!inline) {
      lastObservedWidth = -1;
      hiddenTagCount.value = 0;
      return;
    }
    // 首次顯示或由隱藏轉顯示時交由 useSharedResizeObserver 的首次回呼量測，避免同步 reflow 重複觸發
    if (!prev?.[0] && typeof ResizeObserver !== 'undefined') return;
    measureHiddenTags();
  },
  { immediate: true, flush: 'post' },
);

const hiddenTagsTitle = computed(() => {
  const count = hiddenTagCount.value;
  if (count <= 0) return '';
  const labels = allDisplayTags.value.slice(-count).map((tag) => getModTagLabel(tag));
  return t('modItem.hiddenTagsTitle', {
    count,
    tags: labels.join(t('common.listSeparator')),
  });
});

const hasMutexConflict = computed(
  () => Array.isArray(mutexConflictLabels) && mutexConflictLabels.length > 0,
);
const mutexConflictTitle = computed(() => {
  if (!hasMutexConflict.value) return '';
  return t('modItem.badge.mutexTitle', {
    mods: formatMutexConflictList(mutexConflictLabels!),
  });
});
</script>

<template>
  <div
    class="mod-item-container border-b border-border bg-transparent"
    :id="'mod_container_' + mod.id"
    :data-mod-id="mod.id"
    :data-mod-official-id="primaryOfficialId"
  >
    <!-- 最上層詞綴行 -->
    <div
      class="mod-row group/mod-row relative flex items-stretch justify-between p-0 box-border transition-colors duration-100"
      :data-mutex-conflict="hasMutexConflict ? 'true' : undefined"
      :class="[
        demoHighlighted
          ? 'bg-accent'
          : isSelected
            ? 'bg-muted hover:bg-accent'
            : 'bg-transparent hover:bg-accent',
        hasMutexConflict && !isSelected ? 'opacity-70 hover:opacity-100' : '',
      ]"
    >
      <!-- 左側選取區 -->
      <div
        class="mod-select-zone flex items-center justify-center py-[var(--pxd-space-xs)] px-[var(--pxd-space-sm)] border-r border-border/40 shrink-0"
        :class="hasOfficialId ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'"
        :title="hasOfficialId ? t('modItem.select.title') : t('modItem.select.unsupported')"
        @click="handleToggleSelect"
      >
        <Checkbox
          :model-value="isSelected"
          :disabled="!hasOfficialId"
          :aria-label="hasOfficialId ? t('modItem.select.aria') : t('modItem.select.unsupported')"
          :title="hasOfficialId ? t('modItem.select.title') : t('modItem.select.unsupported')"
          @click.stop
          @update:model-value="handleToggleSelect"
        />
      </div>

      <!-- 中央詞綴標題展開區 + 同行標籤：未展開時單列裁切並以 +N 提示隱藏數量；展開時空間夠就同行，不夠才靠右換行 -->
      <div
        ref="mainZoneRef"
        class="mod-main-zone flex flex-1 items-center min-w-0 pr-[var(--pxd-space-xs)] cursor-pointer"
        :class="isExpanded ? 'flex-wrap' : ''"
        @click.stop="handleToggleExpand"
      >
        <button
          type="button"
          class="mod-content-action mod-name-section appearance-none box-border border-0 bg-transparent m-0 p-0 [font:inherit] text-inherit cursor-pointer flex flex-[0_1_auto] items-center min-w-0 text-left gap-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] pl-[var(--pxd-space-sm)] pr-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          data-mod-action="toggle-expand"
          :aria-expanded="isExpanded"
          @click.stop="handleToggleExpand"
        >
          <span
            class="expand-arrow text-arrow text-[length:var(--pxd-font-micro)] text-muted-foreground group-hover/mod-row:text-accent-foreground transition-transform duration-150 shrink-0"
            :class="isExpanded ? 'rotate-90' : ''"
            >▶</span
          >
          <span
            v-if="isPartialIds"
            class="mod-name text-[length:var(--pxd-font-body)] text-foreground group-hover/mod-row:text-accent-foreground break-all leading-[1.25]"
          >
            <span
              v-for="(line, lineIdx) in modSubLines"
              :key="lineIdx"
              class="block"
              :data-subline-index="lineIdx"
              :data-subline-has-id="line.hasId ? 'true' : 'false'"
            >
              <template v-for="(segment, idx) in line.segments" :key="idx"
                ><mark v-if="segment.highlighted" class="mod-search-highlight">{{
                  segment.text
                }}</mark
                ><template v-else>{{ segment.text }}</template></template
              >
              <span
                v-if="!line.hasId"
                class="no-official-id-badge ml-[var(--pxd-space-xs)] inline-flex items-center px-1.5 py-0.5 rounded-[var(--radius-sm)] text-[length:var(--pxd-font-micro)] text-status-warning bg-status-warning/10 border border-status-warning/25 shrink-0 select-none align-middle"
                :title="t('modItem.badge.noOfficialIdTitle')"
                data-badge="no-official-id"
              >
                {{ t('modItem.badge.noOfficialId') }}
              </span>
            </span>
          </span>
          <span
            v-else
            class="mod-name text-[length:var(--pxd-font-body)] text-foreground group-hover/mod-row:text-accent-foreground break-all whitespace-pre-line leading-[1.25]"
            ><template v-for="(segment, idx) in modNameSegments" :key="idx"
              ><mark v-if="segment.highlighted" class="mod-search-highlight">{{
                segment.text
              }}</mark
              ><template v-else>{{ segment.text }}</template></template
            ></span
          >
          <span
            v-if="!hasOfficialId"
            class="no-official-id-badge ml-[var(--pxd-space-xs)] inline-flex items-center px-1.5 py-0.5 rounded-[var(--radius-sm)] text-[length:var(--pxd-font-micro)] text-status-warning bg-status-warning/10 border border-status-warning/25 shrink-0 select-none align-middle"
            :title="t('modItem.badge.noOfficialIdTitle')"
            data-badge="no-official-id"
          >
            {{ t('modItem.badge.noOfficialId') }}
          </span>
          <span
            v-if="hasMutexConflict"
            class="mutex-conflict-badge ml-[var(--pxd-space-xs)] inline-flex items-center px-1.5 py-0.5 rounded-[var(--radius-sm)] text-[length:var(--pxd-font-micro)] text-status-warning bg-status-warning/10 border border-status-warning/30 shrink-0 select-none align-middle"
            :title="mutexConflictTitle"
            data-badge="mutex-conflict"
          >
            {{ t('modItem.badge.mutex') }}
          </span>
        </button>

        <!-- 未展開時在同行剩餘空間顯示放得下的標籤；w-0 哨兵確保連第一顆放不下也不會半截裁切，tabindex=-1 避免鍵盤聚焦到被裁切隱藏的按鈕 -->
        <div
          v-if="showInlineTags"
          ref="inlineTagsRef"
          class="mod-tags-inline flex flex-[1_1_0%] min-w-0 h-[calc(var(--pxd-font-micro)+7px)] overflow-hidden flex-wrap justify-end items-start content-start gap-y-2"
          data-mod-tags
          data-mod-tags-inline
        >
          <span class="w-0 h-[calc(var(--pxd-font-micro)+7px)] shrink-0" aria-hidden="true" />
          <button
            v-for="tag in allDisplayTags"
            :key="tag"
            type="button"
            tabindex="-1"
            class="pxd-mod-tag-chip ml-1 inline-flex h-[calc(var(--pxd-font-micro)+7px)] shrink-0 items-center whitespace-nowrap rounded-sm border px-1.5 text-[length:var(--pxd-font-micro)] leading-none transition-colors select-none cursor-pointer"
            :data-mod-tag="tag"
            :data-mod-tag-tone="getModTagTone(tag)"
            :data-active="isTagActive(tag) ? 'true' : undefined"
            :data-excluded="isTagExcluded(tag) ? 'true' : undefined"
            :title="t('modItem.tagFilterTitle', { tag: getModTagLabel(tag) })"
            @click.stop="handleTagClick($event, tag)"
            @contextmenu.stop.prevent="handleToggleExcludeTag(tag)"
          >
            <span v-if="isTagExcluded(tag)" class="mr-0.5 leading-none">−</span
            >{{ getModTagLabel(tag) }}
          </button>
        </div>
        <!-- 有標籤被裁切時固定顯示 +N（即使一顆都放不下也會出現），點擊展開完整顯示 -->
        <button
          v-if="showInlineTags && hiddenTagCount > 0"
          ref="overflowChipRef"
          type="button"
          class="pxd-mod-tag-chip mod-tags-overflow ml-1 inline-flex h-[calc(var(--pxd-font-micro)+7px)] shrink-0 items-center whitespace-nowrap rounded-sm border px-1.5 text-[length:var(--pxd-font-micro)] leading-none tabular-nums transition-colors select-none cursor-pointer"
          data-mod-tags-overflow
          :aria-label="hiddenTagsTitle"
          :title="hiddenTagsTitle"
          @click.stop="handleToggleExpand"
        >
          +{{ hiddenTagCount }}
        </button>

        <!-- 展開時完整顯示標籤：與詞綴同行放得下就同行，放不下整組換到下一行並靠右 -->
        <div
          v-if="effectiveShowModTags && isExpanded && allDisplayTags.length > 0"
          class="mod-tags-expanded flex flex-[1_1_auto] max-w-full flex-wrap justify-end items-center gap-1 py-[var(--pxd-space-xs)] pl-[var(--pxd-space-sm)]"
          data-mod-tags
          data-mod-tags-expanded
        >
          <button
            v-for="tag in allDisplayTags"
            :key="tag"
            type="button"
            class="pxd-mod-tag-chip inline-flex h-[calc(var(--pxd-font-micro)+7px)] items-center whitespace-nowrap rounded-sm border px-1.5 text-[length:var(--pxd-font-micro)] leading-none transition-colors select-none cursor-pointer"
            :data-mod-tag="tag"
            :data-mod-tag-tone="getModTagTone(tag)"
            :data-active="isTagActive(tag) ? 'true' : undefined"
            :data-excluded="isTagExcluded(tag) ? 'true' : undefined"
            :title="t('modItem.tagFilterTitle', { tag: getModTagLabel(tag) })"
            @click.stop="handleTagClick($event, tag)"
            @contextmenu.stop.prevent="handleToggleExcludeTag(tag)"
          >
            <span v-if="isTagExcluded(tag)" class="mr-0.5 leading-none">−</span
            >{{ getModTagLabel(tag) }}
          </button>
        </div>
      </div>

      <!-- 右側常駐精簡加入按鈕：平時淡色、列 hover 時高亮；不與標籤互換或疊放，標籤隨時可點且不位移 -->
      <div class="mod-row-trailing flex shrink-0 items-center pr-[var(--pxd-space-xs)]">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-mod-action="add-now"
          class="mod-add-now shrink-0 hover:bg-primary/15 hover:text-primary"
          :class="
            demoHighlighted
              ? 'text-accent-foreground'
              : 'text-muted-foreground/50 group-hover/mod-row:text-accent-foreground'
          "
          :aria-label="
            hasOfficialId ? t('modItem.actions.addNowTitle') : t('modItem.actions.fillSearchTitle')
          "
          :title="
            hasOfficialId ? t('modItem.actions.addNowTitle') : t('modItem.actions.fillSearchTitle')
          "
          @click.stop="handleAddFilter"
        >
          <ArrowRight v-if="hasOfficialId" class="size-[var(--control-icon-sm,14px)]" />
          <Search v-else class="size-[var(--control-icon-sm,14px)]" />
        </Button>
      </div>
    </div>

    <!-- 展開的 Tier 清單 -->
    <div
      v-if="isExpanded"
      class="mod-tiers-list py-[var(--pxd-space-xs)] pl-[var(--pxd-space-md)] ml-[var(--pxd-space-lg)] border-l-2 border-border bg-transparent"
    >
      <div
        v-if="mod.tiers && mod.tiers.length > 1"
        class="mod-tier-hint px-[var(--pxd-space-sm)] pb-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-muted-foreground select-none"
      >
        {{ t('modItem.tierHint') }}
      </div>
      <div
        v-for="(tier, idx) in mod.tiers"
        :key="idx"
        class="tier-row group/tier-row relative flex items-center justify-between gap-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] px-[var(--pxd-space-sm)] transition-colors duration-100"
        :data-item-level-locked="isTierItemLevelLocked(tier) ? 'true' : undefined"
        :title="isTierItemLevelLocked(tier) ? getTierSelectTitle(tier) : undefined"
        :class="[
          isTierSelectable(tier) ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
          isTierRowSelected(tier, idx)
            ? 'bg-muted hover:bg-accent'
            : 'bg-transparent hover:bg-accent',
        ]"
        @click="handleToggleTierSelect(tier, idx)"
      >
        <!-- Checkbox 勾選框 -->
        <Checkbox
          :model-value="isTierRowSelected(tier, idx)"
          :disabled="!isTierSelectable(tier)"
          :aria-label="
            isTierSelectable(tier) ? t('modItem.selectTier.aria') : getTierSelectTitle(tier)
          "
          :title="getTierSelectTitle(tier)"
          @click.stop
          @update:model-value="handleToggleTierSelect(tier, idx)"
        />
        <div class="tier-content-section flex items-center flex-1 min-w-0 self-stretch">
          <span
            class="tier-rank inline-flex items-center min-w-[26px] pr-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] tabular-nums shrink-0"
            :class="
              resolveTierNumber(tier, idx) === 1
                ? 'text-primary font-bold group-hover/tier-row:text-accent-foreground'
                : 'text-muted-foreground group-hover/tier-row:text-accent-foreground'
            "
            >T{{ resolveTierNumber(tier, idx) }}</span
          >
          <span
            class="tier-level text-[length:var(--pxd-font-caption)] text-primary group-hover/tier-row:text-accent-foreground w-[var(--pxd-mod-tier-level-width)] shrink-0"
            >Lv.{{ tier.level }}</span
          >
          <span
            class="tier-desc text-[length:var(--pxd-font-secondary)] text-muted-foreground group-hover/tier-row:text-accent-foreground flex-1 break-all whitespace-pre-line leading-[1.2]"
            ><template v-for="(segment, segIdx) in tierHighlightSegments[idx]" :key="segIdx"
              ><mark v-if="segment.highlighted" class="mod-search-highlight">{{
                segment.text
              }}</mark
              ><template v-else>{{ segment.text }}</template></template
            ></span
          >
        </div>
        <div
          v-if="!isTierItemLevelLocked(tier)"
          class="tier-action-zone invisible flex shrink-0 items-center group-hover/tier-row:visible"
        >
          <Button
            type="button"
            variant="link"
            size="sm"
            class="h-full p-0 border-0 shadow-none text-[length:var(--pxd-font-micro)] text-accent-foreground hover:text-accent-foreground/85 font-medium gap-0.5 shrink-0 transition-colors"
            :aria-label="
              tierHasOfficialId(tier)
                ? t('modItem.actions.addTierTitle')
                : t('modItem.actions.fillSearchTitle')
            "
            :title="
              tierHasOfficialId(tier)
                ? t('modItem.actions.addTierTitle')
                : t('modItem.actions.fillSearchTitle')
            "
            @click.stop="handleAddTierFilter(tier)"
          >
            <ArrowRight v-if="tierHasOfficialId(tier)" class="size-[var(--control-icon-sm,12px)]" />
            <Search v-else class="size-[var(--control-icon-sm,12px)]" />
            <span>{{
              tierHasOfficialId(tier)
                ? t('modItem.actions.addNow')
                : t('modItem.actions.fillSearch')
            }}</span>
          </Button>
        </div>
        <span
          v-else
          class="tier-locked-indicator flex items-center text-muted-foreground group-hover/tier-row:text-accent-foreground shrink-0"
          data-tier-lock-icon="item-level"
          :title="getTierSelectTitle(tier)"
        >
          <Lock class="size-[var(--control-icon-sm,12px)]" />
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
:deep(.mod-search-highlight) {
  background-color: color-mix(in srgb, var(--primary) 22%, transparent);
  color: inherit !important;
  font-weight: 600;
  padding: 0 2px;
  border-radius: var(--radius-sm);
}
</style>
