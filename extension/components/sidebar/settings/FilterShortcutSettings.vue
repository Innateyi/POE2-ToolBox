<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { GripVertical, Plus, RotateCcw, SlidersHorizontal, Trash2, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useSortableTrashList } from '@/components/sidebar/composables/useSortableTrashList';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  catalogFieldKey,
  getCatalogFieldLabel,
  getCatalogOptionLabel,
  getFilterShortcutCatalog,
  type FilterCatalogField,
} from '@/utils/filter-shortcut-catalog';
import { resolveShortcutIcon } from '@/utils/filter-shortcut-icons';
import {
  FILTER_SHORTCUT_CORNER_BADGE_MAX_CHARS,
  createFilterShortcutForField,
  expandNumericRange,
  filterShortcutKey,
  formatShortcutBadge,
  getShortcutDefaultValue,
  isFilterShortcutNumericValue,
  isFilterShortcutRange,
  resolveFilterShortcutKind,
  type FilterShortcutDefinition,
} from '@/utils/filter-shortcuts';
import FilterShortcutEditor from './FilterShortcutEditor.vue';
import FilterShortcutFieldBrowser from './FilterShortcutFieldBrowser.vue';

const {
  gameVersion,
  shortcuts,
  closable = false,
  embeddedInDialog = false,
} = defineProps<{
  gameVersion: PoeVersion;
  shortcuts: readonly FilterShortcutDefinition[];
  closable?: boolean;
  embeddedInDialog?: boolean;
}>();

const emit = defineEmits<{
  update: [next: FilterShortcutDefinition[]];
  restoreDefaults: [];
  close: [];
}>();

const rightPaneMode = shallowRef<'edit' | 'browse'>(shortcuts.length > 0 ? 'edit' : 'browse');
const selectedKey = shallowRef<string | null>(
  shortcuts[0] ? filterShortcutKey(shortcuts[0]) : null,
);
const listRef = useTemplateRef<HTMLElement>('listRef');

const catalog = computed(() => getFilterShortcutCatalog(gameVersion));

const selectedIndex = computed(() => {
  if (!selectedKey.value) return -1;
  return shortcuts.findIndex((item) => filterShortcutKey(item) === selectedKey.value);
});

const selectedShortcut = computed(() =>
  selectedIndex.value >= 0 ? shortcuts[selectedIndex.value] : null,
);

watch(
  () => shortcuts,
  (next) => {
    if (next.length === 0) {
      selectedKey.value = null;
      rightPaneMode.value = 'browse';
      return;
    }
    if (selectedKey.value && next.some((item) => filterShortcutKey(item) === selectedKey.value)) {
      return;
    }
    selectedKey.value = filterShortcutKey(next[0]);
  },
);

const selectShortcutByKey = (key: string) => {
  selectedKey.value = key;
  rightPaneMode.value = 'edit';
};

const openBrowse = () => {
  rightPaneMode.value = 'browse';
};

const handleLiveChange = (definition: FilterShortcutDefinition) => {
  const index = selectedIndex.value;
  if (index < 0) return;
  const next = [...shortcuts];
  next[index] = definition;
  emit('update', next);
};

const handleAddField = (field: FilterCatalogField) => {
  const key = catalogFieldKey(field.group, field.field);
  if (shortcuts.some((item) => filterShortcutKey(item) === key)) {
    selectShortcutByKey(key);
    return;
  }

  emit('update', [...shortcuts, createFilterShortcutForField(field)]);
  selectedKey.value = key;
};

const handleDeleteByKey = (key: string) => {
  const index = shortcuts.findIndex((item) => filterShortcutKey(item) === key);
  if (index >= 0) handleDelete(index);
};

const handleDelete = (index: number) => {
  const removed = shortcuts[index];
  const next = shortcuts.filter((_, i) => i !== index);
  emit('update', next);
  if (removed && filterShortcutKey(removed) === selectedKey.value) {
    const fallback = next[Math.min(index, next.length - 1)];
    selectedKey.value = fallback ? filterShortcutKey(fallback) : null;
    if (!fallback) rightPaneMode.value = 'browse';
  }
};

const resolveItemKind = (item: FilterShortcutDefinition) =>
  resolveFilterShortcutKind(
    item,
    catalog.value.byKey.get(catalogFieldKey(item.group, item.field))?.kind,
  );

