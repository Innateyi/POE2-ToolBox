<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  ExternalLink,
  Eye,
  Link2,
  MoreVertical,
  Trash2,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { BookmarkCollectionGroup } from '@/utils/bookmark-collection';
import type { FlattenedFolderTarget } from '@/utils/bookmark-folder-tree';
import { t } from '@/utils/i18n';
import type { SearchEntryClickAction } from '@/utils/preferences-contract';
import type { HistoryEntry } from '@/utils/search-records';
import FolderIcon from './FolderIcon.vue';
import { getFolderItemIndentLevel } from './bookmark-tree';
import type { HistoryRowView } from './history-presentation';
import { IDLE_ROW_CLASS, SELECTED_ROW_CLASS } from './row-state-classes';

const {
  row,
  isPreviewActive,
  isMenuOpen,
  historyClickAction,
  hasBookmarkedHistory,
  flattenedBookmarkFolders,
} = defineProps<{
  row: HistoryRowView;
  isPreviewActive: boolean;
  isMenuOpen: boolean;
  historyClickAction: SearchEntryClickAction;
  hasBookmarkedHistory: boolean;
  flattenedBookmarkFolders: readonly FlattenedFolderTarget<BookmarkCollectionGroup>[];
}>();

const emit = defineEmits<{
  primaryClick: [entry: HistoryEntry, event: Event];
  open: [url: string];
  openNewTab: [url: string];
  togglePreview: [entry: HistoryEntry, event: Event];
  'update:menuOpen': [open: boolean];
  saveToBookmark: [entry: HistoryEntry, folderId?: string];
  copyLink: [url: string];
  delete: [entryId: string];
}>();

// 延遲掛載操作列：歷史列表一多時避免每列初次都建立按鈕與 DropdownMenu，首次 hover / focus 才建立
const actionsActivated = shallowRef(false);

const activateActions = () => {
  if (!actionsActivated.value) {
    actionsActivated.value = true;
  }
};

const showRowActions = computed(() => actionsActivated.value || isMenuOpen || isPreviewActive);

const rowStateClass = computed(() =>
  isPreviewActive || row.isCurrent ? SELECTED_ROW_CLASS : ['bg-card', IDLE_ROW_CLASS],
);

const handleMenuOpenChange = (open: boolean) => {
  if (open) activateActions();
  emit('update:menuOpen', open);
};
</script>

