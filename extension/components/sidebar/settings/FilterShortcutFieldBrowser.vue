<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { Check, Plus, Search, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';
import {
  catalogFieldKey,
  getCatalogFieldLabel,
  getCatalogGroupLabel,
  getFilterShortcutCatalog,
  type FilterCatalogField,
  type FilterFieldKind,
} from '@/utils/filter-shortcut-catalog';
import { resolveShortcutIcon } from '@/utils/filter-shortcut-icons';
import { filterShortcutKey, type FilterShortcutDefinition } from '@/utils/filter-shortcuts';

const { gameVersion, existing } = defineProps<{
  gameVersion: PoeVersion;
  existing: readonly FilterShortcutDefinition[];
}>();

const emit = defineEmits<{
  addField: [field: FilterCatalogField];
  selectExisting: [key: string];
  removeField: [key: string];
}>();

const searchText = shallowRef('');
const catalog = computed(() => getFilterShortcutCatalog(gameVersion));

const existingKeySet = computed(() => new Set(existing.map((item) => filterShortcutKey(item))));

const kindLabel = (kind: FilterFieldKind): string => {
  if (kind === 'numeric') return t('filterShortcuts.editor.kindNumeric');
  if (kind === 'boolean') return t('filterShortcuts.editor.kindBoolean');
  return t('filterShortcuts.editor.kindOption');
};

const filteredGroups = computed(() => {
  const keyword = searchText.value.trim().toLowerCase();
  return catalog.value.groups
    .map((group) => {
      const groupLabel = getCatalogGroupLabel(group.id, gameVersion);
      const fields = group.fields
        .map((field) => {
          const fieldLabel = getCatalogFieldLabel(field.field, gameVersion);
          const key = catalogFieldKey(field.group, field.field);
          return {
            field,
            fieldLabel,
            key,
            added: existingKeySet.value.has(key),
            iconUrl: resolveShortcutIcon(field.field, undefined, gameVersion)?.url ?? null,
          };
        })
        .filter((item) => {
          if (!keyword) return true;
          return (
            item.fieldLabel.toLowerCase().includes(keyword) ||
            item.field.field.toLowerCase().includes(keyword) ||
            groupLabel.toLowerCase().includes(keyword)
          );
        });
      return { id: group.id, label: groupLabel, fields };
    })
    .filter((group) => group.fields.length > 0);
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-testid="shortcut-field-browser">
    <div
      class="flex shrink-0 flex-col gap-[var(--pxd-space-md)] border-b border-border bg-background px-[var(--pxd-pane-padding)] py-[var(--pxd-space-lg)]"
    >
      <h4 class="m-0 text-[length:var(--pxd-font-heading)] font-medium text-foreground">
        {{ t('filterShortcuts.settings.addTitle') }}
      </h4>
      <div class="relative">
        <Search
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          :stroke-width="1.5"
        />
        <Input
          v-model="searchText"
          size="sm"
          class="pl-8"
          :placeholder="t('filterShortcuts.editor.fieldSearchPlaceholder')"
          data-testid="shortcut-browser-search"
        />
      </div>
    </div>

    <ScrollArea class="min-h-0 flex-1" viewport-class="p-[var(--pxd-pane-padding)]">
      <div
        v-if="filteredGroups.length === 0"
        class="border border-dashed border-border bg-muted/20 px-[var(--pxd-pane-padding)] py-[var(--pxd-space-xl)] text-center text-[length:var(--pxd-font-caption)] text-muted-foreground"
      >
        {{ t('filterShortcuts.editor.fieldNoMatch') }}
      </div>

      <div v-else class="flex flex-col gap-[var(--pxd-space-xl)]">
        <section
          v-for="group in filteredGroups"
          :key="group.id"
          class="flex flex-col gap-[var(--pxd-space-md)]"
        >
          <h5
            class="m-0 border-b border-border/60 pb-1 text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground"
          >
            {{ group.label }}
          </h5>
          <div class="grid grid-cols-2 gap-[var(--pxd-space-md)]">
            <div
              v-for="item in group.fields"
              :key="item.key"
              class="group flex items-center gap-2 border px-2.5 py-2 transition-colors"
              :class="
                item.added
                  ? 'border-primary/45 bg-primary/8 text-foreground hover:bg-primary/14'
                  : 'border-border bg-card text-foreground hover:border-border/80 hover:bg-accent/50'
              "
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                :data-testid="`shortcut-browse-field-${item.field.field}`"
                @click="
                  item.added ? emit('selectExisting', item.key) : emit('addField', item.field)
                "
              >
                <span
                  class="flex size-8 shrink-0 items-center justify-center border border-border/70 bg-muted/40"
                >
                  <img
                    v-if="item.iconUrl"
                    :src="item.iconUrl"
                    alt=""
                    class="size-6 object-contain"
                    loading="lazy"
                  />
                  <span
                    v-else
                    class="whitespace-nowrap text-[length:var(--pxd-font-micro)] leading-none text-muted-foreground"
                  >
                    {{ item.fieldLabel.slice(0, 2) }}
                  </span>
                </span>

                <span class="min-w-0 flex-1">
                  <span
                    class="block truncate text-[length:var(--pxd-font-secondary)] font-medium text-foreground"
                  >
                    {{ item.fieldLabel }}
                  </span>
                  <span
                    class="mt-0.5 block text-[length:var(--pxd-font-micro)] text-muted-foreground"
                  >
                    {{ kindLabel(item.field.kind) }}
                  </span>
                </span>

                <span
                  v-if="!item.added"
                  class="flex size-6 shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover:text-foreground"
                >
                  <Plus class="size-4" :stroke-width="1.5" aria-hidden="true" />
                </span>
              </button>

              <div
                v-if="item.added"
                class="relative flex size-6 shrink-0 items-center justify-center"
              >
                <Check
                  class="pointer-events-none size-4 text-primary transition-opacity group-hover:opacity-0 group-focus-within:opacity-0"
                  :stroke-width="1.5"
                  :aria-label="t('filterShortcuts.editor.fieldAdded')"
                />
                <Button
                  type="button"
                  variant="ghost-destructive"
                  size="icon-sm"
                  class="pointer-events-none absolute inset-0 size-6 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                  :title="t('filterShortcuts.settings.removeField')"
                  :aria-label="t('filterShortcuts.settings.removeField')"
                  @click.stop="emit('removeField', item.key)"
                >
                  <X class="size-3.5" :stroke-width="1.5" />
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </ScrollArea>
  </div>
</template>
