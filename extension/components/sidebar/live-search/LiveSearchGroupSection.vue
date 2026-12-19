<script setup lang="ts">
import { computed } from 'vue';
import {
  ChevronDown,
  Folder,
  MoreHorizontal,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Square,
  Trash2,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import LiveSearchSourceRow from './LiveSearchSourceRow.vue';
import { useLiveSearchConnectionsContext } from './live-search-connections-context';
import type { LiveSearchGroupStats } from './useLiveSearchGroups';
import { t } from '@/utils/i18n';
import {
  PREVIOUS_CONNECTIONS_GROUP_ID,
  SESSION_CONNECTIONS_GROUP_ID,
  type LiveSearchSourceGroup,
} from '@/entrypoints/content/logic/live-search-sources';

const props = defineProps<{
  group: LiveSearchSourceGroup;
  stats: LiveSearchGroupStats;
}>();

const connections = useLiveSearchConnectionsContext();

const isCollapsed = computed(() => connections.isGroupCollapsed(props.group.id));
const isBatchRunning = computed(() => connections.isBatchRunning.value);
const isGroupMenuOpen = computed(() => connections.activeGroupMenuId.value === props.group.id);
const groupMenuTriggerBindings = computed(() =>
  connections.getGroupMenuTriggerBindings(props.group.id),
);

const groupIndentStyle = computed<Record<string, string>>(() => {
  const depth = props.group.depth ?? 0;
  if (depth <= 0) return {} as Record<string, string>;
  const step = '(var(--pxd-space-lg) + var(--pxd-space-md))';
  const sum = Array.from({ length: depth }, () => step).join(' + ');
  return {
    marginLeft: `calc(${sum})`,
  };
});

const quickEnableTitle = computed(() => {
  if (props.group.id === PREVIOUS_CONNECTIONS_GROUP_ID) {
    return t('liveSearch.console.restoreAll');
  }
  if (props.group.id === SESSION_CONNECTIONS_GROUP_ID) {
    return t('liveSearch.primary.enableAll');
  }
  return t('liveSearch.primary.enableGroup');
});
</script>

<template>
  <div
    :data-group-id="group.id"
    :data-group-kind="group.kind"
    :data-parent-id="group.parentId"
    :data-depth="group.depth ?? 0"
    :style="groupIndentStyle"
    data-test="connection-group"
    class="group-container flex flex-col rounded-md border border-border bg-card overflow-hidden shrink-0"
  >
    <!-- 可收合 Group Header + 群組批次選單 [⋯] -->
    <div
      class="group-header-row group relative flex items-center justify-between cursor-pointer select-none border-0 border-solid border-l-2 bg-muted/40 hover:bg-muted/70 px-[var(--pxd-space-md)] py-[var(--pxd-bookmark-row-padding-y)]"
      :class="{
        'border-l-primary': group.id !== PREVIOUS_CONNECTIONS_GROUP_ID,
        'border-l-muted-foreground/60': group.id === PREVIOUS_CONNECTIONS_GROUP_ID,
        'border-b border-border': !isCollapsed && group.items.length > 0,
      }"
    >
      <button
        type="button"
        data-test="connection-group-header"
        :data-group-toggle="group.id"
        :aria-expanded="!isCollapsed"
        class="flex flex-1 min-w-0 items-center justify-between gap-[var(--pxd-space-sm)] text-left cursor-pointer select-none"
        @click="connections.toggleGroupCollapse(group.id)"
      >
        <div class="flex items-center gap-[var(--pxd-space-sm)] min-w-0 flex-1">
          <ChevronDown
            class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground transition-transform duration-150"
            :class="{ '-rotate-90': isCollapsed }"
          />
          <Radio
            v-if="group.id === SESSION_CONNECTIONS_GROUP_ID"
            class="size-[var(--control-icon-sm,14px)] shrink-0 text-primary"
          />
          <RotateCcw
            v-else-if="group.id === PREVIOUS_CONNECTIONS_GROUP_ID"
            class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
          />
          <Folder
            v-else
            class="size-[var(--control-icon-sm,14px)] shrink-0 text-muted-foreground"
          />
          <span
            data-test="connection-group-name"
            class="truncate text-[length:var(--pxd-font-secondary)] font-bold text-foreground"
            :title="group.name"
          >
            {{ group.name }}
          </span>
        </div>

        <div
          data-test="connection-group-count"
          class="shrink-0 flex items-center gap-1 text-[length:var(--pxd-font-caption)] font-mono text-muted-foreground"
        >
          <span>
            {{ stats.enabledCount }} /
            {{ stats.totalCount }}
          </span>
          <template v-if="stats.errorCount > 0">
            <span>·</span>
            <span data-test="connection-group-error-count" class="text-destructive font-medium">
              {{ stats.errorCount }}
              {{ t('liveSearch.primary.error') }}
            </span>
          </template>
        </div>
      </button>

      <!-- 本次連線標題列快捷 [＋ 新增搜尋連線] -->
      <Button
        v-if="group.id === SESSION_CONNECTIONS_GROUP_ID"
        type="button"
        variant="ghost"
        size="icon-sm"
        data-test="btn-group-add-connection"
        :title="t('liveSearch.console.addConnectionTitle')"
        :aria-label="t('liveSearch.console.addConnectionTitle')"
        class="shrink-0 text-muted-foreground hover:text-foreground ml-1"
        @click.stop="connections.openAddConnection()"
      >
        <Plus />
      </Button>

      <!-- 群組快捷啟用操作：若群組或其子樹內存在尚未啟用的項目，直接提供低干擾的快捷啟用操作 -->
      <Button
        v-if="stats.hasEnableable"
        type="button"
        variant="ghost"
        size="icon-sm"
        :data-test="`btn-group-quick-enable-${group.id}`"
        :title="quickEnableTitle"
        :aria-label="quickEnableTitle"
        class="shrink-0 text-primary hover:text-primary hover:bg-primary/10 ml-1"
        :disabled="isBatchRunning"
        @click.stop="connections.batchEnableGroup(group.id)"
      >
        <Play />
      </Button>

      <DropdownMenu
        :open="isGroupMenuOpen"
        @update:open="(open) => connections.setGroupMenuOpen(group.id, open)"
      >
        <DropdownMenuTrigger as-child>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            :data-test="`btn-group-menu-${group.id}`"
            :title="t('liveSearch.primary.groupBatchAction')"
            :aria-label="t('liveSearch.primary.groupBatchAction')"
            class="shrink-0 text-muted-foreground hover:text-foreground ml-1"
            :disabled="isBatchRunning"
            v-bind="groupMenuTriggerBindings"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end">
          <template v-if="group.id === PREVIOUS_CONNECTIONS_GROUP_ID">
            <DropdownMenuItem
              :data-test="`btn-group-enable-all-${group.id}`"
              :disabled="isBatchRunning"
              class="group"
              @click="connections.batchEnableGroup(group.id)"
            >
              <RotateCcw
                class="text-primary group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                aria-hidden="true"
              />
              {{ t('liveSearch.console.restoreAll') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :data-test="`btn-group-clear-${group.id}`"
              :disabled="isBatchRunning"
              variant="destructive"
              @click="connections.clearPreviousConnections()"
            >
              <Trash2 aria-hidden="true" />
              {{ t('liveSearch.primary.clearPreviousRecords') }}
            </DropdownMenuItem>
          </template>
          <template v-else-if="group.id === SESSION_CONNECTIONS_GROUP_ID">
            <DropdownMenuItem
              :data-test="`btn-group-enable-all-${group.id}`"
              :disabled="isBatchRunning"
              class="group"
              @click="connections.batchEnableGroup(group.id)"
            >
              <Play
                class="text-primary group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                aria-hidden="true"
              />
              {{ t('liveSearch.primary.enableAll') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :data-test="`btn-group-stop-all-${group.id}`"
              :disabled="isBatchRunning"
              class="group"
              @click="connections.batchStopGroup(group.id)"
            >
              <Square
                class="text-muted-foreground group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                aria-hidden="true"
              />
              {{ t('liveSearch.primary.stopAll') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :data-test="`btn-group-clear-stopped-${group.id}`"
              :disabled="isBatchRunning || !stats.hasStopped"
              variant="destructive"
              @click="connections.clearStoppedSessionConnections()"
            >
              <Trash2 aria-hidden="true" />
              {{ t('liveSearch.console.removeStopped') }}
            </DropdownMenuItem>
          </template>
          <template v-else>
            <DropdownMenuItem
              :data-test="`btn-group-enable-all-${group.id}`"
              :disabled="isBatchRunning"
              class="group"
              @click="connections.batchEnableGroup(group.id)"
            >
              <Play
                class="text-primary group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                aria-hidden="true"
              />
              {{
                group.kind === 'custom'
                  ? t('liveSearch.primary.enableAllInGroup')
                  : t('liveSearch.primary.enableAllInFolder')
              }}
            </DropdownMenuItem>
            <DropdownMenuItem
              :data-test="`btn-group-stop-all-${group.id}`"
              :disabled="isBatchRunning"
              class="group"
              @click="connections.batchStopGroup(group.id)"
            >
              <Square
                class="text-muted-foreground group-focus:text-accent-foreground group-data-[highlighted]:text-current"
                aria-hidden="true"
              />
              {{
                group.kind === 'custom'
                  ? t('liveSearch.primary.stopAllInGroup')
                  : t('liveSearch.primary.stopAllInFolder')
              }}
            </DropdownMenuItem>
          </template>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <!-- Group Items (收合時隱藏；若該層無 direct items 亦不渲染空區塊) -->
    <div
      v-if="!isCollapsed && group.items.length > 0"
      data-test="connection-group-items"
      class="flex flex-col gap-[var(--pxd-space-xs)] px-[var(--pxd-space-xs)] py-[var(--pxd-bookmark-folder-body-padding-y)] bg-background"
    >
      <LiveSearchSourceRow v-for="item in group.items" :key="item.id" :item="item" :group="group" />
    </div>
  </div>
</template>
