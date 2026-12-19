// @vitest-environment happy-dom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { provideStubFilterAffixListContext } from './helpers/context-stubs';
import ModItem from '@/components/sidebar/ModItem.vue';
import FilterSelectedPanel from '@/components/sidebar/FilterSelectedPanel.vue';
import { useModSelection } from '@/components/sidebar/composables/useModSelection';
import { useStatFilterDispatcher } from '@/components/sidebar/composables/useStatFilterDispatcher';
import { listenPoeEvent } from '@/utils/event-contracts';
import type { ModGroup } from '@/components/sidebar/types';

const partialBondedMod: ModGroup = {
  id: 'adds # to # physical damage to attacks|||||adds # to # lightning damage to attacks_0_bonded',
  officialId: undefined,
  ids: ['rune.stat_3738367433', ''],
  key: 'adds # to # physical damage to attacks|||||adds # to # lightning damage to attacks',
  displayKey: '攻擊附加6至10物理傷害|||||攻擊附加1至16閃電傷害',
  displayTemplate: '攻擊附加#至#物理傷害|||||攻擊附加#至#閃電傷害',
  details: 'Lv.1',
  generation_type: '0',
  affinities: ['bonded'],
  tiers: [
    {
      level: '1',
      id: undefined,
      ids: ['rune.stat_3738367433', ''],
      key: 'Adds 6 to 10 Physical Damage to Attacks|||||Adds 1 to 16 Lightning damage to Attacks',
      displayKey: '攻擊附加6至10物理傷害|||||攻擊附加1至16閃電傷害',
      displayTemplate: '攻擊附加#至#物理傷害|||||攻擊附加#至#閃電傷害',
      values: [['6'], ['10'], ['1'], ['16']],
      types: ['bow'],
      generation_type: '0',
      affinities: ['bonded'],
    },
  ],
};

