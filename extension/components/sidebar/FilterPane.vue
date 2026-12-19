<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  onWatcherCleanup,
  readonly,
  shallowReadonly,
  shallowRef,
  useTemplateRef,
  watch,
  type ShallowRef,
} from 'vue';
import { ArrowUpRight, ChevronDown, ChevronsDownUp, ChevronsUpDown, X } from '@lucide/vue';
import { filterModGroupsByItemLevel } from './utils';
import type { ModGroup, ModTier } from './types';
import { provideFilterAffixListContext } from './filter-affix-context';
import AffixActiveTagChips from './AffixActiveTagChips.vue';
import AffixTagFilterControl from './AffixTagFilterControl.vue';
import FilterAffixSection from './FilterAffixSection.vue';
import FilterSelectedPanel from './FilterSelectedPanel.vue';
import ItemTypeSelectorPanel from './ItemTypeSelectorPanel.vue';
import SidebarFilterEmptyState from './layout/SidebarFilterEmptyState.vue';
import { useProgressiveAffixRender } from './composables/useProgressiveAffixRender';
import { useAffixFilter } from './composables/useAffixFilter';
import { useModSelection } from './composables/useModSelection';
import { useFilterData } from './composables/useFilterData';
import { useFilterNavigation } from './composables/useFilterNavigation';
import { useStatFilterDispatcher } from './composables/useStatFilterDispatcher';
import { useOfficialCategorySync } from './composables/useOfficialCategorySync';
import { useItemTypeSelector } from './composables/useItemTypeSelector';
import { getTradeMapping } from './mapping-registry';
import { usePageGuide, type FilterPaneDemoHandle } from './page-guide/usePageGuide';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { getAffinityNavTier, getAffinityProfile } from '@/utils/affinity-registry';
import { getModTagLabel } from '@/utils/mod-tag-catalog';
import {
  computeSelectedMutexConflicts,
  formatMutexModLabel,
  type SelectedMutexInput,
} from '@/utils/mod-mutex';
import { DEFAULT_PREFERENCES, getPreferences, type PreferencesModule } from '@/utils/preferences';
import { getPoeVersion } from '@/utils/trade-context';
import { t } from '@/utils/i18n';

const {
  targetGroupIndex = 0,
  isOpen = false,
  headerPortalTarget = null,
} = defineProps<{
  targetGroupIndex?: number;
  isOpen?: boolean;
  headerPortalTarget?: HTMLElement | null;
}>();

const emit = defineEmits<{
  'type-dialog-open-changed': [isOpen: boolean];
}>();

const version = getPoeVersion();
const tradeMapping = getTradeMapping(version);
const pageGuide = usePageGuide();
const affixDemoMode = computed(() => pageGuide.demoState.affixMode);

const affinityProfile = getAffinityProfile(version);
const getCategoryPriority = (key: string) => affinityProfile.categoryPriorities[key] ?? 999;
const getCategoryLabel = (key: string) =>
  affinityProfile.categoryNames[key] ?? key.charAt(0).toUpperCase() + key.slice(1);

const selectedType = shallowRef('body-armour');
const searchInputRef = useTemplateRef<InstanceType<typeof Input>>('searchInputRef');
const typePopoverPanelRef =
  useTemplateRef<InstanceType<typeof ItemTypeSelectorPanel>>('typePopoverPanelRef');
const typeDialogPanelRef =
  useTemplateRef<InstanceType<typeof ItemTypeSelectorPanel>>('typeDialogPanelRef');

const {
  loading,
  rawModsData,
  knownStats,
  typeNames,
  availableTypes,
  currentTypeGroups,
  getTypeName,
} = useFilterData(version, selectedType);

const { syncableOfficialCategory, syncOfficialCategory, syncOfficialCategoryForType } =
  useOfficialCategorySync({
    version,
    selectedType,
    availableTypes,
    typeRowConfigs: tradeMapping.typeRowConfigs,
    getTypeName,
    isOpen: () => isOpen,
    affixDemoMode,
    onTypeAutoSwitched: () => clearSearchQuery(),
  });