const formatPresetTag = (item: FilterShortcutDefinition): string => {
  const kind = resolveItemKind(item);
  const preset = getShortcutDefaultValue(item, kind);
  if (preset === null) return '';
  if (isFilterShortcutNumericValue(preset)) {
    return formatShortcutBadge({ kind: 'numeric', value: preset });
  }
  if (kind === 'boolean') {
    return preset === 'false' ? t('filterShortcuts.boolean.no') : t('filterShortcuts.boolean.yes');
  }
  return formatShortcutBadge({
    kind: 'option',
    value: preset,
    optionLabel: getCatalogOptionLabel(preset, item.field, gameVersion),
  });
};

const summarizeShortcut = (item: FilterShortcutDefinition): string => {
  const entry = catalog.value.byKey.get(catalogFieldKey(item.group, item.field));
  const kind = resolveItemKind(item);

  if (kind === 'boolean') {
    return t('filterShortcuts.settings.summaryYesNo');
  }

  if (kind === 'numeric') {
    if (isFilterShortcutRange(item.values)) {
      const expanded = expandNumericRange(item.values);
      const count = expanded.ok ? expanded.values.length : 0;
      return t('filterShortcuts.settings.summaryRange', {
        from: String(item.values.from),
        to: String(item.values.to),
        count: String(count),
      });
    }
    if (Array.isArray(item.values) && item.values.length > 0) {
      const preview = item.values.slice(0, 5).join(', ');
      return item.values.length > 5
        ? `${preview} … (${t('filterShortcuts.settings.summaryValuesCount', { count: String(item.values.length) })})`
        : preview;
    }
    return t('filterShortcuts.settings.summaryValuesCount', { count: '0' });
  }

  const total = entry?.options?.length ?? 0;
  if (Array.isArray(item.values) && item.values.length > 0 && total > 0) {
    if (item.values.length < total) {
      return t('filterShortcuts.settings.summaryOptionCount', {
        selected: String(item.values.length),
        total: String(total),
      });
    }
  }
  return t('filterShortcuts.settings.summaryAllOptions');
};

const shortcutRows = computed(() =>
  shortcuts.map((item, index) => {
    const label = getCatalogFieldLabel(item.field, gameVersion);
    const key = filterShortcutKey(item);
    const presetTag = formatPresetTag(item);
    const iconUrl = resolveShortcutIcon(item.field, item.icon, gameVersion)?.url ?? null;
    const isCornerPreview = Boolean(
      iconUrl && presetTag && presetTag.length <= FILTER_SHORTCUT_CORNER_BADGE_MAX_CHARS,
    );
    return {
      item,
      index,
      key,
      label,
      displayLabel: item.shortName?.trim() || label,
      presetTag,
      isCornerPreview,
      isCompactPreview: Boolean(iconUrl && (!presetTag || isCornerPreview)),
      summary: summarizeShortcut(item),
      iconUrl,
      fallbackText: (item.shortName?.trim() || label).slice(0, 2),
      selected: rightPaneMode.value === 'edit' && selectedKey.value === key,
    };
  }),
);

const canDrag = computed(() => shortcuts.length > 1);
const hasItems = computed(() => shortcuts.length > 0);

useSortableTrashList({
  listRef,
  scrollSelector: '[data-slot="scroll-area-viewport"]',
  draggableSelector: '[data-shortcut-row]',
  filter: 'button, input',
  canDrag,
  hasItems,
  getItemId: (el) => el.dataset.shortcutRow,
  getOrderedIds: () => shortcuts.map((item) => filterShortcutKey(item)),
  onReorder: (nextIds) => {
    const byKey = new Map(shortcuts.map((item) => [filterShortcutKey(item), item]));
    const reordered = nextIds
      .map((id) => byKey.get(id))
      .filter((item): item is FilterShortcutDefinition => item !== undefined);
    if (reordered.length === shortcuts.length) {
      emit('update', reordered);
    }
  },
});
</script>

