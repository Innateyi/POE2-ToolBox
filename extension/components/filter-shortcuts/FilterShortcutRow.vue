<script setup lang="ts">
/**
 * PoeXD 官方搜尋列停靠式快捷篩選工作條（Host-Native PoE Controls Exception）：
 * - 無間距緊貼 `#trade .search-panel > .controls` 正上方，維持官方暗曜石與暖金風格（不隨側邊欄主題切色）。
 * - 短讀數（有圖示且 ≤ 3 字，如 `是`、`否`、`20+`、`84+`、`6+`）改以圖示右下角微型角標呈現，
 *   切換開關完全不造成橫條左右跳動；長讀數（如 `75–82`、`非傳奇道具`）或純文字鍵則自動並排展開。
 * - 懸停選單交由 Reka `Popover` 自動避障翻轉，游標移出按鈕與彈窗 140ms 後自然收合。
 * - 鍵盤：Tab 聚焦（focus-visible）即開啟選單，↑／↓ 把焦點移進選單，Esc 關閉並把焦點還給按鈕。
 */
import { nextTick, onUnmounted, useTemplateRef } from 'vue';
import { Eraser, Funnel, Settings } from '@lucide/vue';
import { t } from '@/utils/i18n';
import type { FilterShortcutViewEntry } from '@/entrypoints/content/logic/filter-shortcut-controller';
import {
  FILTER_SHORTCUT_CORNER_BADGE_MAX_CHARS,
  type FilterShortcutNumericValue,
  type FilterShortcutsPosition,
} from '@/utils/filter-shortcuts';
import FilterShortcutPopover from './FilterShortcutPopover.vue';

const HOVER_OPEN_DELAY_MS = 180;
const HOVER_CLOSE_DELAY_MS = 140;

const {
  entries,
  hasAnyOn,
  openPopoverKey = null,
  settingsOpen = false,
  barPosition = 'bottom',
  showActiveFiltersToggle = false,
  activeFiltersOnly = false,
  activeFiltersCount = 0,
} = defineProps<{
  entries: readonly FilterShortcutViewEntry[];
  hasAnyOn: boolean;
  openPopoverKey?: string | null;
  settingsOpen?: boolean;
  barPosition?: FilterShortcutsPosition;
  showActiveFiltersToggle?: boolean;
  activeFiltersOnly?: boolean;
  activeFiltersCount?: number;
}>();

const emit = defineEmits<{
  toggle: [key: string];
  openPopover: [key: string];
  closePopover: [];
  setNumeric: [key: string, value: FilterShortcutNumericValue | null];
  pickOption: [key: string, value: string];
  clearOne: [key: string];
  clearAll: [];
  openSettings: [];
  toggleActiveFilters: [];
}>();

let openTimer: ReturnType<typeof setTimeout> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

const cancelOpenTimer = () => {
  if (openTimer) {
    clearTimeout(openTimer);
    openTimer = null;
  }
};

const cancelCloseTimer = () => {
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
};

const isCornerBadge = (entry: FilterShortcutViewEntry): boolean =>
  Boolean(
    entry.iconUrl && entry.badge && entry.badge.length <= FILTER_SHORTCUT_CORNER_BADGE_MAX_CHARS,
  );

const isBooleanFalse = (entry: FilterShortcutViewEntry): boolean =>
  entry.kind === 'boolean' && entry.activeOption === 'false';

const handleItemEnter = (entry: FilterShortcutViewEntry) => {
  cancelCloseTimer();
  cancelOpenTimer();
  if (entry.status === 'disabled' || settingsOpen) return;
  // 已有選單展開時立即切換至鄰近按鈕；從靜止滑入時稍候再展開，避免快速連點閃爍
  if (openPopoverKey !== null) {
    emit('openPopover', entry.key);
    return;
  }
  openTimer = setTimeout(() => {
    openTimer = null;
    if (!settingsOpen) emit('openPopover', entry.key);
  }, HOVER_OPEN_DELAY_MS);
};

const handleItemLeave = (key: string) => {
  cancelOpenTimer();
  cancelCloseTimer();
  closeTimer = setTimeout(() => {
    closeTimer = null;
    if (openPopoverKey === key) {
      emit('closePopover');
    }
  }, HOVER_CLOSE_DELAY_MS);
};

const handleItemClick = (entry: FilterShortcutViewEntry) => {
  cancelOpenTimer();
  cancelCloseTimer();
  emit('toggle', entry.key);
};

