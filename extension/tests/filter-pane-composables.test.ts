// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import type { CategoryGroup, ModGroup } from '@/components/sidebar/types';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { getTradeMapping } from '@/components/sidebar/mapping-registry';
import { useModSelection } from '@/components/sidebar/composables/useModSelection';
import { useStatFilterDispatcher } from '@/components/sidebar/composables/useStatFilterDispatcher';
import { useOfficialCategorySync } from '@/components/sidebar/composables/useOfficialCategorySync';
import { useItemTypeSelector } from '@/components/sidebar/composables/useItemTypeSelector';
import {
  clearTierCategorySelectionTarget,
  setTierCategorySelectionTarget,
} from '@/utils/tier-slot-registry';
import { cleanupTrackedVueResources, flushPromises, withSetup } from './helpers/vue-test';

const makeMod = (overrides: Partial<ModGroup> = {}): ModGroup => ({
  id: 'mod_life',
  officialId: 'explicit.stat_life',
  key: '+# to maximum Life',
  displayKey: '最大生命',
  displayTemplate: '+# 最大生命',
  details: 'Lv.1',
  generation_type: '1',
  affinities: ['normal'],
  tiers: [
    {
      id: 'explicit.stat_life',
      officialId: 'explicit.stat_life',
      key: '+# to maximum Life',
      level: '1',
      values: [['10', '20']],
      types: ['body-armour'],
      displayKey: '最大生命',
      displayTemplate: '+# 最大生命',
      generation_type: '1',
      affinities: ['normal'],
    },
  ],
  ...overrides,
});

describe('useModSelection batch mutations and projections', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('selects all from categories, computes affinity counts & grouped mods, and atomically consumes batch selection', () => {
    const validMod = makeMod({ id: 'mod_life', officialId: 'explicit.stat_life' });
    const unmatchedMod = makeMod({
      id: 'mod_unmatched',
      officialId: undefined,
      ids: undefined,
      key: 'unmatched mod',
    });
    const categories: CategoryGroup[] = [
      {
        affinity: 'normal',
        label: '一般',
        prefixes: [validMod],
        suffixes: [],
        all: [],
        hasSplit: true,
        priority: 1,
      },
      {
        affinity: 'shaper',
        label: '塑者',
        prefixes: [],
        suffixes: [unmatchedMod],
        all: [],
        hasSplit: true,
        priority: 2,
      },
    ];

    const selection = useModSelection({
      getCategoryLabel: (aff) => (aff === 'normal' ? '一般' : aff),
    });

    selection.selectAllFromCategories(categories);
    expect(selection.selectedModsMap.value.size).toBe(1);
    expect(selection.selectedCountByAffinity.value).toEqual({ normal: 1 });
    expect(selection.groupedSelectedMods.value).toHaveLength(1);
    expect(selection.groupedSelectedMods.value[0].label).toBe('一般');

    // Manually toggle unmatched mod to verify consumeBatchSelection separates valid vs skipped
    selection.toggleModSelection(unmatchedMod, 'shaper');
    expect(selection.selectedModsMap.value.size).toBe(2);

    const batch = selection.consumeBatchSelection();
    expect(batch.items).toHaveLength(2);
    expect(batch.validItems).toHaveLength(1);
    expect(batch.skippedCount).toBe(1);
    expect(selection.selectedModsMap.value.size).toBe(0);
  });
});

describe('useStatFilterDispatcher', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('dispatches compound multi-id stats, closes modal on single add, and dispatches batch with toast', () => {
    const addEvents: Array<Record<string, unknown>> = [];
    const toastEvents: Array<Record<string, unknown>> = [];
    let closeCount = 0;

    const offAdd = listenPoeEvent('poexd-add-stat-filter', (detail) => {
      addEvents.push(detail as unknown as Record<string, unknown>);
    });
    const offToast = listenPoeEvent('poexd-toast', (detail) => {
      toastEvents.push(detail as unknown as Record<string, unknown>);
    });
    const offClose = listenPoeEvent('poexd-close-affix-modal', () => {
      closeCount += 1;
    });

    const lifeMod = makeMod();
    const dispatcher = useStatFilterDispatcher({
      version: 'poe1',
      targetGroupIndex: () => 2,
      selectedType: () => 'body-armour',
      currentTypeGroups: () => [lifeMod],
      knownStats: () => ({
        'explicit.stat_a': { text: 'Stat A' },
        'explicit.stat_b': { text: 'Stat B' },
      }),
    });

    dispatcher.addStatFilter(
      {
        key: 'A|||||B',
        displayKey: '甲|||||乙',
        ids: ['explicit.stat_a', 'explicit.stat_b'],
        affinities: ['normal'],
      },
      ['10', '20'],
      ['30', '40'],
    );

    expect(addEvents).toHaveLength(2);
    expect(addEvents[0]).toMatchObject({
      statId: 'explicit.stat_a',
      groupIndex: 2,
      min: '10',
      max: '30',
      category: 'body-armour',
    });
    expect(addEvents[1]).toMatchObject({
      statId: 'explicit.stat_b',
      groupIndex: 2,
      min: '20',
      max: '40',
    });
    expect(closeCount).toBe(1);
    expect(toastEvents).toHaveLength(2);

    // Batch dispatch
    addEvents.length = 0;
    toastEvents.length = 0;
    dispatcher.dispatchBatchSelection({
      items: [
        {
          id: lifeMod.id,
          officialId: lifeMod.officialId,
          key: lifeMod.key,
          displayKey: lifeMod.displayKey,
          displayTemplate: lifeMod.displayTemplate,
          affinities: ['normal'],
        },
      ],
      validItems: [
        {
          id: lifeMod.id,
          officialId: lifeMod.officialId,
          key: lifeMod.key,
          displayKey: lifeMod.displayKey,
          displayTemplate: lifeMod.displayTemplate,
          affinities: ['normal'],
        },
      ],
      skippedCount: 0,
    });

    expect(addEvents).toHaveLength(1);
    expect(toastEvents).toHaveLength(1);
    expect(closeCount).toBe(2);

    offAdd();
    offToast();
    offClose();
  });
});