const {
  isTypePopoverOpen,
  isTypeDialogOpen,
  typeSearchQuery,
  poexdSelectingTarget,
  syncOfficialOnTypeSelect,
  activeContainerSubtypes,
  groupedAvailableTypes,
  dialogActiveCategory,
  recentTypeOptions,
  setTypeSearchQuery,
  setSyncOfficialOnTypeSelect,
  setSelectDialogOpen,
  handleTypePopoverOpenChange,
  closeSelectDropdown,
  selectTypeOption,
  handleContainerSubtypeChange,
} = useItemTypeSelector({
  selectedType,
  availableTypes,
  typeNames,
  tradeMapping,
  isOpen: () => isOpen,
  affixDemoMode,
  getTypeName,
  getPopoverPanel: () => typePopoverPanelRef.value,
  getDialogPanel: () => typeDialogPanelRef.value,
  onOpenChange: (open) => emit('type-dialog-open-changed', open),
  onSyncOfficialCategory: syncOfficialCategoryForType,
});

const {
  searchQuery,
  clearSearchQuery,
  itemLevelMin,
  itemLevelMax,
  itemLevelRange,
  hasItemLevelFilter,
  isInvalidItemLevelRange,
  clearItemLevelFilter,
  generationFilter,
  selectedTags,
  excludedTags,
  tagMatchMode,
  toggleTagFilter,
  toggleExcludeTagFilter,
  clearTagFilter,
  availableTagGroups,
  groupedAffixes,
  isEmpty,
  filteredModTotalCount,
  canSelectAllFiltered,
  expandedCategories,
  expandCategory,
  toggleCategory,
  hasAnyExpandedCategory,
  toggleAllCategories,
} = useAffixFilter({
  rawModsData,
  currentTypeGroups,
  selectedType,
  getCategoryLabel,
  getCategoryPriority,
});

const {
  selectedModsMap,
  selectedCountByAffinity,
  groupedSelectedMods,
  isModSelected,
  isTierSelected,
  toggleModSelection,
  toggleTierSelection,
  removeSelection: removeSingleSelection,
  selectAllFromCategories,
  toggleMaxLimit: toggleModMaxLimit,
  clearAllSelection,
  consumeBatchSelection,
  applyT1ToSelected,
} = useModSelection({ getCategoryLabel });

const { addStatFilter, addTierFilter, dispatchBatchSelection } = useStatFilterDispatcher({
  version,
  targetGroupIndex: () => targetGroupIndex,
  selectedType,
  currentTypeGroups,
  knownStats,
});

