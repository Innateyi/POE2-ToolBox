<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, Tag } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import {
  dispatchModTagClick,
  getModTagLabel,
  getModTagTone,
  type AvailableModTagGroup,
  type TagMatchMode,
} from '@/utils/mod-tag-catalog';

const props = defineProps<{
  availableTagGroups: readonly AvailableModTagGroup[];
  selectedTags: readonly string[];
  excludedTags: readonly string[];
  tagMatchMode: TagMatchMode;
  showModTags: boolean;
}>();

const emit = defineEmits<{
  'toggle-tag': [tag: string];
  'toggle-exclude-tag': [tag: string];
  'clear-tags': [];
  'update:tagMatchMode': [mode: TagMatchMode];
  'update:showModTags': [show: boolean];
}>();

const totalActiveCount = computed(() => props.selectedTags.length + props.excludedTags.length);
const hasExcludedOnly = computed(
  () => props.excludedTags.length > 0 && props.selectedTags.length === 0,
);

const getTagLabel = getModTagLabel;

const isOptionDimmed = (tag: string, count: number) =>
  count === 0 && !props.selectedTags.includes(tag) && !props.excludedTags.includes(tag);

const handleTagOptionClick = (event: MouseEvent, tag: string) => {
  dispatchModTagClick(
    event,
    tag,
    (id) => emit('toggle-tag', id),
    (id) => emit('toggle-exclude-tag', id),
  );
};

const handleMatchModeChange = (value: unknown) => {
  if (value === 'all' || value === 'any') {
    emit('update:tagMatchMode', value);
  }
};
</script>

<template>
  <Popover v-if="availableTagGroups.length > 0">
    <PopoverTrigger as-child>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-filter-action="open-tag-filter"
        class="shrink-0 font-normal"
        :title="t('filterPane.tagFilter.title')"
      >
        <Tag class="shrink-0" />
        <span>{{ t('filterPane.tagFilter.label') }}</span>
        <span
          v-if="totalActiveCount > 0"
          class="inline-flex items-center justify-center min-w-[calc(var(--pxd-font-micro)+5px)] h-[calc(var(--pxd-font-micro)+5px)] px-1 rounded-full text-[length:var(--pxd-font-micro)] font-bold tabular-nums leading-none"
          :class="
            hasExcludedOnly ? 'bg-destructive/15 text-destructive' : 'bg-primary/20 text-primary'
          "
          data-tag-filter-count
        >
          {{ totalActiveCount }}
        </span>
        <ChevronDown class="text-muted-foreground shrink-0" />
      </Button>
    </PopoverTrigger>
    <PopoverContent
      align="start"
      side="bottom"
      :side-offset="6"
      data-sidebar-dialog="affix-tag-filter"
      class="w-[min(var(--pxd-sidebar-shared-dialog-width),var(--reka-popover-content-available-width,calc(100vw-32px)))]"
    >
      <div
        class="mb-[var(--pxd-space-sm)] flex items-center justify-between gap-[var(--pxd-space-sm)] border-b border-border pb-[var(--pxd-space-xs)]"
      >
        <span class="text-[length:var(--pxd-font-secondary)] font-semibold text-foreground">
          {{ t('filterPane.tagFilter.header') }}
        </span>
        <div class="flex items-center gap-[var(--pxd-space-xs)]">
          <ToggleGroup
            :model-value="tagMatchMode"
            type="single"
            variant="outline"
            size="sm"
            @update:model-value="handleMatchModeChange"
          >
            <ToggleGroupItem
              value="all"
              data-tag-match-mode="all"
              class="select-none data-[state=on]:font-bold"
            >
              {{ t('filterPane.tagFilter.matchAll') }}
            </ToggleGroupItem>
            <ToggleGroupItem
              value="any"
              data-tag-match-mode="any"
              class="select-none data-[state=on]:font-bold"
            >
              {{ t('filterPane.tagFilter.matchAny') }}
            </ToggleGroupItem>
          </ToggleGroup>
          <Button
            v-if="totalActiveCount > 0"
            type="button"
            variant="ghost"
            size="sm"
            data-filter-action="clear-tag-filter"
            class="text-muted-foreground"
            @click="emit('clear-tags')"
          >
            {{ t('filterPane.tagFilter.clear') }}
          </Button>
        </div>
      </div>

      <div class="flex flex-col gap-[var(--pxd-space-sm)]">
        <div
          v-for="group in availableTagGroups"
          :key="group.id"
          class="flex flex-col gap-[var(--pxd-space-xs)]"
        >
          <span
            class="text-[length:var(--pxd-font-micro)] font-medium text-muted-foreground select-none"
          >
            {{ t(`filterPane.tagFilter.group.${group.id}`) }}
          </span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in group.options"
              :key="opt.tag"
              type="button"
              :data-tag-option="opt.tag"
              :data-mod-tag-tone="getModTagTone(opt.tag)"
              :data-active="selectedTags.includes(opt.tag) ? 'true' : undefined"
              :data-excluded="excludedTags.includes(opt.tag) ? 'true' : undefined"
              :data-empty="isOptionDimmed(opt.tag, opt.count) ? 'true' : undefined"
              :title="t('filterPane.tagFilter.optionTitle', { tag: getTagLabel(opt.tag) })"
              class="pxd-mod-tag-chip inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[length:var(--pxd-font-caption)] transition-colors select-none cursor-pointer"
              :class="isOptionDimmed(opt.tag, opt.count) ? 'opacity-45' : ''"
              @click="handleTagOptionClick($event, opt.tag)"
              @contextmenu.prevent="emit('toggle-exclude-tag', opt.tag)"
            >
              <span v-if="excludedTags.includes(opt.tag)" class="leading-none">−</span>
              <span>{{ getTagLabel(opt.tag) }}</span>
              <span
                class="text-[length:var(--pxd-font-micro)] opacity-70 tabular-nums"
                data-tag-option-count
                >{{ opt.count }}</span
              >
            </button>
          </div>
        </div>
      </div>

      <div
        class="mt-[var(--pxd-space-sm)] flex items-center justify-between gap-[var(--pxd-space-sm)] border-t border-border pt-[var(--pxd-space-sm)]"
      >
        <label
          for="pxd-affix-show-mod-tags"
          class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground hover:text-foreground cursor-pointer select-none"
        >
          <Checkbox
            id="pxd-affix-show-mod-tags"
            data-filter-action="toggle-show-mod-tags"
            :model-value="showModTags"
            @update:model-value="(val) => emit('update:showModTags', val === true)"
          />
          <span>{{ t('filterPane.tagFilter.showTagsOnRows') }}</span>
        </label>
        <span
          class="text-[length:var(--pxd-font-micro)] text-muted-foreground/80 select-none whitespace-nowrap"
          :title="t('filterPane.tagFilter.excludeHintTitle')"
        >
          {{ t('filterPane.tagFilter.excludeHint') }}
        </span>
      </div>
    </PopoverContent>
  </Popover>
</template>
