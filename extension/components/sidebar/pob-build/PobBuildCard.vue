<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue';
import { ChevronDown, Ellipsis, Eye, EyeOff, Pencil, RefreshCw, Trash2 } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t, type I18nKey } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import { POB_BUILD_NAME_MAX_LENGTH } from '@/utils/pob-build-store';
import type { BuildSearchDefaults } from '@/utils/pob-entry-search';
import FolderIcon from '../FolderIcon.vue';
import { VIEW_MODES, type ShoppingCategory, type ViewMode } from '../pob-workspace';
import PobBuildSearchSettings from './PobBuildSearchSettings.vue';
import PobGearView from './PobGearView.vue';
import PobShoppingGroup from './PobShoppingGroup.vue';
import type {
  BuildView,
  SetOption,
  ShoppingGroup,
  ShoppingRow,
  SocketContent,
} from './pob-build-view';

const {
  build,
  isFiltering,
  isRenaming,
  isHeaderActive,
  isSettingsOpen,
  isBuildMenuOpen,
  hasEquipment,
  viewMode,
  isGearView,
  isAltHeld,
  pinnedPreviewKey,
  equipmentRows,
  buildCategories,
  categoryOptions,
  activeCategory,
  listGroups,
  isGroupCollapsed,
} = defineProps<{
  build: BuildView;
  isFiltering: boolean;
  isRenaming: boolean;
  isHeaderActive: boolean;
  isSettingsOpen: boolean;
  isBuildMenuOpen: boolean;
  hasEquipment: boolean;
  viewMode: ViewMode;
  isGearView: boolean;
  isAltHeld: boolean;
  pinnedPreviewKey?: string;
  equipmentRows: readonly ShoppingRow[];
  buildCategories: readonly ShoppingCategory[];
  categoryOptions: readonly ShoppingCategory[];
  activeCategory: ShoppingCategory;
  listGroups: readonly ShoppingGroup[];
  isGroupCollapsed: (groupId: string) => boolean;
}>();

const renameInput = defineModel<string>('renameInput', { required: true });

const emit = defineEmits<{
  toggleCollapsed: [];
  commitRename: [];
  cancelRename: [];
  setHideDone: [hideDone: boolean];
  'update:settingsOpen': [open: boolean];
  setSearchDefaults: [defaults: BuildSearchDefaults];
  'update:buildMenuOpen': [open: boolean];
  openUpdateDialog: [];
  startRename: [];
  deleteBuild: [];
  setViewMode: [mode: ViewMode];
  selectItemSet: [setId: string];
  selectSkillSet: [setId: string];
  restoreRemoved: [];
  setActiveCategory: [category: ShoppingCategory];
  gearSelect: [row: ShoppingRow, event: Event];
  gearHover: [row: ShoppingRow, event: Event];
  gearLeave: [];
  toggleDone: [key: string];
  selectSocketContent: [content: SocketContent, event: Event];
  closePreview: [];
  toggleGroupCollapsed: [groupId: string];
}>();

const CATEGORY_KEYS: Readonly<Record<ShoppingCategory, I18nKey>> = {
  all: 'pobBuild.category.all',
  gear: 'pobBuild.category.gear',
  flask: 'pobBuild.category.flask',
  jewel: 'pobBuild.category.jewel',
  gem: 'pobBuild.category.gem',
};

const showSkillSets = computed(() => build.skillSetOptions.length > 1);
const showControlsBar = computed(
  () =>
    !isFiltering &&
    (build.itemSetOptions.length > 1 ||
      showSkillSets.value ||
      build.removedCount > 0 ||
      buildCategories.length > 1 ||
      hasEquipment),
);

const setLabel = (option: SetOption): string =>
  option.title || t('pobBuild.unnamedSet', { n: option.position });

const activeSetLabel = (options: readonly SetOption[], activeId: string): string => {
  const found = options.find((option) => option.id === activeId);
  return found ? setLabel(found) : '';
};

const handleViewModeChange = (value: unknown) => {
  // ToggleGroup 再點一次已選的項目會送出空值，維持原選擇
  if (value !== 'list' && value !== 'gear') return;
  emit('setViewMode', value);
};

const renameInputRef = useTemplateRef<InstanceType<typeof Input>>('renameInputRef');

watch(
  () => isRenaming,
  (renaming) => {
    if (renaming) renameInputRef.value?.focus();
  },
  { immediate: true, flush: 'post' },
);
</script>

