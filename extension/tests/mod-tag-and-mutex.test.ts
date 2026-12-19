// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import { trackMountedApp } from './helpers/vue-test';
import type { CategoryGroup, ModGroup, SelectedModInfo } from '@/components/sidebar/types';
import {
  sliceCategoryGroup,
  type RenderedCategoryGroup,
} from '@/components/sidebar/composables/useProgressiveAffixRender';
import { useAffixFilter } from '@/components/sidebar/composables/useAffixFilter';
import AffixActiveTagChips from '@/components/sidebar/AffixActiveTagChips.vue';
import AffixTagFilterControl from '@/components/sidebar/AffixTagFilterControl.vue';
import FilterAffixSection from '@/components/sidebar/FilterAffixSection.vue';
import { provideStubFilterAffixListContext } from './helpers/context-stubs';
import FilterSelectedPanel from '@/components/sidebar/FilterSelectedPanel.vue';
import {
  collectAvailableModTagGroups,
  getModTagTone,
  modMatchesSelectedTags,
  orderDisplayModTags,
} from '@/utils/mod-tag-catalog';
import {
  computeSelectedMutexConflicts,
  formatMutexModLabel,
  orderModsByMutexCluster,
  partitionModsByMutexCluster,
} from '@/utils/mod-mutex';

const makeMod = (overrides: Partial<ModGroup> & { id: string; key: string }): ModGroup => ({
  officialId: `explicit.${overrides.id}`,
  displayKey: overrides.key,
  displayTemplate: overrides.key,
  details: '',
  tiers: [
    {
      affinities: overrides.affinities ?? ['normal'],
      generation_type: overrides.generation_type ?? '1',
      key: overrides.key,
      displayKey: overrides.key,
      displayTemplate: overrides.key,
      level: '1',
      values: [['10', '20']],
      types: ['wand'],
      id: `explicit.${overrides.id}`,
    },
  ],
  generation_type: '1',
  affinities: ['normal'],
  ...overrides,
});

