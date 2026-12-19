<script setup lang="ts">
import { computed, onUnmounted, watch } from 'vue';
import { Check, ChevronDown, Folder, Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollBar,
} from '@/components/ui/scroll-area';
import type {
  LiveSearchSourceController,
  LiveSearchSourceSnapshot,
} from '@/entrypoints/content/logic/live-search-sources';
import { FORM_INDICATOR_SPECS } from '@/lib/tokens';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import { resolveBatchEnableToast } from '../live-search-presentation';
import { useBookmarkPickerState } from './useBookmarkPickerState';

const { open, sourceController, sourceSnapshot, currentLeagueDisplay, isSubmitting } = defineProps<{
  open: boolean;
  sourceController: LiveSearchSourceController | null;
  sourceSnapshot: Readonly<LiveSearchSourceSnapshot> | null;
  currentLeagueDisplay: string;
  isSubmitting: boolean;
}>();

const emit = defineEmits<{
  'update:submitting': [submitting: boolean];
  cancel: [];
  success: [sourceId?: string];
}>();

const snapshotRef = computed(() => sourceSnapshot);
const {
  pickerSearchQuery,
  selectedBookmarkIds,
  bookmarkGroups,
  filteredBookmarkGroups,
  isItemSelectable,
  getItemBadge,
  getGroupDisplayPath,
  getGroupSelectableItems,
  isGroupAllSelected,
  isBookmarkSelected,
  isDuplicateCanonicalSelected,
  isBookmarkInSessionPaused,
  isPickerGroupCollapsed,
  togglePickerGroupCollapse,
  toggleBookmarkSelection,
  toggleGroupSelection,
  collectDedupedSelectedIds,
  resetPicker,
} = useBookmarkPickerState(snapshotRef);

watch(
  () => open,
  () => {
    resetPicker();
  },
);

onUnmounted(() => {
  resetPicker();
});

async function handleEnableSelectedBookmarks() {
  if (isSubmitting || selectedBookmarkIds.value.size === 0) return;
  if (!sourceController || typeof sourceController.enableMany !== 'function') {
    return;
  }

  emit('update:submitting', true);
  try {
    const ids = collectDedupedSelectedIds();
    const outcome = await sourceController.enableMany(ids);
    const toast = resolveBatchEnableToast(outcome);
    dispatchPoeEvent('poexd-toast', {
      message: toast.message,
      tone: toast.tone,
      durationMs: 3000,
    });
    if (outcome.succeeded > 0 || !outcome.rejectReason) {
      resetPicker();
      emit('success', ids[0]);
    }
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : t('liveSearch.tempDialog.enableBookmarksFailed');
    dispatchPoeEvent('poexd-toast', {
      message: msg,
      tone: 'error',
      durationMs: 3000,
    });
  } finally {
    emit('update:submitting', false);
  }
}
</script>