<template>
  <section class="rounded-md border border-border bg-card overflow-hidden" data-pob-build>
    <header
      class="group relative flex items-center justify-between gap-[var(--pxd-space-sm)] cursor-pointer select-none border-0 border-solid border-l-2 border-l-primary bg-card hover:bg-muted/50 has-[[data-state=open]]:bg-muted/50 py-[var(--pxd-bookmark-folder-header-padding-y)] px-[var(--pxd-space-lg)]"
      :class="{ 'border-b border-border': !build.collapsed || isFiltering }"
      @click="emit('toggleCollapsed')"
    >
      <div class="flex min-w-0 flex-1 items-center gap-[var(--pxd-space-sm)]">
        <button
          type="button"
          data-pob-build-toggle
          class="inline-flex shrink-0 items-center justify-center border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground cursor-pointer"
          :aria-expanded="!build.collapsed || isFiltering"
          :aria-label="t('pobBuild.toggleGroupAria', { name: build.name })"
          @click.stop="emit('toggleCollapsed')"
        >
          <ChevronDown
            class="size-[var(--control-icon-sm,14px)] transition-transform duration-200"
            :class="{ '-rotate-90': build.collapsed && !isFiltering }"
          />
        </button>

        <FolderIcon v-if="build.icon" :icon="build.icon" data-pob-build-icon />

        <Input
          v-if="isRenaming"
          ref="renameInputRef"
          v-model="renameInput"
          data-pob-build-rename-input
          size="sm"
          :maxlength="POB_BUILD_NAME_MAX_LENGTH"
          class="w-full min-w-0"
          @keydown.enter="runIfNotComposing($event, () => emit('commitRename'), { prevent: true })"
          @keydown.esc="runIfNotComposing($event, () => emit('cancelRename'), { prevent: true })"
          @blur="emit('commitRename')"
          @click.stop
        />
        <template v-else>
          <span
            class="min-w-0 flex-1 truncate text-[length:var(--pxd-font-section-title)] font-bold text-foreground"
            data-pob-build-name
            :title="build.name"
          >
            {{ build.name }}
          </span>

          <EyeOff
            v-if="build.hideDone"
            data-pob-build-hide-done-indicator
            class="size-[var(--control-icon-sm,14px)] shrink-0 text-primary group-hover:hidden"
            :class="{ hidden: isHeaderActive }"
            :aria-label="t('pobBuild.hideDoneOn')"
          />
          <span
            class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums group-hover:hidden"
            :class="{ hidden: isHeaderActive }"
            data-pob-build-progress
            :title="
              t('pobBuild.progress', {
                done: build.progress.done,
                total: build.progress.total,
              })
            "
          >
            {{ build.progress.done }}/{{ build.progress.total }}
          </span>
        </template>
      </div>

      <div
        v-if="!isRenaming"
        :class="isHeaderActive ? 'flex' : 'hidden group-hover:flex'"
        class="-my-[var(--pxd-bookmark-folder-header-padding-y)] shrink-0 items-center"
        @click.stop
      >
        <Button
          :variant="build.hideDone ? 'secondary' : 'ghost'"
          size="icon-sm"
          data-pob-build-hide-done
          :aria-pressed="build.hideDone"
          :title="t(build.hideDone ? 'pobBuild.showDone' : 'pobBuild.hideDone')"
          :aria-label="t(build.hideDone ? 'pobBuild.showDone' : 'pobBuild.hideDone')"
          @click.stop="emit('setHideDone', !build.hideDone)"
        >
          <EyeOff v-if="build.hideDone" />
          <Eye v-else />
        </Button>
        <PobBuildSearchSettings
          :open="isSettingsOpen"
          :build-name="build.name"
          :defaults="build.searchDefaults"
          @update:open="emit('update:settingsOpen', $event)"
          @change="emit('setSearchDefaults', $event)"
        />
        <DropdownMenu :open="isBuildMenuOpen" @update:open="emit('update:buildMenuOpen', $event)">
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              data-pob-build-menu
              :title="t('common.moreActions')"
              :aria-label="t('common.moreActions')"
              @click.stop
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            v-if="isBuildMenuOpen"
            align="end"
            @close-auto-focus="
              (e) => {
                if (isRenaming) e.preventDefault();
              }
            "
          >
            <DropdownMenuItem data-pob-build-update-code @click="emit('openUpdateDialog')">
              <RefreshCw class="text-muted-foreground" />
              {{ t('pobBuild.updateCodeTitle') }}
            </DropdownMenuItem>
            <DropdownMenuItem data-pob-build-rename @click="emit('startRename')">
              <Pencil class="text-muted-foreground" />
              {{ t('common.rename') }}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              data-pob-build-delete
              @click="emit('deleteBuild')"
            >
              <Trash2 class="text-destructive" />
              {{ t('pobBuild.deleteBuildTitle') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>

    <template v-if="!build.collapsed || isFiltering">
      <div
        v-if="showControlsBar"
        class="flex flex-col gap-[var(--pxd-space-sm)] border-b border-border bg-muted/20 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)]"
      >
        <div
          v-if="hasEquipment"
          class="flex items-center justify-between gap-[var(--pxd-space-md)]"
        >
          <span class="shrink-0 text-[length:var(--pxd-font-secondary)] text-muted-foreground">
            {{ t('pobBuild.view.label') }}
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            class="w-[62%]"
            data-pob-build-view
            :model-value="viewMode"
            @update:model-value="handleViewModeChange"
          >
            <ToggleGroupItem
              v-for="mode in VIEW_MODES"
              :key="mode"
              :value="mode"
              class="flex-1"
              :data-pob-build-view-option="mode"
            >
              {{ t(mode === 'gear' ? 'pobBuild.view.gear' : 'pobBuild.view.list') }}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div
          v-if="build.itemSetOptions.length > 1"
          class="flex items-center justify-between gap-[var(--pxd-space-md)]"
        >
          <span class="shrink-0 text-[length:var(--pxd-font-secondary)] text-muted-foreground">
            {{ t('pobBuild.itemSetLabel') }}
          </span>
          <Select
            :model-value="build.itemSetId"
            @update:model-value="(value) => emit('selectItemSet', String(value))"
          >
            <SelectTrigger size="sm" class="w-[62%] min-w-0" data-pob-build-item-set>
              <SelectValue>{{ activeSetLabel(build.itemSetOptions, build.itemSetId) }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="option in build.itemSetOptions"
                :key="option.id"
                :value="option.id"
              >
                {{ setLabel(option) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div
          v-if="showSkillSets"
          class="flex items-center justify-between gap-[var(--pxd-space-md)]"
        >
          <span class="shrink-0 text-[length:var(--pxd-font-secondary)] text-muted-foreground">
            {{ t('pobBuild.skillSetLabel') }}
          </span>
          <Select
            :model-value="build.skillSetId"
            @update:model-value="(value) => emit('selectSkillSet', String(value))"
          >
            <SelectTrigger size="sm" class="w-[62%] min-w-0" data-pob-build-skill-set>
              <SelectValue>{{
                activeSetLabel(build.skillSetOptions, build.skillSetId)
              }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="option in build.skillSetOptions"
                :key="option.id"
                :value="option.id"
              >
                {{ setLabel(option) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div v-if="build.removedCount > 0" class="flex items-center">
          <Button
            variant="link"
            size="sm"
            data-pob-build-restore-removed
            class="ml-auto h-auto p-0 text-[length:var(--pxd-font-secondary)]"
            @click="emit('restoreRemoved')"
          >
            {{ t('pobBuild.restoreRemoved', { count: build.removedCount }) }}
          </Button>
        </div>

        <div
          v-if="buildCategories.length > 1 && !isGearView"
          data-pob-build-category-filter
          class="flex flex-wrap items-center gap-[var(--pxd-space-xs)]"
        >
          <button
            v-for="cat in categoryOptions"
            :key="cat"
            type="button"
            :data-pob-build-category="cat"
            :aria-pressed="activeCategory === cat"
            class="inline-flex cursor-pointer items-center rounded-sm border px-[var(--pxd-space-sm)] py-[1px] text-[length:var(--pxd-font-caption)] font-medium transition-colors"
            :class="
              activeCategory === cat
                ? 'border-primary/50 bg-primary/15 text-primary'
                : 'border-border bg-background/60 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            "
            @click="emit('setActiveCategory', cat)"
          >
            {{ t(CATEGORY_KEYS[cat]) }}
          </button>
        </div>
      </div>

      <PobGearView
        v-if="isGearView"
        :rows="equipmentRows"
        :active-key="pinnedPreviewKey"
        :reveal-sockets="isAltHeld"
        @select="(row, event) => emit('gearSelect', row, event)"
        @hover="(row, event) => emit('gearHover', row, event)"
        @leave="emit('gearLeave')"
        @toggle-done="emit('toggleDone', $event)"
        @select-content="(content, event) => emit('selectSocketContent', content, event)"
        @weapon-set-change="emit('closePreview')"
      />

      <p
        v-if="listGroups.length === 0 && !isGearView"
        class="m-0 bg-card px-[var(--pxd-space-md)] py-[var(--pxd-space-lg)] text-center text-[length:var(--pxd-font-secondary)] text-muted-foreground"
        data-pob-build-empty
      >
        {{
          build.hideDone && build.progress.done > 0
            ? t('pobBuild.allDoneHidden', { count: build.progress.done })
            : t('pobBuild.empty')
        }}
      </p>

      <PobShoppingGroup
        v-for="group in listGroups"
        :key="group.id"
        :build-id="build.id"
        :group="group"
        :collapsed="isGroupCollapsed(group.id)"
        @toggle-collapsed="emit('toggleGroupCollapsed', group.id)"
      />
    </template>
  </section>
</template>