interface PopoverHandle {
  focusFirstControl: () => Promise<void>;
}

const rowRef = useTemplateRef<HTMLElement>('rowRef');
const popoverHandles = new Map<string, PopoverHandle>();

const setPopoverHandle = (key: string, handle: unknown) => {
  if (handle) popoverHandles.set(key, handle as PopoverHandle);
  else popoverHandles.delete(key);
};

// Esc 關閉後把焦點還給按鈕時，不要因 focus-visible 又立刻重新開啟
let returningFocusKey: string | null = null;

const handleItemFocus = (entry: FilterShortcutViewEntry, event: FocusEvent) => {
  if (returningFocusKey === entry.key) {
    returningFocusKey = null;
    return;
  }
  const target = event.target as HTMLElement | null;
  if (target?.matches(':focus-visible') && entry.status !== 'disabled' && !settingsOpen) {
    cancelOpenTimer();
    cancelCloseTimer();
    emit('openPopover', entry.key);
  }
};

const handleArrowOpen = async (entry: FilterShortcutViewEntry) => {
  if (entry.status === 'disabled' || settingsOpen) return;
  cancelOpenTimer();
  cancelCloseTimer();
  emit('openPopover', entry.key);
  await nextTick();
  await popoverHandles.get(entry.key)?.focusFirstControl();
};

const handlePopoverEscape = (key: string) => {
  cancelOpenTimer();
  cancelCloseTimer();
  emit('closePopover');
  returningFocusKey = key;
  rowRef.value
    ?.querySelector<HTMLElement>(`[data-shortcut-key="${CSS.escape(key)}"] [data-fs-part="body"]`)
    ?.focus();
};

onUnmounted(() => {
  cancelOpenTimer();
  cancelCloseTimer();
});
</script>

