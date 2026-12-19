import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  onWatcherCleanup,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import type { TradeMapping } from '../mapping-registry';
import { useDebouncedRef } from './useDebouncedSearch';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import {
  VIRTUAL_CONTAINER_PARENT_TYPES,
  isContainerOnlyParentType,
  resolveActiveContainerSubtypes,
} from '@/utils/item-category-hierarchy';
import {
  clearTierCategorySelectionTarget,
  getTierCategorySelectionTarget,
  refreshAndReopenTierSlot,
  type TierCategorySelectionTarget,
} from '@/utils/tier-slot-registry';

export interface TypeOption {
  key: string;
  label: string;
  fullLabel: string;
  searchText: string;
}

export interface TypeRow {
  mainOption?: TypeOption;
  subOptions: TypeOption[];
  rowLabel?: string;
}

export interface TypeGroup {
  groupLabel: string;
  rows: TypeRow[];
  singleOptions: TypeOption[];
}

export interface ItemTypeSelectorPanelHandle {
  focusSearchInput: () => void;
  scrollToSelected: () => void;
}

export interface UseItemTypeSelectorOptions {
  selectedType: Ref<string>;
  availableTypes: MaybeRefOrGetter<readonly string[]>;
  typeNames: Readonly<Record<string, string>>;
  tradeMapping: TradeMapping;
  isOpen: MaybeRefOrGetter<boolean>;
  affixDemoMode: MaybeRefOrGetter<boolean>;
  getTypeName: (type: string) => string;
  getPopoverPanel: () => ItemTypeSelectorPanelHandle | null;
  getDialogPanel: () => ItemTypeSelectorPanelHandle | null;
  onOpenChange?: (isOpen: boolean) => void;
  onSyncOfficialCategory?: (type: string) => void;
}

const getShortNameWithoutEnglish = (fullName: string) => {
  if (!fullName) return '';
  return fullName.replace(/\s*\([^)]*\)/g, '').trim();
};

/**
 * 物品類別選擇器（Popover / 置中 Dialog 雙模式）：
 * 管理開合狀態、關鍵字防抖過濾、分組與子類快切列、近期選擇清單、
 * 以及從官方 T 階下拉選單觸發的跨元件類別選取流程。
 */