describe('useOfficialCategorySync', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('queues detected equipment type until availableTypes loads without flush:sync, and syncs official category', async () => {
    const selectedType = shallowRef('body-armour');
    const availableTypes = shallowRef<string[]>([]);
    const isOpen = shallowRef(false);
    const affixDemoMode = shallowRef(false);
    const onTypeAutoSwitched = vi.fn();
    const mapping = getTradeMapping('poe1');

    const setOfficialEvents: Array<{ option: string }> = [];
    const offSet = listenPoeEvent('poexd-set-official-category', (detail) => {
      setOfficialEvents.push(detail);
    });

    const { result, unmount } = withSetup(() =>
      useOfficialCategorySync({
        version: 'poe1',
        selectedType,
        availableTypes,
        typeRowConfigs: mapping.typeRowConfigs,
        getTypeName: (k) => mapping.typeNames[k] || k,
        isOpen,
        affixDemoMode,
        onTypeAutoSwitched,
      }),
    );

    // Event arrives before availableTypes is hydrated
    dispatchPoeEvent('poexd-equipment-type-changed', { type: 'helmet' });
    expect(selectedType.value).toBe('body-armour');

    // Hydrate availableTypes -> pending detected type is applied automatically
    availableTypes.value = ['body-armour', 'helmet', 'boots'];
    await nextTick();
    expect(selectedType.value).toBe('helmet');
    expect(onTypeAutoSwitched).toHaveBeenCalledTimes(1);

    // User switches locally to boots -> syncableOfficialCategory becomes non-null
    selectedType.value = 'boots';
    await nextTick();
    expect(result.syncableOfficialCategory.value?.mainCategory).toBe('boots');

    result.syncOfficialCategory();
    expect(setOfficialEvents).toHaveLength(1);
    expect(result.syncableOfficialCategory.value).toBeNull();

    unmount();
    offSet();
  });
});

describe('useItemTypeSelector', () => {
  afterEach(() => {
    clearTierCategorySelectionTarget();
    cleanupTrackedVueResources();
  });

  it('opens centered dialog on external trigger, records recent types, and handles tier target selection', async () => {
    const selectedType = shallowRef('body-armour');
    const availableTypes = shallowRef(['body-armour', 'helmet', 'boots']);
    const isOpen = shallowRef(true);
    const affixDemoMode = shallowRef(false);
    const mapping = getTradeMapping('poe1');
    const openChanges: boolean[] = [];
    const syncedTypes: string[] = [];

    const statCatEvents: Array<Record<string, unknown>> = [];
    const offStatCat = listenPoeEvent('poexd-update-stat-category', (detail) => {
      statCatEvents.push(detail as unknown as Record<string, unknown>);
    });

    const { result, unmount } = withSetup(() =>
      useItemTypeSelector({
        selectedType,
        availableTypes,
        typeNames: mapping.typeNames,
        tradeMapping: mapping,
        isOpen,
        affixDemoMode,
        getTypeName: (k) => (mapping.typeNames[k] || k).replace(/\s*\([^)]*\)/g, '').trim(),
        getPopoverPanel: () => null,
        getDialogPanel: () => null,
        onOpenChange: (open) => openChanges.push(open),
        onSyncOfficialCategory: (type) => syncedTypes.push(type),
      }),
    );

    // Selecting normally updates selectedType and recentTypeOptions
    await result.selectTypeOption('helmet');
    expect(selectedType.value).toBe('helmet');
    expect(result.recentTypeOptions.value.map((o) => o.key)).toEqual(['helmet']);

    // External trigger opens centered dialog
    setTierCategorySelectionTarget({
      groupIndex: 0,
      filterIndex: 1,
      bindingId: 'b1',
      currentCategory: 'boots',
      availableTypes: ['boots', 'helmet'],
    });
    dispatchPoeEvent('poexd-trigger-select-type-modal');
    await flushPromises();
    expect(result.isTypeDialogOpen.value).toBe(true);
    expect(result.isTypePopoverOpen.value).toBe(false);
    expect(openChanges).toContain(true);

    result.setSyncOfficialOnTypeSelect(true);
    await result.selectTypeOption('boots');
    expect(statCatEvents).toHaveLength(1);
    expect(statCatEvents[0]).toMatchObject({ groupIndex: 0, filterIndex: 1, category: 'boots' });
    expect(syncedTypes).toEqual(['boots']);
    expect(result.isSelectDropdownOpen.value).toBe(false);

    unmount();
    offStatCat();
  });
});