<template>
  <div
    ref="rowRef"
    class="pxd-fs-row"
    role="toolbar"
    :aria-label="t('filterShortcuts.title')"
    data-testid="filter-shortcut-row"
  >
    <div v-if="showActiveFiltersToggle" class="pxd-fs-leading">
      <button
        type="button"
        class="pxd-fs-key pxd-fs-key-compact"
        :class="{ 'pxd-fs-key-on': activeFiltersOnly }"
        :aria-pressed="activeFiltersOnly"
        :data-active="activeFiltersOnly ? 'true' : 'false'"
        :aria-label="
          activeFiltersCount > 0
            ? t('activeFiltersBar.toggleWithCount', { count: String(activeFiltersCount) })
            : t('activeFiltersBar.toggle')
        "
        :title="
          activeFiltersCount > 0
            ? `${t('activeFiltersBar.toggleWithCount', { count: String(activeFiltersCount) })} — ${
                activeFiltersOnly
                  ? t('activeFiltersBar.showAllTooltip')
                  : t('activeFiltersBar.onlyActiveTooltip')
              }`
            : activeFiltersOnly
              ? t('activeFiltersBar.showAllTooltip')
              : t('activeFiltersBar.onlyActiveTooltip')
        "
        data-testid="shortcut-active-filters-toggle"
        @click="emit('toggleActiveFilters')"
      >
        <Funnel class="pxd-fs-action-icon" :stroke-width="1.5" />
        <span
          v-if="activeFiltersCount > 0"
          class="pxd-fs-corner-badge"
          :class="{ 'pxd-fs-corner-badge-muted': !activeFiltersOnly }"
          data-testid="shortcut-active-filters-count"
        >
          {{ activeFiltersCount }}
        </span>
      </button>
    </div>

    <div class="pxd-fs-chips">
      <div
        v-for="entry in entries"
        :key="entry.key"
        class="pxd-fs-item"
        :data-shortcut-key="entry.key"
        :data-status="entry.status"
        :data-remembered="entry.hasRememberedValue ? 'true' : 'false'"
        @mouseenter="handleItemEnter(entry)"
        @mouseleave="handleItemLeave(entry.key)"
      >
        <FilterShortcutPopover
          :ref="(handle) => setPopoverHandle(entry.key, handle)"
          :entry="entry"
          :open="openPopoverKey === entry.key"
          :bar-position="barPosition"
          @set-numeric="emit('setNumeric', entry.key, $event)"
          @pick-option="emit('pickOption', entry.key, $event)"
          @clear="emit('clearOne', entry.key)"
          @close="emit('closePopover')"
          @content-enter="cancelCloseTimer"
          @content-leave="handleItemLeave(entry.key)"
          @escape="handlePopoverEscape(entry.key)"
        >
          <button
            type="button"
            class="pxd-fs-key"
            :class="{
              'pxd-fs-key-compact':
                Boolean(entry.iconUrl) && (!entry.badge || isCornerBadge(entry)),
              'pxd-fs-key-on': entry.status === 'on',
              'pxd-fs-key-remembered': entry.status === 'off' && entry.hasRememberedValue,
              'pxd-fs-key-open': openPopoverKey === entry.key,
              'pxd-fs-key-disabled': entry.status === 'disabled',
            }"
            data-fs-part="body"
            :disabled="entry.status === 'disabled'"
            :aria-pressed="entry.status === 'on'"
            :aria-expanded="openPopoverKey === entry.key"
            :title="entry.tooltip"
            @click="handleItemClick(entry)"
            @focus="handleItemFocus(entry, $event)"
            @blur="handleItemLeave(entry.key)"
            @keydown.down.prevent="handleArrowOpen(entry)"
            @keydown.up.prevent="handleArrowOpen(entry)"
          >
            <img
              v-if="entry.iconUrl"
              :src="entry.iconUrl"
              :alt="entry.shortLabel"
              class="pxd-fs-icon"
              loading="lazy"
            />
            <span v-else class="pxd-fs-label">{{ entry.shortLabel }}</span>

            <!-- 短讀數（有圖示且 ≤ 3 字）：右下角微型角標，零版面跳動 -->
            <span
              v-if="entry.badge && isCornerBadge(entry)"
              class="pxd-fs-corner-badge"
              :class="{
                'pxd-fs-corner-badge-no': isBooleanFalse(entry),
                'pxd-fs-corner-badge-muted': entry.status !== 'on',
              }"
              data-fs-part="value"
              data-fs-badge-mode="corner"
            >
              {{ entry.badge }}
            </span>

            <!-- 長讀數或純文字鍵：自然橫向並排展開 -->
            <span
              v-else-if="entry.badge"
              class="pxd-fs-value"
              :class="{ 'pxd-fs-value-muted': entry.status !== 'on' }"
              data-fs-part="value"
              data-fs-badge-mode="inline"
            >
              {{ entry.badge }}
            </span>
          </button>
        </FilterShortcutPopover>
      </div>
    </div>

    <div class="pxd-fs-trailing">
      <button
        v-if="hasAnyOn"
        type="button"
        class="pxd-fs-tool-btn pxd-fs-clear-btn"
        :title="t('filterShortcuts.clearAllTooltip')"
        :aria-label="t('filterShortcuts.clearAllTooltip')"
        data-testid="shortcut-clear-all"
        @click="emit('clearAll')"
      >
        <Eraser class="pxd-fs-action-icon" :stroke-width="1.5" />
      </button>

      <button
        type="button"
        class="pxd-fs-tool-btn"
        :class="{ 'pxd-fs-tool-active': settingsOpen }"
        :aria-expanded="settingsOpen"
        :title="t('filterShortcuts.openSettingsTooltip')"
        :aria-label="t('filterShortcuts.openSettingsTooltip')"
        data-testid="shortcut-open-settings"
        @click.stop="emit('openSettings')"
      >
        <Settings class="pxd-fs-action-icon" :stroke-width="1.5" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.pxd-fs-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  margin: 0;
  padding: 8px;
  border-top: 1px solid oklch(0.88 0.012 80 / 0.14);
  border-bottom: 1px solid oklch(0.88 0.012 80 / 0.1);
  border-left: none;
  border-right: none;
  border-radius: 0;
  background: oklch(0.115 0.005 70);
  box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.03);
  box-sizing: border-box;
  font-family:
    FontinSmallCaps, 'Segoe UI', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'PingFang TC',
    system-ui, sans-serif;
  font-size: 12px;
}

.pxd-fs-leading {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  padding-right: 8px;
  border-right: 1px solid oklch(0.88 0.012 80 / 0.12);
}

.pxd-fs-action-icon {
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
}

.pxd-fs-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
}

.pxd-fs-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
}