const expandedKeys = shallowRef<Set<string>>(new Set());
const toggleExpand = (key: string) => {
  const next = new Set(expandedKeys.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  expandedKeys.value = next;
};
const expandMod = (key: string) => {
  if (expandedKeys.value.has(key)) return;
  const next = new Set(expandedKeys.value);
  next.add(key);
  expandedKeys.value = next;
};

const fullModById = computed(() => new Map(currentTypeGroups.value.map((m) => [m.id, m])));

const resolveCanonicalTierIndex = (mod: ModGroup, filteredTierIndex: number): number => {
  const tier = mod.tiers?.[filteredTierIndex];
  const fullMod = fullModById.value.get(mod.id);
  if (!tier || !fullMod) return filteredTierIndex;
  const idx = fullMod.tiers.indexOf(tier);
  return idx !== -1 ? idx : filteredTierIndex;
};

const getFilteredTierNumber = (mod: ModGroup, idx: number): number => {
  const fullMod = fullModById.value.get(mod.id);
  const total = fullMod?.tiers?.length ?? mod.tiers.length;
  const canonicalIdx = resolveCanonicalTierIndex(mod, idx);
  return Math.max(1, total - canonicalIdx);
};

// 透過 FilterAffixListContext 注入給 ModItem 的穩定函式參考
const isModTierSelected = (idx: number, mod: ModGroup, affinity: string): boolean =>
  isTierSelected(mod.id, resolveCanonicalTierIndex(mod, idx), affinity);

const resolveModTierNumber = (_tier: ModTier, idx: number, mod: ModGroup): number =>
  getFilteredTierNumber(mod, idx);

const handleToggleTierSelection = (mod: ModGroup, tier: ModTier, idx: number, affinity: string) => {
  toggleTierSelection(mod, tier, resolveCanonicalTierIndex(mod, idx), affinity);
};

const selectAllCurrent = () => {
  selectAllFromCategories(groupedAffixes.value);
};

const handleApplyT1ToSelected = () => {
  applyT1ToSelected(
    filterModGroupsByItemLevel(currentTypeGroups.value, itemLevelRange.value),
    resolveCanonicalTierIndex,
  );
};

const confirmBatchSelection = () => {
  dispatchBatchSelection(consumeBatchSelection());
};

const toggleMaxLimit = (key: string) => {
  toggleModMaxLimit(key, currentTypeGroups.value);
};

// 詞綴多的類別一次掛載上千個 ModItem 會卡住切換，改為分批渲染
const { renderedCategories, revealMod } = useProgressiveAffixRender({
  categories: groupedAffixes,
  expandedCategories,
});

const {
  navAnchorsRef,
  scrollContainerRef,
  currentActiveCategory,
  setCurrentActiveCategory,
  scrollToCategory,
  scrollToMod,
  handleScroll,
} = useFilterNavigation({
  groupedAffixes,
  expandCategory,
  expandMod,
  getCategoryLabel,
  revealMod,
});

// 初次載入大類時預設將第一個大類設為目前導覽焦點
watch(
  groupedAffixes,
  (newGroups) => {
    if (newGroups.length > 0 && !currentActiveCategory.value) {
      setCurrentActiveCategory(newGroups[0].label);
    }
  },
  { immediate: true },
);

const shouldShowNavDivider = (index: number): boolean => {
  if (index <= 0) return false;
  const prev = groupedAffixes.value[index - 1];
  const curr = groupedAffixes.value[index];
  if (!prev || !curr) return false;
  return getAffinityNavTier(prev.affinity) !== getAffinityNavTier(curr.affinity);
};

let unsubscribePreferences = () => {};
let preferencesModule: PreferencesModule | null = null;
let pendingShowAffixModTags: boolean | null = null;
let isUnmounted = false;
const showAffixModTags = shallowRef<boolean>(DEFAULT_PREFERENCES.showAffixModTags);

const setShowAffixModTags = (show: boolean) => {
  showAffixModTags.value = show;
  if (preferencesModule) {
    pendingShowAffixModTags = null;
    void preferencesModule.update({ showAffixModTags: show });
  } else {
    // getPreferences 尚未完成時暫存使用者最新切換，待載入後立即補寫，避免被舊 snapshot 覆蓋
    pendingShowAffixModTags = show;
  }
};

onMounted(() => {
  void getPreferences(version).then((outcome) => {
    if (isUnmounted || !outcome.ok) return;
    preferencesModule = outcome.value;
    const queued = pendingShowAffixModTags;
    unsubscribePreferences = outcome.value.subscribe((snapshot) => {
      if (pendingShowAffixModTags !== null) return;
      showAffixModTags.value = snapshot.showAffixModTags;
    });
    if (queued !== null) {
      void outcome.value.update({ showAffixModTags: queued }).finally(() => {
        if (pendingShowAffixModTags === queued) pendingShowAffixModTags = null;
      });
    }
  });
});

onUnmounted(() => {
  isUnmounted = true;
  unsubscribePreferences();
});

watch(
  [() => isOpen, loading],
  ([open, isLoading], prev) => {
    const wasOpenAndLoaded = prev ? prev[0] && !prev[1] : false;
    if (!open || isLoading || wasOpenAndLoaded || affixDemoMode.value) return;
    const timerId = setTimeout(() => {
      searchInputRef.value?.focus();
      searchInputRef.value?.select();
    }, 60);
    onWatcherCleanup(() => clearTimeout(timerId));
  },
  { immediate: true },
);

// 切換物品類別後清空已選擇詞綴（大類展開重設已由 useAffixFilter 單一 watcher 負責，不需 flush: 'sync'）
watch(selectedType, () => {
  if (!affixDemoMode.value) clearAllSelection();
});

defineExpose<FilterPaneDemoHandle>({
  isLoading: () => loading.value,
  getSnapshot: () => ({
    selectedType: selectedType.value,
    searchQuery: searchQuery.value,
  }),
  restoreSnapshot: (snapshot) => {
    closeSelectDropdown();
    selectedType.value = snapshot.selectedType;
    searchQuery.value = snapshot.searchQuery;
  },
  selectTypeForDemo: (type) => {
    closeSelectDropdown();
    selectedType.value = type;
  },
  setSearchQueryForDemo: (query) => {
    searchQuery.value = query;
  },
  findDemoLifeMod: () => {
    const isPureLife = (m: ModGroup) =>
      (m.officialId === 'explicit.stat_3299347043' ||
        m.ids?.includes('explicit.stat_3299347043')) &&
      !m.key.includes('|||||');
    const found =
      currentTypeGroups.value.find(
        (m) => isPureLife(m) && (m.affinities?.includes('normal') ?? true),
      ) ??
      currentTypeGroups.value.find(isPureLife) ??
      currentTypeGroups.value.find(
        (m) =>
          m.officialId === 'explicit.stat_3299347043' ||
          m.ids?.includes('explicit.stat_3299347043'),
      );
    if (!found) return null;
    return {
      id: found.id,
      label: found.displayTemplate || found.displayKey || found.key,
    };
  },
});

const mutexConflicts = computed(() => {
  const selectedInputs: SelectedMutexInput[] = [];
  selectedModsMap.value.forEach((info, selectionKey) => {
    const modObj = fullModById.value.get(info.id);
    if (!modObj) return;
    selectedInputs.push({
      selectionKey,
      modId: modObj.id,
      label: formatMutexModLabel(modObj.displayTemplate || modObj.displayKey || modObj.key),
      generationType: modObj.generation_type,
      families: modObj.families,
    });
  });
  return computeSelectedMutexConflicts(selectedInputs, currentTypeGroups.value);
});

const activeAffixFilterLabels = computed(() => {
  const labels: string[] = [];
  const trimmed = searchQuery.value.trim();
  if (trimmed) {
    labels.push(t('common.filterTag.keyword', { query: trimmed }));
  }
  if (hasItemLevelFilter.value) {
    const min = String(itemLevelMin.value ?? '').trim();
    const max = String(itemLevelMax.value ?? '').trim();
    const range = min && max ? `${min}~${max}` : min ? `${min}~` : `~${max}`;
    labels.push(t('common.filterTag.itemLevel', { range }));
  }
  if (generationFilter.value === 'prefix') {
    labels.push(t('filterPane.generation.prefix'));
  } else if (generationFilter.value === 'suffix') {
    labels.push(t('filterPane.generation.suffix'));
  }
  for (const tag of selectedTags.value) {
    labels.push(t('common.filterTag.modTag', { tag: getModTagLabel(tag) }));
  }
  for (const tag of excludedTags.value) {
    labels.push(t('common.filterTag.excludeModTag', { tag: getModTagLabel(tag) }));
  }
  return labels;
});

const resetAffixFilters = () => {
  clearSearchQuery();
  clearItemLevelFilter();
  clearTagFilter();
  generationFilter.value = 'all';
};

const preventIfAffixDemo = (event: Event) => {
  if (affixDemoMode.value) event.preventDefault();
};

const itemLevelMaxValue = computed(() => itemLevelRange.value.max);
const conflictsByModId = computed(() => mutexConflicts.value.conflictsByModId);
const selectedTagSet = computed<ReadonlySet<string>>(() => new Set(selectedTags.value));
const excludedTagSet = computed<ReadonlySet<string>>(() => new Set(excludedTags.value));

provideFilterAffixListContext({
  generationFilter: readonly(generationFilter),
  searchQuery: readonly(searchQuery),
  expandedKeys: shallowReadonly(expandedKeys) as Readonly<ShallowRef<ReadonlySet<string>>>,
  itemLevelMax: itemLevelMaxValue,
  conflictsByModId,
  selectedTagSet,
  excludedTagSet,
  showModTags: readonly(showAffixModTags),
  isModSelected,
  isTierSelected: isModTierSelected,
  getTierNumber: resolveModTierNumber,
  toggleCategory,
  toggleExpand,
  toggleSelect: toggleModSelection,
  toggleTierSelect: handleToggleTierSelection,
  addFilter: (m, aff) => addStatFilter({ ...m, affinities: [aff] }),
  addTierFilter,
  toggleTag: toggleTagFilter,
  toggleExcludeTag: toggleExcludeTagFilter,
});
</script>

<template>
  <div
    class="filter-pane-container absolute top-[var(--pxd-pane-padding)] left-[var(--pxd-pane-padding)] right-[var(--pxd-pane-padding)] bottom-[var(--pxd-pane-padding)] flex flex-col"
  >
    <div class="tab-pane flex flex-col h-full box-border">
      <!-- 載入中狀態 -->
      <div
        v-if="loading"
        class="loading-state flex flex-col items-center justify-center py-[var(--pxd-space-2xl)]"
      >
        <div
          class="spinner size-6 border-2 border-border border-t-primary rounded-full animate-spin [animation-duration:0.8s] mb-[var(--pxd-space-md)]"
        ></div>
        <div class="loading-text text-[length:var(--pxd-font-body)] text-muted-foreground">
          {{ t('filterPane.loading') }}
        </div>
      </div>

      <div
        v-else
        class="pane-content split-layout flex flex-row flex-nowrap flex-1 gap-[var(--pxd-space-xl)] min-h-0 w-full"
      >
        <!-- 內嵌一體化左側快速跳轉導覽列 -->
        <div
          class="modal-nav-anchors-inline pxd-scrollbar w-[var(--pxd-filter-nav-width)] shrink-0 flex flex-col gap-[2px] bg-background border-r border-border pt-[var(--pxd-space-sm)] pr-[var(--pxd-space-xs)] pb-[var(--pxd-space-sm)] pl-0 overflow-y-auto min-h-0 box-border"
          ref="navAnchorsRef"
          v-if="groupedAffixes.length > 0"
        >
          <template v-for="(cat, idx) in groupedAffixes" :key="cat.label">
            <div
              v-if="shouldShowNavDivider(idx)"
              class="my-[var(--pxd-space-xs)] mx-[var(--pxd-space-xs)] border-t border-border/60 shrink-0"
              aria-hidden="true"
            />
            <div
              class="anchor-btn-inline shrink-0 flex items-center justify-center gap-1 min-h-[var(--control-height-sm,28px)] border border-transparent border-l-[3px] py-[var(--pxd-space-xs)] px-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-center cursor-pointer break-all whitespace-normal leading-[1.2] rounded-[var(--radius)] transition-colors select-none box-border"
              :class="
                currentActiveCategory === cat.label
                  ? 'active bg-primary/12 text-foreground border-l-primary font-semibold'
                  : 'bg-transparent text-muted-foreground border-l-transparent hover:bg-accent hover:text-accent-foreground'
              "
              @click="scrollToCategory(cat.label)"
              :title="t('filterPane.nav.jumpTo', { category: cat.label })"
            >
              <span class="anchor-text-inline">{{ cat.label }}</span>
              <span
                v-if="selectedCountByAffinity[cat.affinity]"
                class="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-primary/20 text-primary text-[length:var(--pxd-font-micro)] font-bold tabular-nums leading-none shrink-0"
              >
                {{ selectedCountByAffinity[cat.affinity] }}
              </span>
            </div>
          </template>
        </div>

        <!-- 左側主要區域 (包含 controls-row 與 mods-scroll-container) -->
        <div class="split-left-main flex-[7.2] flex flex-col min-h-0">
          <!-- 容器型類別子類快切列（如星團珠寶：巨型／中型／小型） -->
          <div
            v-if="activeContainerSubtypes && !headerPortalTarget"
            data-slot="subtype-quick-switch"
            class="flex flex-wrap items-center gap-[var(--pxd-space-xs)] mb-[var(--pxd-space-xs)]"
          >
            <span
              class="text-[length:var(--pxd-font-caption)] text-muted-foreground whitespace-nowrap select-none"
            >
              {{ activeContainerSubtypes.parentLabel }}
            </span>
            <ToggleGroup
              :model-value="selectedType"
              type="single"
              variant="outline"
              size="sm"
              class="shrink-0"
              @update:model-value="handleContainerSubtypeChange"
            >
              <ToggleGroupItem
                v-for="opt in activeContainerSubtypes.options"
                :key="opt.key"
                :value="opt.key"
                :title="opt.fullLabel"
                :data-subtype-key="opt.key"
                class="select-none data-[state=on]:font-bold"
              >
                {{ opt.label }}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div
            class="controls-row flex flex-wrap gap-[var(--pxd-space-sm)] mb-[var(--pxd-row-gap)] items-center"
          >
            <!-- 物品類別選擇器（掛載於 Sidebar 時 Teleport 至頂部標題列；單獨掛載時留在控制列內） -->
            <Teleport :to="headerPortalTarget || 'body'" :disabled="!headerPortalTarget">
              <div
                class="control-item item-type custom-select-container flex items-center gap-[var(--pxd-space-sm)] min-w-0 select-none"
                :class="headerPortalTarget ? 'flex-1' : 'flex-[1_1_104px] relative w-full'"
              >
                <span
                  v-if="headerPortalTarget"
                  class="text-muted-foreground/60 text-[length:var(--pxd-font-body)] select-none shrink-0"
                  aria-hidden="true"
                >
                  /
                </span>
                <Popover :open="isTypePopoverOpen" @update:open="handleTypePopoverOpenChange">
                  <PopoverTrigger as-child>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-filter-action="open-type-dialog"
                      class="justify-between font-normal"
                      :class="
                        headerPortalTarget ? 'min-w-[110px] max-w-[190px] shrink-0' : 'w-full'
                      "
                    >
                      <span class="truncate text-left flex-1">{{ getTypeName(selectedType) }}</span>
                      <ChevronDown
                        class="text-muted-foreground shrink-0 transition-transform duration-150"
                        :class="isTypePopoverOpen ? 'rotate-180' : ''"
                      />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    side="bottom"
                    :side-offset="6"
                    data-sidebar-dialog="affix-type"
                    :inert="affixDemoMode || undefined"
                    :class="[
                      'flex max-h-[min(80vh,700px)] w-[min(920px,calc(100vw-48px))] flex-col gap-0 overflow-hidden p-0 shadow-xl',
                      affixDemoMode ? 'pointer-events-none select-none' : '',
                    ]"
                    @close-auto-focus="(e) => e.preventDefault()"
                    @pointer-down-outside="preventIfAffixDemo"
                    @interact-outside="preventIfAffixDemo"
                    @escape-key-down="preventIfAffixDemo"
                  >
                    <ItemTypeSelectorPanel
                      ref="typePopoverPanelRef"
                      :search-query="typeSearchQuery"
                      :active-category="dialogActiveCategory"
                      :grouped-available-types="groupedAvailableTypes"
                      :recent-options="recentTypeOptions"
                      @update:search-query="setTypeSearchQuery"
                      @select="selectTypeOption"
                    />
                  </PopoverContent>
                </Popover>

                <!-- 容器型類別子類快切列：掛載於 Sidebar 時緊貼類別選擇器放在標題列 -->
                <div
                  v-if="headerPortalTarget && activeContainerSubtypes"
                  data-slot="subtype-quick-switch"
                  class="flex min-w-0 shrink items-center gap-[var(--pxd-space-xs)]"
                >
                  <span
                    class="text-[length:var(--pxd-font-caption)] text-muted-foreground whitespace-nowrap select-none"
                  >
                    {{ activeContainerSubtypes.parentLabel }}
                  </span>
                  <ToggleGroup
                    :model-value="selectedType"
                    type="single"
                    variant="outline"
                    size="sm"
                    class="shrink-0"
                    @update:model-value="handleContainerSubtypeChange"
                  >
                    <ToggleGroupItem
                      v-for="opt in activeContainerSubtypes.options"
                      :key="opt.key"
                      :value="opt.key"
                      :title="opt.fullLabel"
                      :data-subtype-key="opt.key"
                      class="select-none data-[state=on]:font-bold"
                    >
                      {{ opt.label }}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>

                <Button
                  v-if="headerPortalTarget && syncableOfficialCategory"
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-filter-action="sync-official-category"
                  class="shrink-0 font-normal text-muted-foreground hover:text-foreground gap-1"
                  :title="
                    t('filterPane.header.syncCategoryTitle', {
                      category: syncableOfficialCategory.label,
                    })
                  "
                  @click="syncOfficialCategory"
                >
                  <ArrowUpRight class="size-[var(--control-icon-sm,14px)] shrink-0" />
                  <span class="truncate">{{
                    t('filterPane.header.syncCategory', {
                      category: syncableOfficialCategory.label,
                    })
                  }}</span>
                </Button>

                <span
                  v-if="headerPortalTarget && targetGroupIndex > 0"
                  class="ml-auto inline-flex items-center px-2 py-0.5 rounded-[var(--radius-sm)] bg-muted border border-border text-[length:var(--pxd-font-caption)] text-muted-foreground font-medium shrink-0 select-none"
                >
                  {{ t('filterPane.header.targetGroup', { index: targetGroupIndex + 1 }) }}
                </span>
              </div>
            </Teleport>

            <!-- 關鍵字搜尋輸入框 (帶有一鍵清空打叉按鈕) -->
            <div
              class="control-item item-search relative flex flex-[2.2_1_175px] min-w-0 w-full items-center"
            >
              <Input
                ref="searchInputRef"
                v-model="searchQuery"
                type="text"
                size="sm"
                data-filter-search
                :placeholder="t('filterPane.search.placeholder')"
                class="w-full pr-7"
              />
              <Button
                v-if="searchQuery"
                type="button"
                variant="ghost"
                size="icon-sm"
                class="absolute right-1 top-1/2 -translate-y-1/2"
                :title="t('filterPane.search.clearTitle')"
                @click="clearSearchQuery"
              >
                <X />
              </Button>
            </div>

            <!-- 物品等級區間篩選輸入框 (下限 ~ 上限，帶有一鍵清空打叉按鈕) -->
            <div
              class="control-item item-level flex shrink-0 items-center gap-[var(--pxd-space-xs)]"
              :title="t('filterPane.itemLevel.title')"
            >
              <span
                class="text-[length:var(--pxd-font-caption)] text-muted-foreground whitespace-nowrap select-none"
              >
                {{ t('filterPane.itemLevel.label') }}
              </span>
              <div class="flex items-center gap-[var(--pxd-space-xs)]">
                <Input
                  id="filter-pane-item-level-min"
                  v-model="itemLevelMin"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  size="sm"
                  :aria-label="t('filterPane.itemLevel.minAria')"
                  :placeholder="t('filterPane.itemLevel.minPlaceholder')"
                  class="w-[50px] text-center [appearance:textfield] [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none"
                  :class="
                    isInvalidItemLevelRange
                      ? 'border-destructive/70 focus-visible:ring-destructive'
                      : ''
                  "
                />
                <span
                  class="text-[length:var(--pxd-font-caption)] text-muted-foreground select-none"
                >
                  ~
                </span>
                <Input
                  id="filter-pane-item-level-max"
                  v-model="itemLevelMax"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  size="sm"
                  :aria-label="t('filterPane.itemLevel.maxAria')"
                  :placeholder="t('filterPane.itemLevel.maxPlaceholder')"
                  class="w-[50px] text-center [appearance:textfield] [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none"
                  :class="
                    isInvalidItemLevelRange
                      ? 'border-destructive/70 focus-visible:ring-destructive'
                      : ''
                  "
                />
                <Button
                  v-if="hasItemLevelFilter"
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  :title="t('filterPane.itemLevel.clearTitle')"
                  @click="clearItemLevelFilter"
                >
                  <X />
                </Button>
              </div>
            </div>

            <!-- 前/後綴快速篩選 ToggleGroup -->
            <ToggleGroup
              v-model="generationFilter"
              type="single"
              variant="outline"
              size="sm"
              class="shrink-0"
            >
              <ToggleGroupItem
                value="all"
                :title="t('filterPane.generation.allTitle')"
                class="select-none data-[state=on]:font-bold"
              >
                {{ t('filterPane.generation.all') }}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="prefix"
                :title="t('filterPane.generation.prefixTitle')"
                class="select-none data-[state=on]:font-bold"
              >
                {{ t('filterPane.generation.prefix') }}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="suffix"
                :title="t('filterPane.generation.suffixTitle')"
                class="select-none data-[state=on]:font-bold"
              >
                {{ t('filterPane.generation.suffix') }}
              </ToggleGroupItem>
            </ToggleGroup>

            <!-- 詞綴標籤篩選與顯示設定 Popover -->
            <AffixTagFilterControl
              :available-tag-groups="availableTagGroups"
              :selected-tags="selectedTags"
              :excluded-tags="excludedTags"
              :tag-match-mode="tagMatchMode"
              :show-mod-tags="showAffixModTags"
              @toggle-tag="toggleTagFilter"
              @toggle-exclude-tag="toggleExcludeTagFilter"
              @clear-tags="clearTagFilter"
              @update:tag-match-mode="(mode) => (tagMatchMode = mode)"
              @update:show-mod-tags="setShowAffixModTags"
            />

            <!-- 右側輔助操作：搜尋時顯示全選符合；一律提供全部收合／全部展開 -->
            <div class="ml-auto flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
              <Button
                v-if="canSelectAllFiltered"
                type="button"
                variant="outline"
                size="sm"
                class="font-normal"
                :title="t('filterPane.actions.selectAllTitle')"
                @click="selectAllCurrent"
              >
                {{ t('filterPane.actions.selectAllFiltered', { count: filteredModTotalCount }) }}
              </Button>
              <Button
                v-if="!isEmpty"
                type="button"
                variant="outline"
                size="sm"
                data-filter-action="toggle-all-categories"
                class="font-normal gap-1"
                :title="
                  hasAnyExpandedCategory
                    ? t('filterPane.actions.collapseAllTitle')
                    : t('filterPane.actions.expandAllTitle')
                "
                @click="toggleAllCategories"
              >
                <ChevronsDownUp
                  v-if="hasAnyExpandedCategory"
                  class="size-[var(--control-icon-sm,14px)] shrink-0"
                />
                <ChevronsUpDown v-else class="size-[var(--control-icon-sm,14px)] shrink-0" />
                <span>{{
                  hasAnyExpandedCategory ? t('common.collapseAll') : t('common.expandAll')
                }}</span>
              </Button>
            </div>
          </div>

          <!-- 已選／已排除詞綴標籤膠囊列（僅在有篩選標籤時顯示） -->
          <AffixActiveTagChips
            :selected-tags="selectedTags"
            :excluded-tags="excludedTags"
            :tag-match-mode="tagMatchMode"
            @toggle-tag="toggleTagFilter"
            @toggle-exclude-tag="toggleExcludeTagFilter"
            @clear-tags="clearTagFilter"
          />

          <!-- 詞綴清單區 -->
          <div
            ref="scrollContainerRef"
            class="mods-scroll-container pxd-scrollbar flex-1 overflow-y-auto min-h-0 pr-[2px]"
            @scroll="handleScroll"
          >
            <FilterAffixSection
              v-for="cat in renderedCategories"
              :key="cat.label"
              :category="cat"
              :expanded="expandedCategories.has(cat.label)"
            />

            <SidebarFilterEmptyState
              v-if="isEmpty"
              class="empty-mods"
              :message="
                isInvalidItemLevelRange
                  ? t('filterPane.emptyInvalidItemLevelRange')
                  : t('filterPane.empty')
              "
              :active-filters="activeAffixFilterLabels"
              :show-reset="activeAffixFilterLabels.length > 0"
              @reset="resetAffixFilters"
            />
          </div>
        </div>

        <FilterSelectedPanel
          :selected-count="selectedModsMap.size"
          :grouped-selected-mods="groupedSelectedMods"
          :current-type-groups="currentTypeGroups"
          :selected-conflicts-by-key="mutexConflicts.selectedConflictsByKey"
          :conflict-group-count="mutexConflicts.conflictGroupCount"
          @scroll-to-mod="scrollToMod"
          @toggle-max-limit="toggleMaxLimit"
          @remove="removeSingleSelection"
          @confirm="confirmBatchSelection"
          @apply-t1="handleApplyT1ToSelected"
          @clear="clearAllSelection"
        />
      </div>

      <!-- 外部觸發（例如市集 T 階下拉切換物品類別）時的置中 Dialog -->
      <Dialog
        :open="isTypeDialogOpen"
        :modal="!affixDemoMode"
        @update:open="
          (open) => {
            if (!affixDemoMode) setSelectDialogOpen(open);
          }
        "
      >
        <DialogContent
          layer="nested"
          data-sidebar-dialog="affix-type"
          :inert="affixDemoMode || undefined"
          :overlay-class="affixDemoMode ? 'pointer-events-none' : undefined"
          close-class="top-[calc((var(--pxd-sidebar-affix-dialog-header-height)-var(--control-height-sm,28px))/2)] right-[var(--pxd-pane-padding)]"
          :class="[
            'flex h-auto max-h-[82vh] w-[calc(100vw-32px)] max-w-[920px] flex-col gap-0 overflow-hidden p-0',
            affixDemoMode ? 'pointer-events-none select-none' : '',
          ]"
          @close-auto-focus="(e) => e.preventDefault()"
          @pointer-down-outside="preventIfAffixDemo"
          @interact-outside="preventIfAffixDemo"
          @escape-key-down="preventIfAffixDemo"
        >
          <DialogHeader
            class="flex h-[var(--pxd-sidebar-affix-dialog-header-height)] shrink-0 flex-row items-center justify-between gap-[var(--pxd-space-md)] space-y-0 border-b border-border bg-background py-0 pl-[var(--pxd-pane-padding)] pr-[calc(var(--control-height-sm,28px)+var(--pxd-pane-padding)+var(--pxd-space-sm))]"
          >
            <DialogTitle class="text-[length:var(--pxd-font-section-title)] font-bold">
              {{ t('common.selectItemCategory') }}
            </DialogTitle>
            <div
              v-if="poexdSelectingTarget"
              class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)]"
              data-test="tier-type-sync-official-wrap"
            >
              <Checkbox
                id="pxd-tier-type-sync-official"
                data-test="tier-type-sync-official"
                :model-value="syncOfficialOnTypeSelect"
                @update:model-value="(val) => setSyncOfficialOnTypeSelect(val === true)"
              />
              <label
                for="pxd-tier-type-sync-official"
                class="cursor-pointer select-none whitespace-nowrap text-[length:var(--pxd-font-secondary)] text-muted-foreground hover:text-foreground"
                >{{ t('filterPane.dialog.syncOfficialCategory') }}</label
              >
            </div>
            <DialogDescription class="sr-only">{{
              t('filterPane.dialog.description')
            }}</DialogDescription>
          </DialogHeader>

          <ItemTypeSelectorPanel
            ref="typeDialogPanelRef"
            :search-query="typeSearchQuery"
            :active-category="dialogActiveCategory"
            :grouped-available-types="groupedAvailableTypes"
            :recent-options="recentTypeOptions"
            @update:search-query="setTypeSearchQuery"
            @select="selectTypeOption"
          />
        </DialogContent>
      </Dialog>
    </div>
  </div>
</template>
