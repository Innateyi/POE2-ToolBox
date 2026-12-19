<script setup lang="ts">
import { computed, onUnmounted, shallowRef, watch } from 'vue';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  formatLiveSearchDisplayLeague,
  type LiveSearchSourceController,
  type LiveSearchSourceSnapshot,
} from '@/entrypoints/content/logic/live-search-sources';
import { t } from '@/utils/i18n';
import BookmarkPickerTab from './live-search/BookmarkPickerTab.vue';
import TemporaryUrlTab from './live-search/TemporaryUrlTab.vue';

const { open = false, sourceController = null } = defineProps<{
  open?: boolean;
  sourceController?: LiveSearchSourceController | null;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  success: [sourceId?: string];
}>();

const activeMode = shallowRef<'bookmarks' | 'url'>('url');
const isSubmitting = shallowRef(false);
const sourceSnapshot = shallowRef<Readonly<LiveSearchSourceSnapshot> | null>(null);

let unsubSource: (() => void) | null = null;

function bindSourceController(ctrl: LiveSearchSourceController | null | undefined) {
  unsubSource?.();
  unsubSource = null;
  if (ctrl && typeof ctrl.read === 'function') {
    sourceSnapshot.value = ctrl.read();
    if (typeof ctrl.subscribe === 'function') {
      unsubSource = ctrl.subscribe((snap) => {
        sourceSnapshot.value = snap;
      });
    }
  } else {
    sourceSnapshot.value = null;
  }
}

watch(
  () => sourceController,
  (ctrl) => {
    bindSourceController(ctrl);
  },
  { immediate: true },
);

const currentLeagueDisplay = computed(() => {
  const league = sourceSnapshot.value?.selectedLeague || 'Standard';
  return formatLiveSearchDisplayLeague(league);
});

const hasBookmarks = computed(() =>
  (sourceSnapshot.value?.groups ?? []).some(
    (g) => (g.kind ?? 'bookmark') === 'bookmark' && g.items.length > 0,
  ),
);

function syncDefaultMode() {
  isSubmitting.value = false;
  activeMode.value = hasBookmarks.value ? 'bookmarks' : 'url';
}

watch(
  () => open,
  (isOpen) => {
    if (isOpen) {
      bindSourceController(sourceController);
    }
    syncDefaultMode();
  },
);

function handleOpenUpdate(nextOpen: boolean) {
  if (!nextOpen) {
    if (isSubmitting.value) return;
    syncDefaultMode();
  }
  emit('update:open', nextOpen);
}

function handleCancel() {
  if (isSubmitting.value) return;
  syncDefaultMode();
  emit('update:open', false);
}

function handleSuccess(sourceId?: string) {
  syncDefaultMode();
  emit('success', sourceId);
  emit('update:open', false);
}

onUnmounted(() => {
  unsubSource?.();
  unsubSource = null;
});
</script>

<template>
  <Dialog :open="open" @update:open="handleOpenUpdate">
    <DialogContent
      layer="system"
      class="flex h-auto max-h-[min(var(--pxd-temporary-search-dialog-max-height,560px),calc(100vh-32px))] w-[var(--pxd-temporary-search-dialog-width)] max-w-[calc(100vw-32px)] flex-col gap-[var(--pxd-space-md)] p-[var(--pxd-pane-padding)]"
    >
      <div
        data-test="temporary-search-dialog"
        class="flex flex-col gap-[var(--pxd-space-md)] w-full min-w-0"
      >
        <DialogHeader class="shrink-0 text-left pr-[var(--pxd-space-2xl)]">
          <DialogTitle
            class="text-[length:var(--pxd-font-section-title)] font-bold tracking-[0.5px]"
          >
            {{ t('liveSearch.console.addConnectionTitle') }}
          </DialogTitle>
          <DialogDescription
            class="text-[length:var(--pxd-font-caption)] text-muted-foreground m-0"
          >
            {{ t('liveSearch.tempDialog.desc', { league: currentLeagueDisplay }) }}
          </DialogDescription>
        </DialogHeader>

        <!-- 模式切換 Tabs -->
        <div
          data-test="add-connection-mode-tabs"
          class="grid grid-cols-2 gap-[var(--pxd-space-xs)] rounded-md bg-muted/50 p-1 shrink-0"
        >
          <button
            type="button"
            data-test="tab-bookmarks"
            class="px-2.5 py-1 rounded-sm text-[length:var(--pxd-font-caption)] font-medium transition-colors cursor-pointer"
            :class="
              activeMode === 'bookmarks'
                ? 'bg-background text-foreground shadow-sm font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="activeMode = 'bookmarks'"
          >
            {{ t('liveSearch.console.tabBookmarks') }}
          </button>
          <button
            type="button"
            data-test="tab-url"
            class="px-2.5 py-1 rounded-sm text-[length:var(--pxd-font-caption)] font-medium transition-colors cursor-pointer"
            :class="
              activeMode === 'url'
                ? 'bg-background text-foreground shadow-sm font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="activeMode = 'url'"
          >
            {{ t('liveSearch.console.tabUrl') }}
          </button>
        </div>

        <!-- Tab 1: 從書籤挑選 -->
        <BookmarkPickerTab
          v-show="activeMode === 'bookmarks'"
          :open="open"
          :source-controller="sourceController"
          :source-snapshot="sourceSnapshot"
          :current-league-display="currentLeagueDisplay"
          :is-submitting="isSubmitting"
          @update:submitting="isSubmitting = $event"
          @cancel="handleCancel"
          @success="handleSuccess"
        />

        <!-- Tab 2: 輸入搜尋網址 -->
        <TemporaryUrlTab
          v-show="activeMode === 'url'"
          :open="open"
          :active="activeMode === 'url'"
          :source-controller="sourceController"
          :is-submitting="isSubmitting"
          @update:submitting="isSubmitting = $event"
          @cancel="handleCancel"
          @success="handleSuccess"
        />
      </div>
    </DialogContent>
  </Dialog>
</template>