describe('mod-tag-catalog pure helpers', () => {
  it('hides catalyst-only sub-tags and orders specific tags ahead of generic ones', () => {
    expect(
      orderDisplayModTags([
        'damage',
        'elemental',
        'elemental_damage',
        'fire',
        'caster',
        'physical_damage',
        'chaos_damage',
        'fire',
      ]),
    ).toEqual(['fire', 'caster', 'elemental', 'damage']);
  });

  it('collects available tag groups with per-tag counts and omits empty tags', () => {
    const mods = [
      makeMod({ id: 'm1', key: 'spell', tags: ['caster', 'damage'] }),
      makeMod({ id: 'm2', key: 'fire', tags: ['fire', 'elemental', 'damage'] }),
      makeMod({ id: 'm3', key: 'life', tags: ['life'] }),
    ];
    const groups = collectAvailableModTagGroups(mods);
    expect(groups).toEqual([
      {
        id: 'element',
        options: [
          { tag: 'fire', count: 1 },
          { tag: 'elemental', count: 1 },
          { tag: 'damage', count: 2 },
        ],
      },
      {
        id: 'combat',
        options: [{ tag: 'caster', count: 1 }],
      },
      {
        id: 'defence',
        options: [{ tag: 'life', count: 1 }],
      },
    ]);
  });

  it('matches selected tags in both all (AND) and any (OR) modes, and respects excludedTags', () => {
    const mod = makeMod({ id: 'm1', key: 'fire spell', tags: ['fire', 'caster', 'damage'] });
    expect(modMatchesSelectedTags(mod, ['fire', 'caster'], 'all')).toBe(true);
    expect(modMatchesSelectedTags(mod, ['fire', 'cold'], 'all')).toBe(false);
    expect(modMatchesSelectedTags(mod, ['fire', 'cold'], 'any')).toBe(true);
    expect(modMatchesSelectedTags(mod, ['life', 'cold'], 'any')).toBe(false);
    expect(modMatchesSelectedTags(mod, [], 'all')).toBe(true);
    // 反向排除：只要命中任一排除標籤即不通過
    expect(modMatchesSelectedTags(mod, [], 'all', ['caster'])).toBe(false);
    expect(modMatchesSelectedTags(mod, ['fire'], 'all', ['caster'])).toBe(false);
    expect(modMatchesSelectedTags(mod, ['fire'], 'all', ['cold'])).toBe(true);
    expect(modMatchesSelectedTags(mod, [], 'all', ['cold'])).toBe(true);
  });

  it('recomputes dynamic tag counts based on filteredMods, match mode, and excludedTags while keeping tag universe stable', () => {
    const mods = [
      makeMod({ id: 'm1', key: 'fire res', tags: ['fire', 'elemental', 'resistance'] }),
      makeMod({ id: 'm2', key: 'fire dmg', tags: ['fire', 'elemental', 'damage'] }),
      makeMod({ id: 'm3', key: 'cold res', tags: ['cold', 'elemental', 'resistance'] }),
      makeMod({ id: 'm4', key: 'life', tags: ['life'] }),
    ];
    const countsOf = (groups: ReturnType<typeof collectAvailableModTagGroups>) =>
      Object.fromEntries(groups.flatMap((g) => g.options.map((o) => [o.tag, o.count])));

    // AND 模式選 fire：fire=2、elemental=2、resistance=1、damage=1，其餘標籤仍在清單內但為 0
    expect(
      countsOf(
        collectAvailableModTagGroups(mods, {
          filteredMods: mods,
          selectedTags: ['fire'],
          tagMatchMode: 'all',
        }),
      ),
    ).toEqual({
      fire: 2,
      cold: 0,
      elemental: 2,
      damage: 1,
      life: 0,
      resistance: 1,
    });

    // OR 模式選 fire 並排除 resistance：resistance=0、cold=0（因 cold 僅在 cold res）、fire=1
    expect(
      countsOf(
        collectAvailableModTagGroups(mods, {
          filteredMods: mods,
          selectedTags: ['fire'],
          excludedTags: ['resistance'],
          tagMatchMode: 'any',
        }),
      ),
    ).toEqual({
      fire: 1,
      cold: 0,
      elemental: 1,
      damage: 1,
      life: 1,
      resistance: 0,
    });
  });

  it('clusters >=2 same-family affixes contiguously at the first member position and skips implicits', () => {
    const spell = makeMod({
      id: 'spell',
      key: '#% increased spell damage',
      families: ['WeaponCasterDamagePrefix'],
    });
    const mana = makeMod({
      id: 'mana',
      key: '# to maximum mana',
      families: ['IncreasedMana'],
    });
    const fire = makeMod({
      id: 'fire',
      key: '#% increased fire damage',
      families: ['WeaponCasterDamagePrefix'],
    });
    const cold = makeMod({
      id: 'cold',
      key: '#% increased cold damage',
      families: ['WeaponCasterDamagePrefix'],
    });
    const ordered = orderModsByMutexCluster([spell, mana, fire, cold]);
    expect(ordered.map((m) => m.id)).toEqual(['spell', 'fire', 'cold', 'mana']);

    const segments = partitionModsByMutexCluster(ordered);
    expect(
      segments.map((s) => (s.kind === 'cluster' ? `${s.family}:${s.mods.length}` : s.key)),
    ).toEqual(['WeaponCasterDamagePrefix:3', 'mana']);

    // 固定詞（generation_type === '0'）不參與前後綴互斥分群
    const imp1 = makeMod({
      id: 'imp1',
      key: 'imp spell 1',
      generation_type: '0',
      families: ['WeaponCasterDamagePrefix'],
    });
    const imp2 = makeMod({
      id: 'imp2',
      key: 'imp spell 2',
      generation_type: '0',
      families: ['WeaponCasterDamagePrefix'],
    });
    expect(partitionModsByMutexCluster([imp1, imp2]).every((s) => s.kind === 'single')).toBe(true);
  });

  it('computes cross-category and same-category affix mutex conflicts without flagging implicits', () => {
    const spellNormal = makeMod({
      id: 'spell_1_normal',
      key: '#% increased spell damage',
      displayTemplate: '增加 #% 法術傷害',
      families: ['WeaponCasterDamagePrefix'],
      affinities: ['normal'],
    });
    const fireNormal = makeMod({
      id: 'fire_1_normal',
      key: '#% increased fire damage',
      displayTemplate: '增加 #% 火焰傷害',
      families: ['WeaponCasterDamagePrefix'],
      affinities: ['normal'],
    });
    const spellMaster = makeMod({
      id: 'spell_1_master',
      key: '#% increased spell damage',
      displayTemplate: '工藝增加 #% 法術傷害',
      families: ['WeaponCasterDamagePrefix'],
      affinities: ['master'],
    });
    const spellImplicit = makeMod({
      id: 'spell_0_normal',
      key: '#% increased spell damage',
      generation_type: '0',
      families: ['WeaponCasterDamagePrefix'],
    });

    const summary = computeSelectedMutexConflicts(
      [
        {
          selectionKey: 'spell_1_normal_normal',
          modId: spellNormal.id,
          label: '增加 #% 法術傷害',
          generationType: '1',
          families: spellNormal.families,
        },
        {
          selectionKey: 'spell_1_master_master',
          modId: spellMaster.id,
          label: '工藝增加 #% 法術傷害',
          generationType: '1',
          families: spellMaster.families,
        },
      ],
      [spellNormal, fireNormal, spellMaster, spellImplicit],
    );

    expect(summary.conflictGroupCount).toBe(1);
    expect(summary.selectedConflictsByKey.get('spell_1_normal_normal')).toEqual([
      '工藝增加 #% 法術傷害',
    ]);
    expect(summary.selectedConflictsByKey.get('spell_1_master_master')).toEqual([
      '增加 #% 法術傷害',
    ]);
    expect(summary.conflictsByModId.get('fire_1_normal')).toEqual([
      '增加 #% 法術傷害',
      '工藝增加 #% 法術傷害',
    ]);
    expect(summary.conflictsByModId.has('spell_0_normal')).toBe(false);
  });

  it('maps mod tags to semantic theme tones and returns undefined for unstyled tags', () => {
    expect(getModTagTone('fire')).toBe('fire');
    expect(getModTagTone('cold')).toBe('cold');
    expect(getModTagTone('caster')).toBe('caster');
    expect(getModTagTone('energy_shield')).toBe('defences');
    expect(getModTagTone('unknown_future_tag')).toBeUndefined();
  });

  it('formats hybrid mod labels cleanly for mutex tooltips without leaking ||||| or newlines', () => {
    expect(formatMutexModLabel('增加 #% 護甲|||||+# 最大生命')).toBe('增加 #% 護甲 / +# 最大生命');
    expect(formatMutexModLabel('+# 護甲值\n+# 閃避值')).toBe('+# 護甲值 / +# 閃避值');
  });

  it('snaps progressive render slices to mutex cluster boundaries so clusters never split mid-frame', () => {
    const m1 = makeMod({ id: 'c1', key: 'mod1', families: ['SharedFam'] });
    const m2 = makeMod({ id: 'c2', key: 'mod2', families: ['SharedFam'] });
    const m3 = makeMod({ id: 'c3', key: 'mod3', families: ['SharedFam'] });
    const solo = makeMod({ id: 'solo', key: 'solo', families: ['SoloFam'] });
    const cat: CategoryGroup = {
      affinity: 'normal',
      label: '一般',
      prefixes: [m1, m2, m3, solo],
      suffixes: [],
      all: [],
      hasSplit: true,
      hasOnlyPrefix: true,
      priority: 0,
    };
    // 預算 1 落在 SharedFam 群組內，應延展納入整組 3 條（不含後面的 solo）
    const sliced = sliceCategoryGroup(cat, 1);
    expect(sliced.prefixes.map((m) => m.id)).toEqual(['c1', 'c2', 'c3']);
    expect(partitionModsByMutexCluster(sliced.prefixes)).toHaveLength(1);
    expect(partitionModsByMutexCluster(sliced.prefixes)[0].kind).toBe('cluster');
  });
});

