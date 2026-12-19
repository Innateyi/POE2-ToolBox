<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { ChevronRight, Bookmark as BookmarkIcon } from '@lucide/vue';
import FolderIcon from './FolderIcon.vue';
import type { BookmarkTransferPlanFolderNode } from '@/utils/bookmark-transfer';
import type { PoeVersion } from '@/utils/trade-context';
import { t } from '@/utils/i18n';

const {
  node,
  gameVersion,
  showOnlyChanged = false,
  expandAll = false,
} = defineProps<{
  node: BookmarkTransferPlanFolderNode;
  gameVersion?: PoeVersion;
  showOnlyChanged?: boolean;
  expandAll?: boolean;
}>();

const isExpanded = shallowRef(expandAll);

watch(
  () => expandAll,
  (next) => {
    isExpanded.value = next;
  },
);

const toggleExpand = () => {
  isExpanded.value = !isExpanded.value;
};

function hasNodeChanges(target: BookmarkTransferPlanFolderNode): boolean {
  if (target.status === 'create' || target.status === 'delete') return true;
  if (target.appearanceChanged) return true;
  if (
    target.bookmarks.some(
      (b) =>
        b.status === 'create' ||
        b.status === 'delete' ||
        b.status === 'skip' ||
        b.status === 'update',
    )
  ) {
    return true;
  }
  return target.folders.some(hasNodeChanges);
}

const shouldRender = computed(() => {
  if (!showOnlyChanged) return true;
  return hasNodeChanges(node);
});

const displayedBookmarks = computed(() => {
  if (!showOnlyChanged) return node.bookmarks;
  return node.bookmarks.filter(
    (b) =>
      b.status === 'create' ||
      b.status === 'delete' ||
      b.status === 'skip' ||
      b.status === 'update',
  );
});

const changeSummaryBadge = computed(() => {
  const createdCount = node.bookmarks.filter((b) => b.status === 'create').length;
  const updatedCount = node.bookmarks.filter((b) => b.status === 'update').length;
  const deletedCount = node.bookmarks.filter((b) => b.status === 'delete').length;
  const skippedCount = node.bookmarks.filter((b) => b.status === 'skip').length;

  const parts: string[] = [];
  if (createdCount > 0) parts.push(`+${createdCount}`);
  if (updatedCount > 0) parts.push(t('bookmarkImport.diff.updated', { count: updatedCount }));
  if (deletedCount > 0) parts.push(`-${deletedCount}`);
  if (skippedCount > 0) parts.push(t('bookmarkImport.diff.skipped', { count: skippedCount }));
  if (node.appearanceChanged) parts.push(t('bookmarkImport.diff.appearanceChanged'));

  return parts.join(', ');
});
</script>

<template>
  <div v-if="shouldRender" class="folder-diff-node select-none text-[length:var(--pxd-font-body)]">
    <!-- 資料夾列 -->
    <div
      class="folder-diff-header flex items-center justify-between py-[var(--pxd-space-xs)] px-[var(--pxd-space-sm)] rounded hover:bg-accent/40 cursor-pointer transition-colors"
      @click="toggleExpand"
    >
      <div class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1">
        <ChevronRight
          class="size-[var(--control-icon-sm,14px)] text-muted-foreground shrink-0 transition-transform duration-150"
          :class="{ 'rotate-90': isExpanded }"
        />
        <FolderIcon
          :icon="node.icon"
          :color="node.color"
          :game-version="gameVersion"
          :open="isExpanded"
        />
        <span class="font-medium truncate" :title="node.name">{{ node.name }}</span>
      </div>

      <div class="flex items-center gap-[var(--pxd-space-sm)] shrink-0 ml-[var(--pxd-space-md)]">
        <span
          v-if="node.status === 'create'"
          class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-primary/10 text-primary border border-primary/20"
        >
          {{ t('bookmarkImport.diff.statusCreate') }}
        </span>
        <span
          v-else-if="node.status === 'delete'"
          class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-destructive/15 text-destructive border border-destructive/30"
        >
          {{ t('common.delete') }}
        </span>
        <span
          v-else
          class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-muted text-muted-foreground border border-border"
        >
          {{ t('bookmarkImport.diff.statusKeep') }}
        </span>

        <span
          v-if="changeSummaryBadge"
          class="text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          {{ changeSummaryBadge }}
        </span>
      </div>
    </div>

    <!-- 展開後的子資料夾與書籤 -->
    <div
      v-if="isExpanded"
      class="folder-diff-children flex flex-col gap-[var(--pxd-space-xs)] mt-[var(--pxd-space-xs)] pl-[var(--pxd-space-lg)]"
    >
      <!-- 子資料夾遞迴 -->
      <BookmarkImportDiffNode
        v-for="child in node.folders"
        :key="child.id || child.name"
        :node="child"
        :game-version="gameVersion"
        :show-only-changed="showOnlyChanged"
        :expand-all="expandAll"
      />

      <!-- 書籤列表 -->
      <div
        v-for="bm in displayedBookmarks"
        :key="bm.url + bm.name + bm.status"
        class="bookmark-diff-row flex items-center justify-between py-[var(--pxd-space-xs)] pr-[var(--pxd-space-sm)] pl-[var(--pxd-space-lg)] rounded hover:bg-accent/20 transition-colors"
      >
        <div class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1">
          <BookmarkIcon
            class="size-[var(--control-icon-sm,14px)] text-muted-foreground/70 shrink-0"
          />
          <span class="truncate text-foreground/90" :title="bm.name">{{ bm.name }}</span>
        </div>

        <div class="shrink-0 ml-[var(--pxd-space-md)]">
          <span
            v-if="bm.status === 'create'"
            class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-primary/10 text-primary border border-primary/20"
          >
            {{ t('bookmarkImport.diff.statusCreate') }}
          </span>
          <span
            v-else-if="bm.status === 'delete'"
            class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-destructive/15 text-destructive border border-destructive/30"
          >
            {{ t('common.delete') }}
          </span>
          <span
            v-else-if="bm.status === 'update'"
            class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-accent text-accent-foreground border border-border"
          >
            {{ t('bookmarkImport.diff.statusUpdateCover') }}
          </span>
          <span
            v-else-if="bm.status === 'skip'"
            class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] font-medium bg-muted text-muted-foreground/80 border border-border"
          >
            {{ t('bookmarkImport.diff.statusSkip') }}
          </span>
          <span
            v-else
            class="px-1.5 py-0.5 rounded text-[length:var(--pxd-font-caption)] text-muted-foreground/70"
          >
            {{ t('bookmarkImport.diff.statusKeep') }}
          </span>
        </div>
      </div>

      <div
        v-if="node.folders.length === 0 && displayedBookmarks.length === 0"
        class="py-[var(--pxd-space-xs)] pr-[var(--pxd-space-sm)] pl-[var(--pxd-space-lg)] text-[length:var(--pxd-font-secondary)] text-muted-foreground/60"
      >
        {{ t('bookmarkImport.diff.empty') }}
      </div>
    </div>
  </div>
</template>