<template>
  <div
    :data-history-id="row.entry.id"
    :data-current="row.isCurrent ? 'true' : undefined"
    :data-preview="isPreviewActive ? 'true' : undefined"
    :class="rowStateClass"
    class="history-row-item group relative flex items-center justify-between gap-[var(--pxd-space-sm)] rounded-md border border-border px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-secondary)] transition-colors"
    @pointerenter="activateActions"
    @focusin="activateActions"
  >
    <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-md)]">
      <div
        v-if="row.entry.icon"
        class="flex size-[var(--control-height-sm)] shrink-0 items-center justify-center"
      >
        <img :src="row.entry.icon" class="size-[var(--control-height-sm)] object-contain" />
      </div>
      <div
        v-else
        class="flex size-[var(--control-height-sm)] shrink-0 items-center justify-center rounded-sm border border-border bg-muted"
      >
        <span class="text-[length:var(--pxd-font-micro)] font-bold text-muted-foreground">?</span>
      </div>
      <div class="flex min-w-0 flex-1 flex-col pr-[var(--pxd-space-xs)]">
        <a
          :href="row.entry.url"
          :aria-current="row.isCurrent ? 'page' : undefined"
          @click.prevent="emit('primaryClick', row.entry, $event)"
          :class="row.isCurrent ? 'text-primary font-semibold' : 'text-foreground'"
          class="min-w-0 truncate text-[length:var(--pxd-font-body)] hover:text-primary no-underline"
          :title="row.name"
        >
          {{ row.name }}
        </a>
        <span
          v-if="row.criteriaHint"
          data-test="history-criteria-hint"
          class="min-w-0 truncate text-[length:var(--pxd-font-caption)] text-muted-foreground"
          :title="row.criteriaHint"
        >
          {{ row.criteriaHint }}
        </span>
      </div>
      <div
        data-test="history-row-meta"
        class="flex shrink-0 items-center gap-[var(--pxd-space-sm)] group-hover:hidden group-has-[[data-state=open]]:hidden"
      >
        <span
          v-if="row.isLive"
          data-test="history-live-badge"
          class="shrink-0 rounded-sm bg-primary/15 px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] font-medium text-primary"
        >
          {{ t('history.row.liveBadge') }}
        </span>
        <span
          v-if="row.otherLeague"
          data-test="history-league-badge"
          class="shrink-0 max-w-[7.5em] truncate rounded-sm bg-muted px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] text-muted-foreground"
          :title="t('history.row.otherLeagueTooltip', { league: row.otherLeague })"
        >
          {{ row.otherLeague }}
        </span>
        <span
          v-if="row.isLegacy"
          class="legacy-search-badge shrink-0 text-[length:var(--pxd-font-micro)] text-destructive"
          :title="t('history.invalidTooltip')"
          >{{ t('common.invalid') }}</span
        >
        <span
          data-test="history-timestamp"
          class="shrink-0 text-right leading-none tabular-nums text-[length:var(--pxd-font-micro)] text-muted-foreground"
        >
          {{ row.formattedTime }}
        </span>
        <span
          v-if="hasBookmarkedHistory"
          data-test="history-bookmarked-slot"
          :aria-hidden="row.bookmarked ? undefined : 'true'"
          class="inline-flex size-[var(--control-icon-sm,14px)] shrink-0 items-center justify-center"
        >
          <span
            v-if="row.bookmarked"
            data-test="history-bookmarked-indicator"
            class="inline-flex items-center text-primary"
            :title="t('history.row.bookmarked')"
            :aria-label="t('history.row.bookmarked')"
          >
            <BookmarkCheck class="size-[var(--control-icon-sm,14px)]" />
          </span>
        </span>
      </div>
    </div>

    <div
      v-if="showRowActions"
      class="history-row-actions hidden shrink-0 items-center gap-[var(--pxd-space-xs)] group-hover:flex group-has-[[data-state=open]]:flex"
    >
      <Button
        v-if="historyClickAction === 'preview'"
        variant="ghost"
        size="icon-sm"
        :title="t('common.openSearch')"
        data-test="history-open"
        @click.stop="emit('open', row.entry.url)"
      >
        <ArrowRight />
      </Button>
      <Button
        v-else
        variant="ghost"
        size="icon-sm"
        :class="isPreviewActive ? 'text-primary bg-primary/15' : undefined"
        :title="t('common.searchPreview')"
        data-test="history-preview-toggle"
        @click.stop="emit('togglePreview', row.entry, $event)"
      >
        <Eye />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        :title="t('common.openNewTab')"
        @click.stop="emit('openNewTab', row.entry.url)"
      >
        <ExternalLink />
      </Button>
      <DropdownMenu :open="isMenuOpen" @update:open="handleMenuOpenChange">
        <DropdownMenuTrigger as-child>
          <Button
            variant="ghost"
            size="icon-sm"
            :title="t('bookmark.folder.menuTitle')"
            :aria-label="t('bookmark.folder.menuTitle')"
            data-test="history-row-menu"
            @click.stop
          >
            <MoreVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent v-if="isMenuOpen" align="end">
          <DropdownMenuSub v-if="flattenedBookmarkFolders.length > 1 && !row.bookmarked">
            <DropdownMenuSubTrigger :disabled="row.isLegacy" data-test="history-bookmark-picker">
              <BookmarkPlus class="text-muted-foreground" />
              {{ t('common.addToBookmarks') }}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
              class="w-[var(--pxd-menu-sub-width,192px)] overflow-y-auto pxd-scrollbar"
            >
              <DropdownMenuItem
                v-for="item in flattenedBookmarkFolders"
                :key="item.folder.id"
                data-test="history-bookmark-folder-option"
                @click="emit('saveToBookmark', row.entry, item.folder.id)"
              >
                <span
                  v-if="getFolderItemIndentLevel(item.depth) > 0"
                  class="flex shrink-0 items-center -mr-[var(--control-gap-sm)]"
                  aria-hidden="true"
                >
                  <span
                    v-for="step in getFolderItemIndentLevel(item.depth)"
                    :key="step"
                    class="w-[var(--pxd-space-md)] shrink-0"
                  />
                </span>
                <FolderIcon :icon="item.folder.icon" :color="item.folder.color" />
                <span class="min-w-0 flex-1 truncate">{{ item.folder.name }}</span>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            v-else
            :disabled="row.isLegacy || row.bookmarked"
            data-test="history-bookmark-add"
            @click="emit('saveToBookmark', row.entry)"
          >
            <BookmarkCheck v-if="row.bookmarked" class="text-primary" />
            <BookmarkPlus v-else class="text-muted-foreground" />
            {{ row.bookmarked ? t('history.row.bookmarked') : t('common.addToBookmarks') }}
          </DropdownMenuItem>
          <DropdownMenuItem data-test="history-copy-link" @click="emit('copyLink', row.entry.url)">
            <Link2 class="text-muted-foreground" />
            {{ t('history.row.copyLink') }}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            data-test="history-delete"
            @click="emit('delete', row.entry.id)"
          >
            <Trash2 class="text-destructive" />
            {{ t('history.row.delete') }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
</template>