<template>
  <div
    class="pxd-shortcut-settings flex min-h-0 flex-1 flex-col bg-background text-foreground"
    data-testid="filter-shortcut-settings"
  >
    <!-- 獨立掛載（非 Dialog）時才顯示標題列 -->
    <header
      v-if="!embeddedInDialog"
      class="flex shrink-0 items-center justify-between gap-[var(--pxd-space-md)] border-b border-border bg-background px-[var(--pxd-pane-padding)] py-[var(--pxd-space-md)]"
    >
      <div class="flex min-w-0 items-center gap-[var(--pxd-space-sm)]">
        <SlidersHorizontal class="size-4 shrink-0 text-primary" />
        <h3
          class="m-0 truncate text-[length:var(--pxd-font-section-title)] font-bold text-foreground"
        >
          {{ t('filterShortcuts.settings.title') }}
        </h3>
        <span
          v-if="shortcuts.length > 0"
          class="shrink-0 rounded-sm bg-muted px-[var(--pxd-space-xs)] py-0.5 text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
        >
          {{ t('filterShortcuts.settings.count', { count: String(shortcuts.length) }) }}
        </span>
      </div>

      <Button
        v-if="closable"
        type="button"
        variant="ghost"
        size="icon-sm"
        class="shrink-0 text-muted-foreground"
        :title="t('common.close')"
        :aria-label="t('common.close')"
        data-testid="shortcut-config-close"
        @click="emit('close')"
      >
        <X class="size-4" />
      </Button>
    </header>

    <!-- 停靠列即時預覽與位置控制（所見即所得方形圖示鍵＋角落角標，完全使用 PoeXD 語意 token） -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-x-[var(--pxd-space-lg)] gap-y-[var(--pxd-space-sm)] border-b border-border bg-muted/25 px-[var(--pxd-pane-padding)] py-[var(--pxd-space-md)]"
      data-testid="shortcut-live-bar-preview"
    >
      <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-md)]">
        <span class="shrink-0 text-[length:var(--pxd-font-micro)] text-muted-foreground">
          {{ t('filterShortcuts.settings.previewBarLabel') }}
        </span>
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-[var(--pxd-space-xs)]">
          <button
            v-for="row in shortcutRows"
            :key="row.key"
            type="button"
            class="relative inline-flex h-[var(--control-height-default,32px)] cursor-pointer items-center justify-center gap-1.5 border text-[length:var(--pxd-font-caption)] leading-none whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            :class="[
              row.selected
                ? 'border-primary bg-primary/15 font-medium text-foreground'
                : 'border-border bg-card text-foreground/85 hover:border-primary/40 hover:bg-accent/50',
              row.isCompactPreview ? 'w-[var(--control-height-default,32px)] px-0' : 'px-2.5',
            ]"
            :title="row.label"
            @click="selectShortcutByKey(row.key)"
          >
            <img
              v-if="row.iconUrl"
              :src="row.iconUrl"
              alt=""
              class="size-[calc(var(--control-height-default,32px)-10px)] shrink-0 object-contain"
            />
            <span v-else class="max-w-[76px] truncate">{{ row.displayLabel }}</span>

            <!-- 短讀數（有圖示且 ≤ 3 字）：貼齊右下角微角標，與真實停靠列一致 -->
            <span
              v-if="row.isCornerPreview"
              class="pointer-events-none absolute right-0.5 bottom-0.5 bg-card/95 px-1 py-px text-[length:calc(var(--pxd-font-micro)*0.82)] leading-tight tabular-nums"
              :class="row.selected ? 'font-medium text-primary' : 'text-foreground/80'"
            >
              {{ row.presetTag }}
            </span>

            <!-- 長讀數或純文字鍵：水平並排 -->
            <span
              v-else-if="row.presetTag"
              class="max-w-[72px] truncate tabular-nums"
              :class="row.selected ? 'font-medium text-primary' : 'text-muted-foreground'"
            >
              {{ row.presetTag }}
            </span>
          </button>
        </div>
      </div>

      <div
        v-if="$slots['bar-controls']"
        class="shrink-0 border-l border-border/70 pl-[var(--pxd-space-lg)]"
      >
        <slot name="bar-controls" />
      </div>
    </div>

    <!-- 雙欄工作台主體 -->
    <div class="flex min-h-0 flex-1 bg-background">
      <!-- 左欄：平鋪帳冊式可拖曳清單 -->
      <aside class="flex w-[288px] shrink-0 flex-col border-r border-border bg-background">
        <ScrollArea class="min-h-0 flex-1">
          <div
            v-if="shortcuts.length === 0"
            class="m-[var(--pxd-space-lg)] border border-dashed border-border bg-muted/20 px-[var(--pxd-pane-padding)] py-[var(--pxd-space-xl)] text-center text-[length:var(--pxd-font-caption)] text-muted-foreground"
          >
            {{ t('filterShortcuts.settings.empty') }}
          </div>

          <div v-else ref="listRef" class="divide-y divide-border/60">
            <div
              v-for="row in shortcutRows"
              :key="row.key"
              class="pxd-shortcut-row-item group flex cursor-pointer items-center gap-[var(--pxd-space-md)] px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)] transition-colors"
              :class="
                row.selected ? 'bg-primary/14 text-foreground' : 'bg-transparent hover:bg-accent/50'
              "
              :data-shortcut-row="row.key"
              :data-testid="`shortcut-edit-${row.index}`"
              @click="selectShortcutByKey(row.key)"
            >
              <GripVertical
                class="size-4 shrink-0 cursor-grab text-muted-foreground opacity-35 transition-opacity group-hover:opacity-80 active:cursor-grabbing"
                :stroke-width="1.5"
              />

              <div
                class="flex size-8 shrink-0 items-center justify-center border bg-muted/40"
                :class="row.selected ? 'border-primary/45' : 'border-border/70'"
              >
                <img v-if="row.iconUrl" :src="row.iconUrl" alt="" class="size-6 object-contain" />
                <span
                  v-else
                  class="whitespace-nowrap text-[length:var(--pxd-font-micro)] leading-none font-medium text-muted-foreground"
                >
                  {{ row.fallbackText }}
                </span>
              </div>

              <div class="min-w-0 flex-1">
                <div
                  class="flex items-center gap-[var(--pxd-space-sm)] truncate text-[length:var(--pxd-font-secondary)]"
                  :class="row.selected ? 'font-medium text-foreground' : 'text-foreground/90'"
                >
                  <span class="truncate">{{ row.label }}</span>
                  <span
                    v-if="row.presetTag"
                    class="shrink-0 px-1.5 py-0.5 text-[length:var(--pxd-font-micro)] leading-none tabular-nums"
                    :class="
                      row.selected
                        ? 'bg-primary/18 font-medium text-primary'
                        : 'bg-muted/70 text-muted-foreground'
                    "
                  >
                    {{ row.presetTag }}
                  </span>
                </div>
                <div
                  class="mt-1 truncate text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
                >
                  {{ row.summary }}
                </div>
              </div>

              <Button
                type="button"
                variant="ghost-destructive"
                size="icon-sm"
                class="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                :title="t('common.delete')"
                :aria-label="t('common.delete')"
                :data-testid="`shortcut-delete-${row.index}`"
                @click.stop="handleDelete(row.index)"
              >
                <Trash2 :stroke-width="1.5" />
              </Button>
            </div>
          </div>
        </ScrollArea>

        <footer
          class="flex shrink-0 items-center justify-between gap-[var(--pxd-space-md)] border-t border-border bg-muted/15 px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)]"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground hover:text-foreground"
            data-testid="shortcut-restore-btn"
            @click="emit('restoreDefaults')"
          >
            <RotateCcw :stroke-width="1.5" />
            {{ t('filterShortcuts.settings.restoreDefaults') }}
          </Button>

          <Button
            type="button"
            size="sm"
            :variant="rightPaneMode === 'browse' ? 'secondary' : 'default'"
            data-testid="shortcut-add-btn"
            @click="openBrowse"
          >
            <Plus :stroke-width="1.5" />
            {{ t('filterShortcuts.settings.add') }}
          </Button>
        </footer>
      </aside>

      <!-- 右欄：即時編輯器或快速新增瀏覽器 -->
      <main class="flex min-w-0 flex-1 flex-col bg-background">
        <FilterShortcutFieldBrowser
          v-if="rightPaneMode === 'browse' || !selectedShortcut"
          :game-version="gameVersion"
          :existing="shortcuts"
          @add-field="handleAddField"
          @select-existing="selectShortcutByKey"
          @remove-field="handleDeleteByKey"
        />
        <FilterShortcutEditor
          v-else
          :key="`${gameVersion}:${selectedKey}`"
          :game-version="gameVersion"
          :shortcut="selectedShortcut"
          @change="handleLiveChange"
        />
      </main>
    </div>
  </div>
</template>

<style scoped>
.pxd-shortcut-settings :deep([data-dnd-placeholder]) {
  opacity: 0.3;
  outline: 1px dashed var(--ring);
  outline-offset: -1px;
}

.pxd-shortcut-settings :deep(.pxd-shortcut-row-item[data-dnd-dragging]) {
  background-color: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
}
</style>
