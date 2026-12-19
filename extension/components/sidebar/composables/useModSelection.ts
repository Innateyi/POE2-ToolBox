import { computed, shallowReadonly, shallowRef, type ShallowRef } from 'vue';
import { countMissingOfficialIdParts, getTierFilterBounds, hasAnyOfficialId } from '../utils';
import type { CategoryGroup, ModGroup, ModTier, SelectedModInfo } from '../types';

export interface UseModSelectionOptions {
  getCategoryLabel?: (affinity: string) => string;
}

export interface BatchSelectionResult {
  items: SelectedModInfo[];
  validItems: SelectedModInfo[];
  skippedCount: number;
}

export function useModSelection(options: UseModSelectionOptions = {}) {
  const { getCategoryLabel = (affinity: string) => affinity } = options;
  const selectedModsMap = shallowRef<Map<string, SelectedModInfo>>(new Map());

  const isModSelected = (modId: string, affinity: string) => {
    return selectedModsMap.value.has(`${modId}_${affinity}`);
  };

  const isTierSelected = (modId: string, tierIndex: number, affinity: string) => {
    const info = selectedModsMap.value.get(`${modId}_${affinity}`);
    if (info && info.selectedTierIndex !== undefined) {
      return tierIndex >= info.selectedTierIndex;
    }
    return false;
  };

  const toggleModSelection = (mod: ModGroup, currentAffinity: string) => {
    const key = `${mod.id}_${currentAffinity}`;
    const newMap = new Map(selectedModsMap.value);
    if (newMap.has(key) && newMap.get(key)?.selectedTierIndex === undefined) {
      newMap.delete(key);
    } else {
      newMap.set(key, {
        id: mod.id,
        officialId: mod.officialId,
        ids: mod.ids,
        key: mod.key,
        displayKey: mod.displayKey,
        displayTemplate: mod.displayTemplate,
        affinities: [currentAffinity],
      });
    }
    selectedModsMap.value = newMap;
  };

  const toggleTierSelection = (
    mod: ModGroup,
    tier: ModTier,
    tierIndex: number,
    currentAffinity: string,
  ) => {
    const key = `${mod.id}_${currentAffinity}`;
    const newMap = new Map(selectedModsMap.value);

    if (newMap.has(key) && newMap.get(key)?.selectedTierIndex === tierIndex) {
      newMap.delete(key);
    } else {
      const { atLeast } = getTierFilterBounds(mod.key, tier);
      newMap.set(key, {
        id: mod.id,
        officialId: tier.id || tier.officialId || mod.officialId,
        ids: tier.ids || mod.ids,
        key: mod.key,
        displayKey: mod.displayKey,
        displayTemplate: mod.displayTemplate,
        affinities: [currentAffinity],
        ...atLeast,
        selectedTierIndex: tierIndex,
      });
    }
    selectedModsMap.value = newMap;
  };

  const removeSelection = (key: string) => {
    if (!selectedModsMap.value.has(key)) return;
    const newMap = new Map(selectedModsMap.value);
    newMap.delete(key);
    selectedModsMap.value = newMap;
  };

  const selectMods = (entries: ReadonlyArray<{ mod: ModGroup; affinity: string }>) => {
    const newMap = new Map(selectedModsMap.value);
    let changed = false;
    for (const { mod, affinity } of entries) {
      const hasId = hasAnyOfficialId(mod);
      if (!hasId) continue;
      const key = `${mod.id}_${affinity}`;
      if (!newMap.has(key)) {
        newMap.set(key, {
          id: mod.id,
          officialId: mod.officialId,
          ids: mod.ids,
          key: mod.key,
          displayKey: mod.displayKey,
          displayTemplate: mod.displayTemplate,
          affinities: [affinity],
        });
        changed = true;
      }
    }
    if (changed) selectedModsMap.value = newMap;
  };

  const selectAllFromCategories = (categories: readonly CategoryGroup[]) => {
    const entries: Array<{ mod: ModGroup; affinity: string }> = [];
    categories.forEach((cat) => {
      const allCurrentMods = [...cat.prefixes, ...cat.suffixes, ...cat.all];
      allCurrentMods.forEach((mod) => {
        entries.push({ mod, affinity: cat.affinity });
      });
    });
    selectMods(entries);
  };

  const toggleMaxLimit = (key: string, currentTypeGroups: readonly ModGroup[]) => {
    const info = selectedModsMap.value.get(key);
    if (!info) return;
    const newMap = new Map(selectedModsMap.value);
    const modObj = currentTypeGroups.find((m) => m.id === info.id);
    const tier =
      info.selectedTierIndex !== undefined ? modObj?.tiers?.[info.selectedTierIndex] : undefined;
    // 負值階級（市集填 -18）的「至少此階」在最大值，上限改在最小值
    const capField = tier?.tradeNegated ? 'mins' : 'maxs';
    if (info[capField]) {
      newMap.set(key, { ...info, [capField]: undefined });
    } else if (modObj && tier) {
      const { cap } = getTierFilterBounds(modObj.key, tier);
      newMap.set(key, { ...info, [capField]: cap });
    } else {
      newMap.set(key, { ...info });
    }
    selectedModsMap.value = newMap;
  };

  const clearAllSelection = () => {
    if (selectedModsMap.value.size === 0) return;
    selectedModsMap.value = new Map();
  };

  /** 原子地取出並清空已選清單，區分具備官方 ID 的有效項目與略過筆數 */
  const consumeBatchSelection = (): BatchSelectionResult => {
    if (selectedModsMap.value.size === 0) {
      return { items: [], validItems: [], skippedCount: 0 };
    }
    const items = Array.from(selectedModsMap.value.values());
    clearAllSelection();
    const validItems = items.filter((info) => hasAnyOfficialId(info));
    const skippedCount = items.reduce((sum, info) => sum + countMissingOfficialIdParts(info), 0);
    return {
      items,
      validItems,
      skippedCount,
    };
  };

  const applyT1ToSelected = (
    currentTypeGroups: ModGroup[],
    resolveTierIndex?: (mod: ModGroup, localTierIndex: number) => number,
  ) => {
    const newMap = new Map(selectedModsMap.value);
    const updatedMap = new Map<string, SelectedModInfo>();

    newMap.forEach((info, mapKey) => {
      const modObj = currentTypeGroups.find((m) => m.id === info.id);
      if (modObj && modObj.tiers && modObj.tiers.length > 0) {
        const localIdx = modObj.tiers.length - 1; // T1 最強 (在我們的 sorted list 中最後一個是 T1 最強)
        const tIdx = resolveTierIndex ? resolveTierIndex(modObj, localIdx) : localIdx;
        const tier = modObj.tiers[localIdx];
        const { atLeast } = getTierFilterBounds(modObj.key, tier);

        updatedMap.set(mapKey, {
          id: info.id,
          officialId: tier.id || tier.officialId || modObj.officialId,
          ids: tier.ids || modObj.ids,
          key: info.key,
          displayKey: info.displayKey,
          displayTemplate: info.displayTemplate,
          affinities: info.affinities,
          ...atLeast,
          selectedTierIndex: tIdx,
        });
      } else {
        updatedMap.set(mapKey, info);
      }
    });
    selectedModsMap.value = updatedMap;
  };

  const selectedCountByAffinity = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    selectedModsMap.value.forEach((info) => {
      const aff = info.affinities?.[0] || 'normal';
      counts[aff] = (counts[aff] || 0) + 1;
    });
    return counts;
  });

  const groupedSelectedMods = computed(() => {
    const groups: Record<string, { label: string; items: Array<[string, SelectedModInfo]> }> = {};

    selectedModsMap.value.forEach((info, key) => {
      const aff = info.affinities && info.affinities.length > 0 ? info.affinities[0] : 'normal';
      const label = getCategoryLabel(aff);

      if (!groups[aff]) {
        groups[aff] = {
          label,
          items: [],
        };
      }
      groups[aff].items.push([key, info]);
    });

    return Object.values(groups);
  });

  return {
    selectedModsMap: shallowReadonly(selectedModsMap) as Readonly<
      ShallowRef<ReadonlyMap<string, SelectedModInfo>>
    >,
    selectedCountByAffinity,
    groupedSelectedMods,
    isModSelected,
    isTierSelected,
    toggleModSelection,
    toggleTierSelection,
    removeSelection,
    selectMods,
    selectAllFromCategories,
    toggleMaxLimit,
    clearAllSelection,
    consumeBatchSelection,
    applyT1ToSelected,
  };
}