describe('useAffixFilter tag filtering and same-category mutex ordering', () => {
  it('filters by selectedTags / excludedTags, updates dynamic tag counts, and orders mutex clusters', () => {
    const rawModsData = ref<Record<string, unknown>>({ loaded: true });
    const currentTypeGroups = ref<ModGroup[]>([
      makeMod({
        id: 'spell_1_normal',
        key: '#% increased spell damage',
        families: ['WeaponCasterDamagePrefix'],
        tags: ['caster', 'damage'],
      }),
      makeMod({
        id: 'mana_1_normal',
        key: '# to maximum mana',
        families: ['IncreasedMana'],
        tags: ['mana'],
      }),
      makeMod({
        id: 'fire_1_normal',
        key: '#% increased fire damage',
        families: ['WeaponCasterDamagePrefix'],
        tags: ['fire', 'elemental', 'damage'],
      }),
      makeMod({
        id: 'fire_res_2_normal',
        key: '+#% to fire resistance',
        generation_type: '2',
        tags: ['fire', 'elemental', 'resistance'],
      }),
    ]);

    const filter = useAffixFilter({
      rawModsData,
      currentTypeGroups,
      getCategoryLabel: (aff) => aff,
      getCategoryPriority: () => 0,
    });
    const getTagCount = (tag: string) =>
      filter.availableTagGroups.value.flatMap((g) => g.options).find((o) => o.tag === tag)?.count;

    // 初始計數：fire=2（1 前綴 + 1 後綴）、resistance=1
    expect(getTagCount('fire')).toBe(2);
    expect(getTagCount('resistance')).toBe(1);

    // 切為僅前綴：fire 動態降為 1、resistance 降為 0
    filter.generationFilter.value = 'prefix';
    expect(getTagCount('fire')).toBe(1);
    expect(getTagCount('resistance')).toBe(0);
    filter.generationFilter.value = 'all';

    // 同類別前綴：spell 與 fire 共用 WeaponCasterDamagePrefix，排在一起在 mana 之前
    expect(filter.groupedAffixes.value[0].prefixes.map((m) => m.id)).toEqual([
      'spell_1_normal',
      'fire_1_normal',
      'mana_1_normal',
    ]);

    // 單選 fire 標籤：命中 fire 前綴與 fire_res 後綴，resistance 計數維持 1、mana 變 0
    filter.toggleTagFilter('fire');
    expect(filter.groupedAffixes.value[0].prefixes.map((m) => m.id)).toEqual(['fire_1_normal']);
    expect(filter.groupedAffixes.value[0].suffixes.map((m) => m.id)).toEqual(['fire_res_2_normal']);
    expect(getTagCount('resistance')).toBe(1);
    expect(getTagCount('mana')).toBe(0);
    expect(filter.canSelectAllFiltered.value).toBe(true);

    // 反向排除 resistance：只剩 fire 前綴，fire 計數從 2 變 1、resistance 變 0
    filter.toggleExcludeTagFilter('resistance');
    expect(filter.groupedAffixes.value[0].prefixes.map((m) => m.id)).toEqual(['fire_1_normal']);
    expect(filter.groupedAffixes.value[0].suffixes).toHaveLength(0);
    expect(getTagCount('fire')).toBe(1);
    expect(getTagCount('resistance')).toBe(0);

    // 左鍵點已排除的標籤會取消排除
    filter.toggleTagFilter('resistance');
    expect(filter.excludedTags.value).toEqual([]);
    expect(filter.groupedAffixes.value[0].suffixes.map((m) => m.id)).toEqual(['fire_res_2_normal']);

    // 再選 caster：預設 all（交集）無結果，切換 any（聯集）則命中 spell + fire + fire_res
    filter.toggleTagFilter('caster');
    expect(filter.groupedAffixes.value).toHaveLength(0);
    filter.tagMatchMode.value = 'any';
    expect(filter.groupedAffixes.value[0].prefixes.map((m) => m.id)).toEqual([
      'spell_1_normal',
      'fire_1_normal',
    ]);

    filter.clearTagFilter();
    expect(filter.hasTagFilter.value).toBe(false);
    expect(filter.groupedAffixes.value[0].prefixes).toHaveLength(3);
  });
});