<template>
  <div
    data-test="bookmark-picker-panel"
    class="flex flex-col gap-[var(--pxd-space-sm)] w-full min-w-0"
  >
    <div class="relative flex items-center shrink-0">
      <Search
        class="pointer-events-none absolute left-2.5 size-[var(--control-icon-sm,14px)] text-muted-foreground"
      />
      <Input
        v-model="pickerSearchQuery"
        type="text"
        size="sm"
        data-test="bookmark-picker-search"
        :placeholder="t('bookmark.search.placeholder')"
        class="w-full pl-8 pr-7 text-[length:var(--pxd-font-caption)]"
        @keydown.esc="runIfNotComposing($event, () => emit('cancel'), { stop: true })"
      />
      <Button
        v-if="pickerSearchQuery"
        type="button"
        variant="ghost"
        size="icon-sm"
        class="absolute right-1"
        :title="t('common.clearSearch')"
        @click="pickerSearchQuery = ''"
      >
        <X />
      </Button>
    </div>

    <ScrollAreaRoot class="relative w-full overflow-hidden shrink-0">
      <ScrollAreaViewport data-test="bookmark-picker-list" class="max-h-[280px] w-full pr-1">
        <div class="flex flex-col gap-[var(--pxd-bookmark-tree-gap)]">
          <div
            v-if="filteredBookmarkGroups.length === 0"
            data-test="bookmark-picker-empty"
            class="shrink-0 py-6 px-3 text-center text-[length:var(--pxd-font-caption)] text-muted-foreground border border-dashed border-border rounded-md"
          >
            {{
              bookmarkGroups.length === 0
                ? t('liveSearch.tempDialog.noBookmarksInLeague', {
                    league: currentLeagueDisplay,
                  })
                : t('liveSearch.tempDialog.noBookmarksMatching')
            }}
          </div>

          <div
            v-for="group in filteredBookmarkGroups"
            :key="group.id"
            :data-picker-group-id="group.id"
            data-test="bookmark-picker-group"
            class="shrink-0 flex flex-col rounded-md border border-border bg-card"
          >
            <div
              class="shrink-0 w-full min-h-[var(--control-height-sm,28px)] flex items-center justify-between gap-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] py-[var(--pxd-bookmark-row-padding-y)] bg-muted/40 hover:bg-muted/70 rounded-t-md"
            >
              <button
                type="button"
                :data-test="`picker-group-toggle-${group.id}`"
                class="shrink-0 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                :title="
                  isGroupAllSelected(group.id)
                    ? t('liveSearch.tempDialog.deselectAllFolder')
                    : t('liveSearch.tempDialog.selectAllFolder')
                "
                :disabled="getGroupSelectableItems(group.id).length === 0"
                @click.stop="toggleGroupSelection(group.id)"
              >
                <span
                  class="flex shrink-0 items-center justify-center rounded-sm border"
                  :class="[
                    FORM_INDICATOR_SPECS.checkbox.sizeClass,
                    isGroupAllSelected(group.id)
                      ? 'bg-primary border-primary text-primary-foreground'
                      : 'border-border bg-background',
                  ]"
                >
                  <Check
                    v-if="isGroupAllSelected(group.id)"
                    :class="FORM_INDICATOR_SPECS.checkbox.indicatorClass"
                  />
                </span>
              </button>

              <button
                type="button"
                :data-test="`picker-group-collapse-${group.id}`"
                :aria-expanded="!isPickerGroupCollapsed(group.id)"
                class="flex items-center justify-between gap-[var(--pxd-space-sm)] min-w-0 flex-1 text-left cursor-pointer"
                @click="togglePickerGroupCollapse(group.id)"
              >
                <div class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1">
                  <Folder
                    class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
                  />
                  <span class="truncate text-[length:var(--pxd-font-caption)] font-semibold">
                    {{ getGroupDisplayPath(group) }}
                  </span>
                </div>
                <div class="shrink-0 flex items-center gap-1">
                  <span class="text-[length:var(--pxd-font-micro)] text-muted-foreground font-mono">
                    {{ t('liveSearch.tempDialog.itemCount', { count: group.items.length }) }}
                  </span>
                  <ChevronDown
                    class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground transition-transform duration-150"
                    :class="{ '-rotate-90': isPickerGroupCollapsed(group.id) }"
                  />
                </div>
              </button>
            </div>

            <div
              v-if="!isPickerGroupCollapsed(group.id) && group.items.length > 0"
              class="shrink-0 flex flex-col divide-y divide-border/40 px-[var(--pxd-space-sm)] py-[var(--pxd-bookmark-folder-body-padding-y)]"
            >
              <button
                v-for="item in group.items"
                :key="item.id"
                type="button"
                :data-test="`picker-bookmark-${item.id}`"
                class="shrink-0 w-full min-h-[var(--control-height-sm,28px)] flex items-center justify-between gap-[var(--pxd-space-sm)] py-[var(--pxd-bookmark-row-padding-y)] px-[var(--pxd-space-xs)] rounded-sm text-left transition-colors"
                :class="
                  isItemSelectable(item.id)
                    ? 'hover:bg-muted/50 cursor-pointer'
                    : 'opacity-55 cursor-not-allowed'
                "
                :disabled="!isItemSelectable(item.id)"
                @click="toggleBookmarkSelection(item)"
              >
                <div class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1">
                  <span
                    class="flex shrink-0 items-center justify-center rounded-sm border"
                    :class="[
                      FORM_INDICATOR_SPECS.checkbox.sizeClass,
                      isBookmarkSelected(item.id)
                        ? 'bg-primary border-primary text-primary-foreground'
                        : 'border-border bg-background',
                    ]"
                  >
                    <Check
                      v-if="isBookmarkSelected(item.id)"
                      :class="FORM_INDICATOR_SPECS.checkbox.indicatorClass"
                    />
                  </span>
                  <img
                    v-if="item.coverImageUrl"
                    :src="item.coverImageUrl"
                    class="size-[var(--control-height-sm)] shrink-0 object-contain"
                    alt=""
                  />
                  <span class="truncate text-[length:var(--pxd-font-caption)]">
                    {{ item.name }}
                  </span>
                </div>
                <span
                  v-if="!isItemSelectable(item.id)"
                  class="shrink-0 text-[length:var(--pxd-font-micro)] text-status-success font-medium"
                >
                  {{ getItemBadge(item.id) }}
                </span>
                <span
                  v-else-if="isDuplicateCanonicalSelected(item)"
                  class="shrink-0 text-[length:var(--pxd-font-micro)] text-muted-foreground font-medium"
                >
                  {{ t('liveSearch.tempDialog.duplicateUrl') }}
                </span>
                <span
                  v-else-if="isBookmarkInSessionPaused(item)"
                  data-test="picker-bookmark-in-session"
                  class="shrink-0 text-[length:var(--pxd-font-micro)] text-muted-foreground font-medium"
                >
                  {{ t('liveSearch.tempDialog.alreadyInSession') }}
                </span>
              </button>
            </div>
          </div>
        </div>
      </ScrollAreaViewport>
      <ScrollBar />
      <ScrollAreaCorner />
    </ScrollAreaRoot>

    <DialogFooter
      class="flex items-center justify-between gap-[var(--pxd-space-xs)] mt-[var(--pxd-space-xs)] shrink-0"
    >
      <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground font-mono">
        {{ t('liveSearch.tempDialog.selectedCount', { count: selectedBookmarkIds.size }) }}
      </span>
      <div class="flex items-center gap-[var(--pxd-space-xs)]">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-test="btn-picker-cancel"
          :disabled="isSubmitting"
          @click="emit('cancel')"
        >
          {{ t('common.cancel') }}
        </Button>
        <Button
          type="button"
          size="sm"
          data-test="btn-enable-selected-bookmarks"
          :disabled="isSubmitting || selectedBookmarkIds.size === 0"
          @click="handleEnableSelectedBookmarks"
        >
          {{
            isSubmitting
              ? t('liveSearch.tempDialog.starting')
              : t('liveSearch.tempDialog.enableSelected', { count: selectedBookmarkIds.size })
          }}
        </Button>
      </div>
    </DialogFooter>
  </div>
</template>