.pxd-fs-key {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  padding: 0 12px;
  margin: 0;
  border: 1px solid oklch(0.88 0.012 80 / 0.14);
  border-radius: 0;
  background: oklch(0.165 0.006 70);
  color: oklch(0.84 0.014 80);
  font-family: inherit;
  font-size: 12px;
  font-weight: 400;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
  transition:
    background-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 140ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 140ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pxd-fs-key-compact {
  width: 44px;
  padding: 0;
}

.pxd-fs-key:not(.pxd-fs-key-on):not(.pxd-fs-key-disabled) {
  opacity: 0.84;
}

.pxd-fs-key:hover:not(:disabled),
.pxd-fs-key-open:not(:disabled) {
  opacity: 1;
  background: oklch(0.225 0.009 72);
  border-color: oklch(0.88 0.02 80 / 0.28);
  color: oklch(0.95 0.016 80);
}

.pxd-fs-key:active:not(:disabled),
.pxd-fs-tool-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.pxd-fs-key:focus-visible,
.pxd-fs-tool-btn:focus-visible {
  outline: 1px solid oklch(0.76 0.085 78);
  outline-offset: -2px;
}

/* 啟用態：四邊對稱 1px 暖金細框＋深暖金底面＋頂部 1px 內微光刻線（對齊官方分頁實體鍵） */
.pxd-fs-key-on {
  opacity: 1;
  border-color: oklch(0.74 0.08 78 / 0.72);
  background: oklch(0.235 0.032 76);
  box-shadow: inset 0 1px 0 oklch(0.88 0.06 82 / 0.18);
  color: oklch(0.96 0.022 84);
  font-weight: 500;
}

.pxd-fs-key-on:hover:not(:disabled) {
  background: oklch(0.275 0.036 76);
  border-color: oklch(0.8 0.088 78 / 0.86);
  box-shadow: inset 0 1px 0 oklch(0.92 0.06 82 / 0.24);
}

.pxd-fs-key-remembered {
  border-color: oklch(0.74 0.045 78 / 0.36);
  background: oklch(0.185 0.01 72);
  color: oklch(0.86 0.015 80);
}

.pxd-fs-key-disabled {
  opacity: 0.32;
  cursor: not-allowed;
}

.pxd-fs-icon {
  width: 30px;
  height: 30px;
  object-fit: contain;
  flex: 0 0 auto;
  display: block;
}

.pxd-fs-label {
  max-width: 88px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 圖示右下角微型角標（≤ 3 字短讀數專用，零版面跳動） */
.pxd-fs-corner-badge {
  position: absolute;
  right: 2px;
  bottom: 2px;
  min-width: 16px;
  padding: 1px 4px;
  background: oklch(0.1 0.006 70 / 0.92);
  color: oklch(0.94 0.045 82);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.2;
  text-align: center;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.pxd-fs-corner-badge-no {
  color: oklch(0.82 0.12 25);
}

.pxd-fs-corner-badge-muted {
  color: oklch(0.74 0.012 80);
  font-weight: 400;
}

/* 內嵌於按鈕水平流中的長讀數／純文字讀數 */
.pxd-fs-value {
  max-width: 88px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: oklch(0.95 0.032 82);
}

.pxd-fs-value-muted {
  font-weight: 400;
  color: oklch(0.74 0.016 80);
}

.pxd-fs-trailing {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  padding-left: 8px;
  border-left: 1px solid oklch(0.88 0.012 80 / 0.12);
}

.pxd-fs-tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  margin: 0;
  border: 1px solid oklch(0.88 0.012 80 / 0.14);
  border-radius: 0;
  background: oklch(0.165 0.006 70);
  color: oklch(0.74 0.012 80);
  cursor: pointer;
  box-sizing: border-box;
  transition:
    background-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    color 140ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 140ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 120ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pxd-fs-tool-btn:hover {
  background: oklch(0.225 0.009 72);
  border-color: oklch(0.88 0.02 80 / 0.28);
  color: oklch(0.94 0.015 80);
}

.pxd-fs-tool-active {
  border-color: oklch(0.74 0.08 78 / 0.72);
  background: oklch(0.235 0.032 76);
  box-shadow: inset 0 1px 0 oklch(0.88 0.06 82 / 0.18);
  color: oklch(0.96 0.022 84);
}

.pxd-fs-clear-btn:hover {
  border-color: oklch(0.64 0.14 22 / 0.6);
  color: oklch(0.82 0.11 22);
}

@media (prefers-reduced-motion: reduce) {
  .pxd-fs-key,
  .pxd-fs-tool-btn {
    transition: none;
  }

  .pxd-fs-key:active:not(:disabled),
  .pxd-fs-tool-btn:active:not(:disabled) {
    transform: none;
  }
}
</style>
