<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight, Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t, type I18nKey } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import { translateFilterGroup, translateFilterKey } from '@/utils/trade-label-resolver';
import {
  formatFilterValue,
  type SocketFilterColor,
  type SocketFilterColorCount,
} from '@/utils/trade-stat-dictionary';
import type { ExtractedFilterItem } from '@/utils/trade-url-codec';
import { PREVIEW_CARD_CLASS, PREVIEW_STAT_ROW_CLASS } from '../item-preview/preview-classes';

export interface DisplayedFilterItem extends ExtractedFilterItem {
  socketColors: SocketFilterColorCount[];
  socketRange: string;
}

export interface DisplayedFilterGroup {
  key: string;
  filters: DisplayedFilterItem[];
}

const { group, gameVersion, collapsed, canOverlay, overlayBusy } = defineProps<{
  group: DisplayedFilterGroup;
  gameVersion: PoeVersion | undefined;
  collapsed: boolean;
  canOverlay: boolean;
  overlayBusy: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
  overlay: [];
}>();

const SOCKET_COLOR_I18N_KEYS: Readonly<Record<SocketFilterColor, I18nKey>> = {
  r: 'searchPreview.socket.r',
  g: 'searchPreview.socket.g',
  b: 'searchPreview.socket.b',
  w: 'searchPreview.socket.w',
  a: 'searchPreview.socket.a',
  d: 'searchPreview.socket.d',
};

function socketColorLabel(color: SocketFilterColor, count: number | string): string {
  return `${t(SOCKET_COLOR_I18N_KEYS[color])} ${count}`;
}

const chevronClass = computed(
  () =>
    `size-[var(--control-icon-sm)] shrink-0 text-muted-foreground transition-transform ${
      collapsed ? '' : 'rotate-90'
    }`,
);
</script>

<template>
  <div class="preview-section filter-group-section">
    <div
      class="preview-section-header mb-[var(--pxd-space-xs)] flex items-center gap-[var(--pxd-space-xs)] pr-[var(--pxd-space-xs)]"
    >
      <button
        type="button"
        class="preview-section-toggle flex min-w-0 flex-1 items-center gap-[var(--pxd-space-sm)] rounded-md px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-left text-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        :aria-expanded="!collapsed"
        @click="emit('toggle')"
      >
        <ChevronRight :class="chevronClass" aria-hidden="true" />
        <span
          class="preview-section-title filter-group-title filter-title min-w-0 truncate text-[length:var(--pxd-font-section-title)] font-semibold text-current"
        >
          {{ translateFilterGroup(group.key, gameVersion) }}
        </span>
        <span
          class="preview-section-count shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          ({{ group.filters.length }})
        </span>
      </button>
      <Button
        v-if="canOverlay"
        variant="ghost"
        size="icon-sm"
        class="preview-overlay-icon shrink-0"
        data-test="preview-overlay-section"
        :data-section="group.key"
        :title="t('searchPreview.action.overlaySectionTitle')"
        :disabled="overlayBusy"
        @click="emit('overlay')"
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
    <div v-show="!collapsed" :class="['preview-filters-list', PREVIEW_CARD_CLASS]">
      <div
        v-for="(item, idx) in group.filters"
        :key="`${group.key}.${item.fieldKey}.${idx}`"
        class="preview-filter-row"
        :class="PREVIEW_STAT_ROW_CLASS"
      >
        <span class="filter-key truncate text-muted-foreground">{{
          translateFilterKey(item.fieldKey, gameVersion)
        }}</span>
        <span
          v-if="item.socketColors.length > 0"
          class="filter-val inline-flex shrink-0 flex-wrap items-center justify-end gap-[var(--pxd-space-xs)] font-mono text-foreground"
        >
          <span
            v-for="socket in item.socketColors"
            :key="socket.color"
            class="preview-socket-badge inline-flex items-center gap-[var(--pxd-space-xs)] rounded-sm bg-muted/60 px-[var(--pxd-space-sm)] py-[calc(var(--pxd-space-xs)/2)] tabular-nums"
            :data-socket-color="socket.color"
            :title="socketColorLabel(socket.color, socket.count)"
            :aria-label="socketColorLabel(socket.color, socket.count)"
          >
            <span
              class="size-[var(--radio-indicator-size)] shrink-0 rounded-full border border-foreground/25"
              :style="{ backgroundColor: `var(--pxd-socket-${socket.color})` }"
              aria-hidden="true"
            />
            <span>{{ socket.count }}</span>
          </span>
          <span v-if="item.socketRange" class="preview-socket-range">{{ item.socketRange }}</span>
        </span>
        <span v-else class="filter-val shrink-0 font-mono text-foreground">{{
          formatFilterValue(item.value, item.fieldKey, gameVersion)
        }}</span>
      </div>
    </div>
  </div>
</template>