describe('FilterAffixSection & FilterSelectedPanel UI rendering', () => {
  it('renders mutex cluster wrapper, single-line inline tags, right-click exclude, and non-blocking mutex hints', async () => {
    const spell = makeMod({
      id: 'spell_1_normal',
      key: '#% increased spell damage',
      displayTemplate: '增加 #% 法術傷害',
      families: ['WeaponCasterDamagePrefix'],
      tags: ['fire', 'caster', 'gem', 'elemental', 'damage'],
    });
    const fire = makeMod({
      id: 'fire_1_normal',
      key: '#% increased fire damage',
      displayTemplate: '增加 #% 火焰傷害',
      families: ['WeaponCasterDamagePrefix'],
      tags: ['fire', 'damage'],
    });
    const mana = makeMod({
      id: 'mana_1_normal',
      key: '# to maximum mana',
      displayTemplate: '+# 最大魔力',
      families: ['IncreasedMana'],
      tags: ['mana'],
    });

    const category: RenderedCategoryGroup = {
      affinity: 'normal',
      label: '一般',
      prefixes: [spell, fire, mana],
      suffixes: [],
      all: [],
      hasSplit: true,
      hasOnlyPrefix: true,
      priority: 0,
      totals: { prefixes: 3, suffixes: 0, all: 0 },
    };

    const onToggleTag = vi.fn();
    const onToggleExcludeTag = vi.fn();
    const onToggleSelect = vi.fn();
    const expandedKeys = ref(new Set<string>());
    const showModTags = ref(true);
    const conflictsByModId = new Map<string, readonly string[]>([
      ['fire_1_normal', ['增加 #% 法術傷害']],
    ]);

    const mountHost = document.createElement('div');
    document.body.appendChild(mountHost);
    const app = createApp({
      setup() {
        provideStubFilterAffixListContext({
          expandedKeys,
          conflictsByModId: shallowRef(conflictsByModId),
          selectedTagSet: shallowRef<ReadonlySet<string>>(new Set(['fire'])),
          excludedTagSet: shallowRef<ReadonlySet<string>>(new Set(['gem'])),
          showModTags,
          isModSelected: (id: string) => id === 'spell_1_normal',
          getTierNumber: () => 1,
          toggleSelect: onToggleSelect,
          toggleTag: onToggleTag,
          toggleExcludeTag: onToggleExcludeTag,
        });
        return () =>
          h(FilterAffixSection, {
            category,
            expanded: true,
          });
      },
    });
    app.mount(mountHost);
    trackMountedApp(app, mountHost);
    await nextTick();

    // 1. 同群組 2 條詞綴包在 [data-mutex-cluster] 內；mana 不在框內
    const clusters = mountHost.querySelectorAll('[data-mutex-cluster]');
    expect(clusters).toHaveLength(1);
    expect(clusters[0].getAttribute('data-mutex-family')).toBe('WeaponCasterDamagePrefix');
    expect(clusters[0].querySelectorAll('[data-mod-id]')).toHaveLength(2);

    // 2. 未展開時標籤採同行單列自適應區 [data-mod-tags-inline]，設 tabindex=-1 避免聚焦隱藏按鈕，並支援左鍵包含與右鍵排除
    const spellEl = mountHost.querySelector('[data-mod-id="spell_1_normal"]')!;
    expect(spellEl.querySelector('[data-mod-tags-inline]')).not.toBeNull();
    expect(spellEl.querySelector('[data-mod-tags-expanded]')).toBeNull();
    const fireTagBtn = spellEl.querySelector('[data-mod-tag="fire"]') as HTMLButtonElement;
    expect(fireTagBtn.getAttribute('tabindex')).toBe('-1');
    expect(fireTagBtn.getAttribute('data-mod-tag-tone')).toBe('fire');
    expect(fireTagBtn.getAttribute('data-active')).toBe('true');
    const gemTagBtn = spellEl.querySelector('[data-mod-tag="gem"]') as HTMLButtonElement;
    expect(gemTagBtn.getAttribute('data-excluded')).toBe('true');
    fireTagBtn.click();
    expect(onToggleTag).toHaveBeenCalledWith('fire');
    gemTagBtn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(onToggleExcludeTag).toHaveBeenCalledWith('gem');

    // 展開 spell 後改於階級清單頂端完整顯示 [data-mod-tags-expanded]（可鍵盤聚焦），同行區不重複顯示
    expandedKeys.value = new Set(['spell_1_normal']);
    await nextTick();
    expect(spellEl.querySelector('[data-mod-tags-inline]')).toBeNull();
    expect(spellEl.querySelector('[data-mod-tags-expanded]')).not.toBeNull();
    expect(spellEl.querySelectorAll('[data-mod-tag]')).toHaveLength(5);
    expect(spellEl.querySelector('[data-mod-tag="fire"]')?.getAttribute('tabindex')).toBeNull();

    // 關閉 showModTags 後隱藏詞綴列上的標籤
    showModTags.value = false;
    await nextTick();
    expect(spellEl.querySelector('[data-mod-tags]')).toBeNull();
    showModTags.value = true;
    await nextTick();
    expect(spellEl.querySelector('[data-mod-tags]')).not.toBeNull();

    // 3. fire 顯示互斥徽章，但仍可自由勾選（不鎖死）
    const fireEl = mountHost.querySelector('[data-mod-id="fire_1_normal"]')!;
    expect(fireEl.querySelector('[data-badge="mutex-conflict"]')).not.toBeNull();
    (fireEl.querySelector('.mod-select-zone') as HTMLElement).click();
    expect(onToggleSelect).toHaveBeenCalledTimes(1);

    app.unmount();
    mountHost.remove();
  });

  it('AffixTagFilterControl supports exclude-tag right-click, dimmed zero counts, and showModTags preference', async () => {
    const onToggleTag = vi.fn();
    const onToggleExcludeTag = vi.fn();
    const onClearTags = vi.fn();
    const onUpdateShowModTags = vi.fn();
    const showModTags = ref(true);

    const mountHost = document.createElement('div');
    document.body.appendChild(mountHost);
    const app = createApp({
      render: () =>
        h(AffixTagFilterControl, {
          availableTagGroups: [
            {
              id: 'element',
              options: [
                { tag: 'fire', count: 4 },
                { tag: 'cold', count: 0 },
                { tag: 'lightning', count: 0 },
              ],
            },
          ],
          selectedTags: ['fire'],
          excludedTags: ['lightning'],
          tagMatchMode: 'all',
          showModTags: showModTags.value,
          'onToggle-tag': onToggleTag,
          'onToggle-exclude-tag': onToggleExcludeTag,
          'onClear-tags': onClearTags,
          'onUpdate:showModTags': onUpdateShowModTags,
        }),
    });
    app.mount(mountHost);
    trackMountedApp(app, mountHost);
    await nextTick();

    const trigger = mountHost.querySelector(
      '[data-filter-action="open-tag-filter"]',
    ) as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    // 1 包含 + 1 排除 = 2
    expect(trigger.querySelector('[data-tag-filter-count]')?.textContent?.trim()).toBe('2');
    trigger.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await nextTick();

    const popover = document.body.querySelector('[data-sidebar-dialog="affix-tag-filter"]');
    expect(popover).not.toBeNull();
    const coldBtn = popover?.querySelector('[data-tag-option="cold"]') as HTMLButtonElement;
    expect(coldBtn.getAttribute('data-mod-tag-tone')).toBe('cold');
    expect(coldBtn.getAttribute('data-empty')).toBe('true');
    coldBtn.click();
    expect(onToggleTag).toHaveBeenCalledWith('cold');

    const lightningBtn = popover?.querySelector(
      '[data-tag-option="lightning"]',
    ) as HTMLButtonElement;
    expect(lightningBtn.getAttribute('data-excluded')).toBe('true');
    expect(lightningBtn.getAttribute('data-empty')).toBeNull();
    lightningBtn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(onToggleExcludeTag).toHaveBeenCalledWith('lightning');

    const toggleCheckbox = popover?.querySelector(
      '[data-filter-action="toggle-show-mod-tags"]',
    ) as HTMLButtonElement;
    expect(toggleCheckbox).not.toBeNull();
    toggleCheckbox.click();
    await nextTick();
    expect(onUpdateShowModTags).toHaveBeenCalledWith(false);

    app.unmount();
    mountHost.remove();
  });

  it('AffixActiveTagChips renders included and excluded chips and forwards remove/clear events', async () => {
    const onToggleTag = vi.fn();
    const onToggleExcludeTag = vi.fn();
    const onClearTags = vi.fn();

    const mountHost = document.createElement('div');
    document.body.appendChild(mountHost);
    const app = createApp({
      render: () =>
        h(AffixActiveTagChips, {
          selectedTags: ['fire'],
          excludedTags: ['resistance'],
          tagMatchMode: 'all',
          'onToggle-tag': onToggleTag,
          'onToggle-exclude-tag': onToggleExcludeTag,
          'onClear-tags': onClearTags,
        }),
    });
    app.mount(mountHost);
    trackMountedApp(app, mountHost);
    await nextTick();

    (mountHost.querySelector('[data-active-tag-chip="fire"]') as HTMLButtonElement).click();
    expect(onToggleTag).toHaveBeenCalledWith('fire');
    (mountHost.querySelector('[data-excluded-tag-chip="resistance"]') as HTMLButtonElement).click();
    expect(onToggleExcludeTag).toHaveBeenCalledWith('resistance');

    app.unmount();
    mountHost.remove();
  });

  it('shows non-blocking mutex warning banner in FilterSelectedPanel while keeping confirm enabled', async () => {
    const spell = makeMod({
      id: 'spell_1_normal',
      key: '#% increased spell damage',
      displayTemplate: '增加 #% 法術傷害',
    });
    const fire = makeMod({
      id: 'fire_1_normal',
      key: '#% increased fire damage',
      displayTemplate: '增加 #% 火焰傷害',
    });
    const onConfirm = vi.fn();
    const info1: SelectedModInfo = {
      id: spell.id,
      officialId: spell.officialId,
      key: spell.key,
      displayTemplate: spell.displayTemplate,
      affinities: ['normal'],
    };
    const info2: SelectedModInfo = {
      id: fire.id,
      officialId: fire.officialId,
      key: fire.key,
      displayTemplate: fire.displayTemplate,
      affinities: ['normal'],
    };

    const mountHost = document.createElement('div');
    document.body.appendChild(mountHost);
    const app = createApp({
      render: () =>
        h(FilterSelectedPanel, {
          selectedCount: 2,
          groupedSelectedMods: [
            {
              label: '一般',
              items: [
                ['spell_1_normal_normal', info1],
                ['fire_1_normal_normal', info2],
              ],
            },
          ],
          currentTypeGroups: [spell, fire],
          selectedConflictsByKey: new Map([
            ['spell_1_normal_normal', ['增加 #% 火焰傷害']],
            ['fire_1_normal_normal', ['增加 #% 法術傷害']],
          ]),
          conflictGroupCount: 1,
          onConfirm,
        }),
    });
    app.mount(mountHost);
    trackMountedApp(app, mountHost);
    await nextTick();

    expect(mountHost.querySelector('[data-selected-mutex-warning]')).not.toBeNull();
    expect(mountHost.querySelectorAll('[data-badge="selected-mutex-conflict"]')).toHaveLength(2);
    const confirmBtn = mountHost.querySelector(
      '[data-filter-action="confirm-selected"]',
    ) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
    confirmBtn.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);

    app.unmount();
    mountHost.remove();
  });
});