export function useItemTypeSelector({
  selectedType,
  availableTypes,
  typeNames,
  tradeMapping,
  isOpen,
  affixDemoMode,
  getTypeName,
  getPopoverPanel,
  getDialogPanel,
  onOpenChange,
  onSyncOfficialCategory,
}: UseItemTypeSelectorOptions) {
  const isSelectDropdownOpen = shallowRef(false);
  const typeSearchQuery = shallowRef('');
  const debouncedTypeSearchQuery = useDebouncedRef(typeSearchQuery);
  const poexdSelectingTarget = shallowRef<TierCategorySelectionTarget | null>(null);
  const forceCenteredTypeDialog = shallowRef(false);
  const recentTypes = shallowRef<string[]>([]);
  // T 階按鈕開啟「選擇物品類別」時，是否同時將選取結果套用到官方道具類別過濾（工作階段內保留勾選狀態）
  const syncOfficialOnTypeSelect = shallowRef(false);

  const useCenteredTypeDialog = computed(
    () => forceCenteredTypeDialog.value || Boolean(poexdSelectingTarget.value) || !toValue(isOpen),
  );
  const isTypePopoverOpen = computed(
    () => isSelectDropdownOpen.value && !useCenteredTypeDialog.value,
  );
  const isTypeDialogOpen = computed(
    () => isSelectDropdownOpen.value && useCenteredTypeDialog.value,
  );

  const setTypeSearchQuery = (val: string) => {
    typeSearchQuery.value = val;
  };

  const setSyncOfficialOnTypeSelect = (checked: boolean) => {
    syncOfficialOnTypeSelect.value = checked;
  };

  const recordRecentType = (type: string) => {
    if (!type) return;
    recentTypes.value = [type, ...recentTypes.value.filter((t) => t !== type)].slice(0, 6);
  };

  const closeSelectDropdown = () => {
    isSelectDropdownOpen.value = false;
    forceCenteredTypeDialog.value = false;
    poexdSelectingTarget.value = null;
    clearTierCategorySelectionTarget();
  };

  const setSelectDialogOpen = (open: boolean) => {
    if (open) {
      typeSearchQuery.value = '';
      isSelectDropdownOpen.value = true;
      return;
    }
    closeSelectDropdown();
  };

  const handleTypePopoverOpenChange = (open: boolean) => {
    if (toValue(affixDemoMode)) return;
    setSelectDialogOpen(open);
  };

  const handleTriggerSelectTypeModal = () => {
    forceCenteredTypeDialog.value = true;
    typeSearchQuery.value = '';
    isSelectDropdownOpen.value = true;
  };

  watch(isSelectDropdownOpen, (open) => {
    onOpenChange?.(open);
    if (open) {
      poexdSelectingTarget.value = getTierCategorySelectionTarget();
      if (toValue(affixDemoMode)) return;
      const timerId = setTimeout(() => {
        const panel = useCenteredTypeDialog.value ? getDialogPanel() : getPopoverPanel();
        panel?.focusSearchInput();
        panel?.scrollToSelected();
      }, 100);
      onWatcherCleanup(() => clearTimeout(timerId));
    } else {
      poexdSelectingTarget.value = null;
      clearTierCategorySelectionTarget();
    }
  });

  const activeContainerSubtypes = computed(() =>
    resolveActiveContainerSubtypes({
      typeRowConfigs: tradeMapping.typeRowConfigs,
      selectedType: selectedType.value,
      availableTypes: toValue(availableTypes) as string[],
      typeNames: typeNames as Record<string, string>,
      getTypeName,
    }),
  );

  const groupedAvailableTypes = computed((): TypeGroup[] => {
    let rawTypes: readonly string[] = toValue(availableTypes);
    const target = poexdSelectingTarget.value;
    if (target && Array.isArray(target.availableTypes)) {
      rawTypes = target.availableTypes;
    }
    const query = debouncedTypeSearchQuery.value.trim().toLowerCase();

    const typeRowConfigs = tradeMapping.typeRowConfigs;
    const groupsToUse = tradeMapping.groups;

    const getOptionObj = (key: string, customShortLabel?: string): TypeOption => {
      const fullLabel = typeNames[key] || key.toUpperCase();
      // 如果是子按鈕且指定了縮寫，使用該縮寫。否則去除英文後作為 label
      const label = customShortLabel || getShortNameWithoutEnglish(fullLabel);
      const searchText = `${key} ${fullLabel} ${label}`.toLowerCase();
      return {
        key,
        label,
        fullLabel,
        searchText,
      };
    };

    return groupsToUse
      .map((g) => {
        const rows: TypeRow[] = [];
        const usedKeys = new Set<string>();

        typeRowConfigs.forEach((rowConfig) => {
          const mainKey = rowConfig.mainKey;
          // 虛擬容器父類只供官方泛用類別的子類快切，類別選擇器維持原本的單一按鈕
          if (VIRTUAL_CONTAINER_PARENT_TYPES.has(mainKey)) return;
          const subKeysObj = rowConfig.subKeys as Record<string, string>;

          const availableSubKeys = Object.keys(subKeysObj).filter(
            (sk) => g.keys.includes(sk) && rawTypes.includes(sk),
          );
          const hideParentOption =
            isContainerOnlyParentType(mainKey) && availableSubKeys.length > 0;
          if (hideParentOption) usedKeys.add(mainKey);
          const isMainKeyInGroup =
            !hideParentOption && g.keys.includes(mainKey) && rawTypes.includes(mainKey);

          if (isMainKeyInGroup || availableSubKeys.length > 0) {
            const rowLabel = getShortNameWithoutEnglish(
              typeNames[mainKey] || mainKey.toUpperCase(),
            );
            const parentSearchTerms = hideParentOption
              ? ` ${mainKey} ${typeNames[mainKey] || ''} ${rowLabel}`.toLowerCase()
              : '';

            let mainOption = isMainKeyInGroup ? getOptionObj(mainKey) : undefined;
            if (isMainKeyInGroup) usedKeys.add(mainKey);

            let subOptions = availableSubKeys.map((sk) => {
              usedKeys.add(sk);
              const opt = getOptionObj(sk, subKeysObj[sk]);
              return parentSearchTerms
                ? { ...opt, searchText: `${opt.searchText}${parentSearchTerms}` }
                : opt;
            });

            if (query) {
              if (mainOption && !mainOption.searchText.includes(query)) {
                mainOption = undefined;
              }
              subOptions = subOptions.filter((so) => so.searchText.includes(query));
            }

            if (mainOption || subOptions.length > 0) {
              rows.push({
                mainOption,
                subOptions,
                rowLabel,
              });
            }
          }
        });

        let singleOptions = g.keys
          .filter((k) => rawTypes.includes(k) && !usedKeys.has(k))
          .map((k) => getOptionObj(k));

        if (query) {
          singleOptions = singleOptions.filter((so) => so.searchText.includes(query));
        }

        return {
          groupLabel: g.groupLabel,
          rows,
          singleOptions,
        };
      })
      .filter((g) => g.rows.length > 0 || g.singleOptions.length > 0);
  });

  const dialogActiveCategory = computed(() => {
    const target = poexdSelectingTarget.value;
    if (target && target.currentCategory !== undefined) {
      return target.currentCategory;
    }
    return selectedType.value;
  });

  const recentTypeOptions = computed(() => {
    const availableSet = new Set(toValue(availableTypes));
    return recentTypes.value
      .filter((key) => availableSet.has(key) && !isContainerOnlyParentType(key))
      .map((key) => ({
        key,
        label: getTypeName(key),
        fullLabel: typeNames[key] || getTypeName(key),
      }));
  });

  const selectTypeOption = async (type: string) => {
    const target = poexdSelectingTarget.value || getTierCategorySelectionTarget();
    poexdSelectingTarget.value = null;
    clearTierCategorySelectionTarget();
    isSelectDropdownOpen.value = false;

    if (target) {
      const { groupIndex, filterIndex, bindingId, slotKey } = target;

      // 1. 同步寫入 Vuex 的不可列舉屬性並標記 DOM
      dispatchPoeEvent('poexd-update-stat-category', {
        groupIndex,
        filterIndex,
        bindingId: bindingId ?? '',
        category: type,
      });

      // 2. 若使用者勾選「同時套用到官方道具過濾」，一併同步官方類別下拉選單
      if (syncOfficialOnTypeSelect.value) {
        onSyncOfficialCategory?.(type);
      }

      // 3. 依 stable Tier slot identity 重新計算該 slot domain snapshot 並開啟原生 Trigger
      if (slotKey) {
        await refreshAndReopenTierSlot(slotKey);
      }
    } else {
      recordRecentType(type);
      selectedType.value = type;
    }
  };

  const handleContainerSubtypeChange = (value: unknown) => {
    if (typeof value === 'string' && value && value !== selectedType.value) {
      void selectTypeOption(value);
    }
  };

  let removeSelectTypeModalListener = () => {};
  const startListening = () => {
    removeSelectTypeModalListener = listenPoeEvent(
      'poexd-trigger-select-type-modal',
      handleTriggerSelectTypeModal,
    );
  };

  if (getCurrentInstance()) {
    onMounted(startListening);
  } else {
    startListening();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (isSelectDropdownOpen.value) onOpenChange?.(false);
      removeSelectTypeModalListener();
    });
  }

  return {
    isSelectDropdownOpen: readonly(isSelectDropdownOpen),
    isTypePopoverOpen,
    isTypeDialogOpen,
    typeSearchQuery: readonly(typeSearchQuery),
    poexdSelectingTarget: readonly(poexdSelectingTarget),
    syncOfficialOnTypeSelect: readonly(syncOfficialOnTypeSelect),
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
  };
}