describe('Partial compound mod official IDs', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('ModItem 只在複合詞無官方 ID 的子行顯示「無官方ID」標籤，且允許勾選', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup() {
          provideStubFilterAffixListContext();
          return () => h(ModItem, { mod: partialBondedMod, affinity: 'bonded' });
        },
      }),
    );
    app.mount(host);
    await nextTick();

    const container = host.querySelector('.mod-item-container') as HTMLElement;
    expect(container.dataset.modOfficialId).toBe('rune.stat_3738367433');

    const checkbox = host.querySelector('[role="checkbox"]') as HTMLButtonElement;
    expect(checkbox.disabled).toBe(false);

    const sub0 = host.querySelector('[data-subline-index="0"]') as HTMLElement;
    const sub1 = host.querySelector('[data-subline-index="1"]') as HTMLElement;
    expect(sub0.dataset.sublineHasId).toBe('true');
    expect(sub0.querySelector('[data-badge="no-official-id"]')).toBeNull();
    expect(sub1.dataset.sublineHasId).toBe('false');
    expect(sub1.querySelector('[data-badge="no-official-id"]')).not.toBeNull();

    // 不應額外顯示整行無 ID 標籤
    expect(host.querySelectorAll('[data-badge="no-official-id"]').length).toBe(1);

    app.unmount();
  });

  it('ModItem 在第 1 行無 ID、第 2 行有 ID 時仍正確取用有效 ID 並標示第 1 行', async () => {
    const reverseMod: ModGroup = {
      ...partialBondedMod,
      id: 'reverse_partial_bonded',
      ids: ['', 'rune.stat_3738367433'],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup() {
          provideStubFilterAffixListContext();
          return () => h(ModItem, { mod: reverseMod, affinity: 'bonded' });
        },
      }),
    );
    app.mount(host);
    await nextTick();

    const container = host.querySelector('.mod-item-container') as HTMLElement;
    expect(container.dataset.modOfficialId).toBe('rune.stat_3738367433');

    const sub0 = host.querySelector('[data-subline-index="0"]') as HTMLElement;
    const sub1 = host.querySelector('[data-subline-index="1"]') as HTMLElement;
    expect(sub0.querySelector('[data-badge="no-official-id"]')).not.toBeNull();
    expect(sub1.querySelector('[data-badge="no-official-id"]')).toBeNull();

    app.unmount();
  });

  it('FilterSelectedPanel 在待套用清單中只在無 ID 子行顯示標籤', async () => {
    const selection = useModSelection();
    selection.toggleModSelection(partialBondedMod, 'bonded');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(FilterSelectedPanel, {
              selectedCount: selection.selectedModsMap.value.size,
              groupedSelectedMods: selection.groupedSelectedMods.value,
              currentTypeGroups: [partialBondedMod],
            });
        },
      }),
    );
    app.mount(host);
    await nextTick();

    const sub0 = host.querySelector('[data-subline-index="0"]') as HTMLElement;
    const sub1 = host.querySelector('[data-subline-index="1"]') as HTMLElement;
    expect(sub0.dataset.sublineHasId).toBe('true');
    expect(sub0.querySelector('[data-badge="no-official-id"]')).toBeNull();
    expect(sub1.dataset.sublineHasId).toBe('false');
    expect(sub1.querySelector('[data-badge="no-official-id"]')).not.toBeNull();

    app.unmount();
  });

  it('單筆加入與點 Tier 時，有 ID 子行插入篩選器、無 ID 子行改填搜尋 input', () => {
    const events: Array<{ statId: string | null; fallbackQuery?: string; min?: string }> = [];
    const off = listenPoeEvent('poexd-add-stat-filter', (detail) => {
      events.push(detail);
    });

    const dispatcher = useStatFilterDispatcher({
      version: 'poe2',
      targetGroupIndex: () => 0,
      selectedType: () => 'bow',
      currentTypeGroups: () => [partialBondedMod],
      knownStats: () => ({
        'rune.stat_3738367433': { text: '命定: 攻擊附加#至#物理傷害' },
      }),
    });

    dispatcher.addStatFilter(partialBondedMod);
    expect(events).toHaveLength(2);
    expect(events[0].statId).toBe('rune.stat_3738367433');
    expect(events[1].statId).toBeNull();
    expect(events[1].fallbackQuery).toBeTruthy();

    events.length = 0;
    dispatcher.addTierFilter(partialBondedMod, partialBondedMod.tiers[0], 'bonded');
    expect(events).toHaveLength(2);
    expect(events[0].statId).toBe('rune.stat_3738367433');
    expect(events[0].min).toBe('8');
    expect(events[1].statId).toBeNull();
    expect(events[1].fallbackQuery).toBeTruthy();

    off();
  });

  it('批次套用時只插入有 ID 子行、略過無 ID 子行不寫入 input 並回報略過筆數', () => {
    const events: Array<{ statId: string | null; fallbackQuery?: string }> = [];
    const toasts: string[] = [];
    const offAdd = listenPoeEvent('poexd-add-stat-filter', (detail) => events.push(detail));
    const offToast = listenPoeEvent('poexd-toast', (detail) => toasts.push(detail.message));

    const selection = useModSelection();
    selection.toggleModSelection(partialBondedMod, 'bonded');
    const batch = selection.consumeBatchSelection();

    expect(batch.validItems).toHaveLength(1);
    expect(batch.skippedCount).toBe(1);

    const dispatcher = useStatFilterDispatcher({
      version: 'poe2',
      targetGroupIndex: () => 0,
      selectedType: () => 'bow',
      currentTypeGroups: () => [partialBondedMod],
      knownStats: () => ({
        'rune.stat_3738367433': { text: '命定: 攻擊附加#至#物理傷害' },
      }),
    });

    dispatcher.dispatchBatchSelection(batch);
    expect(events).toHaveLength(1);
    expect(events[0].statId).toBe('rune.stat_3738367433');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain('1');

    offAdd();
    offToast();
  });
});
