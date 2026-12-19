<script setup lang="ts">
/**
 * 賣家展開區的一個倉庫分頁：以細分隔線區分，共用 `useStashSectionView` 提供整頁勾選、件數與分頁名、
 * 經剪貼簿結果確認的已複製回饋，以及多頁時的「前往分頁」按鈕（官方 API 自動切頁）。
 */
import { shallowRef } from 'vue';
import { Check, ChevronDown, Copy, Home, Loader2, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { t } from '@/utils/i18n';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import type { BoardMark } from '@/utils/result-board/board-session';
import ResultBoardItemRow from './ResultBoardItemRow.vue';
import { useResultBoardContext } from './result-board-context';
import { useStashSectionView, type StashSection } from './stash-section';

const props = defineProps<{
  group: StashSection;
  marks: Readonly<Record<string, BoardMark>>;
  isPicked: (entry: BoardEntry) => boolean;
  travelStates: Readonly<Record<string, 'refreshing' | 'traveling'>>;
  /** 同賣家有多個倉庫分頁時，於各分頁列顯示獨立「前往分頁」按鈕 */
  multiTab?: boolean;
}>();

const board = useResultBoardContext();
const isRegexOpen = shallowRef(false);

const { copiedKey, handleCopy, parts, pickedCount, tabBusy, tabVisited, warnings } =
  useStashSectionView({
    group: () => props.group,
    marks: () => props.marks,
    isPicked: () => props.isPicked,
    travelStates: () => props.travelStates,
    stashCopy: board.stashCopy,
  });
</script>

<template>
  <div
    class="flex flex-col border-0 border-t border-border first:border-t-0"
    data-board-stash-group
    :data-board-stash-name="group.stashName ?? ''"
    :data-board-stash-visited="tabVisited ? '' : undefined"
  >
    <div
      class="flex min-h-[var(--control-height-sm)] items-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] pt-[var(--pxd-space-sm)] pb-[var(--pxd-space-xs)]"
      :class="group.allSold ? 'opacity-65' : ''"
      data-board-stash-header
    >
      <Checkbox
        v-if="group.instantBuyoutCount > 0"
        :model-value="group.pickState"
        class="pxd-pick-checkbox"
        :aria-label="t('resultBoard.stash.toggleAll')"
        data-board-stash-pick
        @update:model-value="board.toggleGroupPicked(group.entries)"
      />
      <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-xs)]">
        <span
          class="shrink-0 text-[length:var(--pxd-font-caption)] font-semibold tabular-nums text-foreground"
        >
          {{ pickedCount }}/{{ group.instantBuyoutCount }}
        </span>
        <span
          class="min-w-0 truncate text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground"
        >
          {{
            group.stashName
              ? t('resultBoard.stash.tab', { name: group.stashName })
              : t('resultBoard.stash.unknown')
          }}
        </span>
        <span
          v-if="tabVisited && !group.allSold"
          class="shrink-0 text-[length:var(--pxd-font-micro)] text-primary"
          data-board-stash-visited
        >
          {{ t('resultBoard.mark.visited') }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
        <template v-if="group.regex">
          <Button
            v-if="parts.length === 1"
            variant="ghost"
            size="sm"
            class="shrink-0"
            :title="t('resultBoard.regex.hint')"
            data-board-stash-regex-quick-copy
            @click="handleCopy(parts[0], 'single')"
          >
            <Check v-if="copiedKey === 'single'" class="text-primary" />
            <Copy v-else />
            {{
              copiedKey === 'single'
                ? t('resultBoard.regex.copiedShort')
                : t('resultBoard.regex.copyShort')
            }}
          </Button>
          <Button
            v-if="parts.length === 1"
            variant="ghost"
            size="icon-sm"
            class="shrink-0 text-muted-foreground"
            :aria-expanded="isRegexOpen"
            :title="isRegexOpen ? t('resultBoard.regex.hide') : t('resultBoard.regex.show')"
            :aria-label="isRegexOpen ? t('resultBoard.regex.hide') : t('resultBoard.regex.show')"
            data-board-stash-regex-toggle
            @click="isRegexOpen = !isRegexOpen"
          >
            <ChevronDown class="transition-transform" :class="isRegexOpen ? 'rotate-180' : ''" />
          </Button>
        </template>
        <Button
          v-if="multiTab && group.instantBuyoutCount > 0"
          :variant="tabVisited ? 'ghost' : 'secondary'"
          size="icon-sm"
          class="shrink-0"
          :disabled="tabBusy"
          :title="t('resultBoard.stash.travelTabTitle')"
          :aria-label="t('resultBoard.stash.travelTabTitle')"
          data-board-stash-travel
          @click="board.travelEntries(group.entries)"
        >
          <Loader2 v-if="tabBusy" class="animate-spin" />
          <Home v-else />
        </Button>
      </div>
    </div>

    <section
      v-if="group.regex && (isRegexOpen || parts.length !== 1 || warnings.length > 0)"
      class="flex flex-col gap-[var(--pxd-space-xs)] px-[var(--pxd-space-md)] pb-[var(--pxd-space-xs)]"
      data-board-stash-regex
    >
      <p
        v-if="parts.length === 0"
        class="m-0 text-[length:var(--pxd-font-micro)] text-muted-foreground"
        data-board-stash-regex-empty
      >
        {{ t('resultBoard.regex.empty') }}
      </p>
      <div v-else-if="parts.length > 1" class="flex items-center gap-[var(--pxd-space-sm)]">
        <button
          type="button"
          class="cursor-pointer self-start border-0 bg-transparent p-0 text-[length:var(--pxd-font-micro)] text-primary hover:underline"
          :aria-expanded="isRegexOpen"
          data-board-stash-regex-parts-toggle
          @click="isRegexOpen = !isRegexOpen"
        >
          {{
            isRegexOpen
              ? t('resultBoard.regex.hide')
              : t('resultBoard.regex.parts', { count: parts.length })
          }}
        </button>
        <span
          v-if="!isRegexOpen && copiedKey === 'part-0'"
          class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-primary"
          data-board-stash-regex-auto-copied
        >
          <Check class="size-[var(--control-icon-sm)]" />
          {{ t('resultBoard.regex.copiedShort') }}
        </span>
      </div>
      <template v-if="isRegexOpen">
        <div
          v-for="(part, index) in parts"
          :key="index"
          class="flex items-start gap-[var(--pxd-space-xs)] rounded-sm border border-border/60 bg-background/60 px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)]"
          data-board-stash-regex-part
        >
          <span
            v-if="parts.length > 1"
            class="shrink-0 pt-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-muted-foreground tabular-nums"
            >{{ t('resultBoard.regex.part', { index: index + 1, count: parts.length }) }}</span
          >
          <code
            class="pxd-scrollbar max-h-[4.8em] min-w-0 flex-1 overflow-y-auto break-all font-mono text-[length:var(--pxd-font-micro)] leading-snug text-foreground/90 select-all"
            >{{ part }}</code
          >
          <Button
            variant="ghost"
            size="icon-sm"
            class="shrink-0"
            :title="t('resultBoard.regex.copy')"
            :aria-label="t('resultBoard.regex.copy')"
            data-board-stash-regex-copy
            @click="handleCopy(part, `part-${index}`)"
          >
            <Check v-if="copiedKey === `part-${index}`" class="text-primary" />
            <Copy v-else />
          </Button>
        </div>
      </template>
      <p
        v-for="warning in warnings"
        :key="warning"
        class="m-0 flex items-start gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-status-warning"
        data-board-stash-regex-warning
      >
        <TriangleAlert class="size-[var(--control-icon-sm)] shrink-0" />
        <span>{{ warning }}</span>
      </p>
    </section>

    <ul class="m-0 list-none p-0">
      <ResultBoardItemRow
        v-for="entry in group.entries"
        :key="entry.id"
        :entry="entry"
        :mark="marks[entry.id]"
        :expanded="board.isExpanded(entry.id)"
        pickable
        :picked="isPicked(entry)"
        :travel-state="travelStates[entry.id]"
      />
    </ul>
  </div>
</template>
