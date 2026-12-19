import { describe, expect, it } from 'vitest';
import {
  createFilterShortcutController,
  type FilterShortcutControllerDeps,
} from '@/entrypoints/content/logic/filter-shortcut-controller';
import type { CriteriaOverlayPageChannel } from '@/entrypoints/content/logic/criteria-overlay-manager';
import type { CriteriaOverlayOp } from '@/utils/criteria-overlay';
import type { FilterShortcutCatalog } from '@/utils/filter-shortcut-catalog';
import {
  filterShortcutKey,
  getDefaultFilterShortcuts,
  type FilterShortcutDefinition,
} from '@/utils/filter-shortcuts';
import type { Preferences, PreferencesModule } from '@/utils/preferences';

function createFakeChannel(initial: Record<string, unknown> = { filters: {} }) {
  let state: Record<string, unknown> = structuredClone(initial);
  const commits: CriteriaOverlayOp[][] = [];

  const channel: CriteriaOverlayPageChannel = {
    async read() {
      return { snapshot: structuredClone(state), knownStatIds: new Set<string>() };
    },
    async commit(ops) {
      commits.push(structuredClone([...ops]));
      const filters = (state.filters ??= {}) as Record<
        string,
        { disabled?: boolean; filters?: Record<string, Record<string, unknown>> }
      >;
      for (const op of ops) {
        if (op.kind === 'setPropertyFilterGroupDisabled') {
          filters[op.group] ??= { disabled: false, filters: {} };
          filters[op.group].disabled = op.disable;
        } else if (op.kind === 'setPropertyFilter') {
          filters[op.group] ??= { disabled: false, filters: {} };
          filters[op.group].filters ??= {};
          if (op.value === null) {
            delete filters[op.group].filters![op.index];
          } else {
            filters[op.group].filters![op.index] = structuredClone(op.value);
          }
        }
      }
    },
  };

  return {
    channel,
    commits,
    setSnapshot(next: Record<string, unknown>) {
      state = structuredClone(next);
    },
    getSnapshot() {
      return structuredClone(state);
    },
  };
}

function createFakePreferences(initial: FilterShortcutDefinition[]): {
  module: PreferencesModule;
  setShortcuts(next: FilterShortcutDefinition[]): void;
} {
  let shortcuts = structuredClone(initial);
  const listeners = new Set<() => void>();
  const module = {
    read: () => ({ filterShortcuts: shortcuts }) as unknown as Readonly<Preferences>,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as PreferencesModule;

  return {
    module,
    setShortcuts(next: FilterShortcutDefinition[]) {
      shortcuts = structuredClone(next);
      for (const l of listeners) l();
    },
  };
}

const TEST_CATALOG: FilterShortcutCatalog = {
  source: 'live',
  groups: [
    {
      id: 'type_filters',
      fields: [
        {
          group: 'type_filters',
          field: 'rarity',
          kind: 'option',
          options: ['normal', 'rare', 'unique'],
        },
        { group: 'type_filters', field: 'ilvl', kind: 'numeric' },
        { group: 'type_filters', field: 'quality', kind: 'numeric' },
      ],
    },
    {
      id: 'misc_filters',
      fields: [
        { group: 'misc_filters', field: 'corrupted', kind: 'boolean', options: ['true', 'false'] },
        { group: 'misc_filters', field: 'gem_level', kind: 'numeric' },
        { group: 'misc_filters', field: 'mirrored', kind: 'boolean', options: ['true', 'false'] },
      ],
    },
    {
      id: 'req_filters',
      fields: [{ group: 'req_filters', field: 'lvl', kind: 'numeric' }],
    },
  ],
  byKey: new Map([
    [
      'type_filters.rarity',
      {
        group: 'type_filters',
        field: 'rarity',
        kind: 'option',
        options: ['normal', 'rare', 'unique'],
      },
    ],
    ['type_filters.ilvl', { group: 'type_filters', field: 'ilvl', kind: 'numeric' }],
    ['type_filters.quality', { group: 'type_filters', field: 'quality', kind: 'numeric' }],
    [
      'misc_filters.corrupted',
      { group: 'misc_filters', field: 'corrupted', kind: 'boolean', options: ['true', 'false'] },
    ],
    ['misc_filters.gem_level', { group: 'misc_filters', field: 'gem_level', kind: 'numeric' }],
    [
      'misc_filters.mirrored',
      { group: 'misc_filters', field: 'mirrored', kind: 'boolean', options: ['true', 'false'] },
    ],
    ['req_filters.lvl', { group: 'req_filters', field: 'lvl', kind: 'numeric' }],
  ]),
};

async function setup(options?: {
  shortcuts?: FilterShortcutDefinition[];
  snapshot?: Record<string, unknown>;
  catalog?: FilterShortcutCatalog;
}) {
  const channel = createFakeChannel(options?.snapshot);
  const prefs = createFakePreferences(options?.shortcuts ?? getDefaultFilterShortcuts('poe2'));
  const deps: FilterShortcutControllerDeps = {
    version: 'poe2',
    channel: channel.channel,
    preferences: prefs.module,
    getCatalog: () => options?.catalog ?? TEST_CATALOG,
  };
  const controller = createFilterShortcutController(deps);
  await controller.start();
  return { controller, channel, prefs };
}

describe('Filter Shortcut Controller (unified min/max + presets)', () => {
  it('applies configured one-click numeric preset immediately, and opens popover when no preset or remembered value exists', async () => {
    const shortcuts: FilterShortcutDefinition[] = [
      {
        group: 'type_filters',
        field: 'ilvl',
        defaultMin: 80,
        values: { from: 75, to: 82, step: 1 },
      },
      { group: 'type_filters', field: 'quality', values: { from: 1, to: 20, step: 1 } },
      { group: 'type_filters', field: 'rarity' },
    ];
    const { controller, channel } = await setup({ shortcuts });
    const ilvlKey = filterShortcutKey(shortcuts[0]);
    const qualityKey = filterShortcutKey(shortcuts[1]);
    const rarityKey = filterShortcutKey(shortcuts[2]);

    // ilvl has defaultMin=80 -> 1-click applies immediately
    expect(await controller.toggle(ilvlKey)).toEqual({ openPopover: false });
    expect(channel.commits[0]).toEqual([
      { kind: 'setPropertyFilterGroupDisabled', group: 'type_filters', disable: false },
      { kind: 'setPropertyFilter', group: 'type_filters', index: 'ilvl', value: { min: 80 } },
    ]);
    expect(controller.entries.value.find((e) => e.key === ilvlKey)).toMatchObject({
      status: 'on',
      badge: '80+',
      activeNumeric: { min: 80 },
    });

    // quality has no preset -> opens popover
    expect(await controller.toggle(qualityKey)).toEqual({ openPopover: true });

    // rarity (option) has no remembered value -> opens popover
    expect(await controller.toggle(rarityKey)).toEqual({ openPopover: true });
  });

  it('toggles boolean shortcuts directly to their default without opening popover, then off/on via Remembered Value', async () => {
    const { controller, channel } = await setup();
    const corruptedKey = filterShortcutKey({ group: 'misc_filters', field: 'corrupted' });

    expect(await controller.toggle(corruptedKey)).toEqual({ openPopover: false });
    expect(channel.commits[0]).toEqual([
      { kind: 'setPropertyFilterGroupDisabled', group: 'misc_filters', disable: false },
      {
        kind: 'setPropertyFilter',
        group: 'misc_filters',
        index: 'corrupted',
        value: { option: 'false' },
      },
    ]);

    // Toggle off preserves Remembered Value
    await controller.toggle(corruptedKey);
    expect(controller.entries.value.find((e) => e.key === corruptedKey)).toMatchObject({
      status: 'off',
      hasRememberedValue: true,
    });

    // Toggle back on restores Remembered Value
    await controller.toggle(corruptedKey);
    expect(controller.entries.value.find((e) => e.key === corruptedKey)?.status).toBe('on');
  });

  it('writes unified { min, max } range pairs and follows manual official form edits', async () => {
    const { controller, channel } = await setup();
    const ilvlKey = filterShortcutKey({ group: 'type_filters', field: 'ilvl' });

    await controller.setNumericValue(ilvlKey, { min: 75, max: 82 });
    expect(controller.entries.value.find((e) => e.key === ilvlKey)).toMatchObject({
      status: 'on',
      badge: '75–82',
      activeNumeric: { min: 75, max: 82 },
    });

    // User manually updates official form to exact 84/84
    channel.setSnapshot({
      filters: { type_filters: { disabled: false, filters: { ilvl: { min: 84, max: 84 } } } },
    });
    await controller.syncFromForm();
    expect(controller.entries.value.find((e) => e.key === ilvlKey)).toMatchObject({
      status: 'on',
      badge: '84',
      activeNumeric: { min: 84, max: 84 },
    });

    // Toggle off and back on restores { min: 84, max: 84 }
    await controller.toggle(ilvlKey);
    await controller.toggle(ilvlKey);
    expect(channel.commits.at(-1)).toEqual([
      {
        kind: 'setPropertyFilter',
        group: 'type_filters',
        index: 'ilvl',
        value: { min: 84, max: 84 },
      },
    ]);
  });

  it('treats an unticked group as off with Remembered Value and switching on only re-ticks the group', async () => {
    const { controller, channel } = await setup({
      snapshot: {
        filters: {
          type_filters: { disabled: true, filters: { ilvl: { min: 78 } } },
        },
      },
    });
    const ilvlKey = filterShortcutKey({ group: 'type_filters', field: 'ilvl' });

    expect(controller.entries.value.find((e) => e.key === ilvlKey)).toMatchObject({
      status: 'off',
      hasRememberedValue: true,
      badge: '78+',
    });

    await controller.toggle(ilvlKey);
    expect(channel.commits).toEqual([
      [{ kind: 'setPropertyFilterGroupDisabled', group: 'type_filters', disable: false }],
    ]);
    expect(controller.entries.value.find((e) => e.key === ilvlKey)?.status).toBe('on');
  });

  it('clearOne clears only the targeted field and resets its remembered value', async () => {
    const { controller, channel } = await setup({
      snapshot: {
        filters: {
          type_filters: { disabled: false, filters: { ilvl: { min: 75, max: 84 } } },
          misc_filters: { disabled: false, filters: { corrupted: { option: 'true' } } },
        },
      },
    });
    const ilvlKey = filterShortcutKey({ group: 'type_filters', field: 'ilvl' });
    const corruptedKey = filterShortcutKey({ group: 'misc_filters', field: 'corrupted' });

    await controller.clearOne(ilvlKey);

    expect(channel.commits).toEqual([
      [{ kind: 'setPropertyFilter', group: 'type_filters', index: 'ilvl', value: null }],
    ]);
    expect(controller.entries.value.find((e) => e.key === ilvlKey)).toMatchObject({
      status: 'off',
      hasRememberedValue: false,
      badge: null,
      activeNumeric: null,
    });
    expect(controller.entries.value.find((e) => e.key === corruptedKey)?.status).toBe('on');
  });

  it('clearAll clears only active shortcut fields and leaves untargeted form fields untouched', async () => {
    const { controller, channel } = await setup({
      snapshot: {
        filters: {
          type_filters: { disabled: false, filters: { ilvl: { min: 80 } } },
          misc_filters: {
            disabled: false,
            filters: {
              corrupted: { option: 'true' },
              synthesised_item: { option: 'false' },
            },
          },
        },
      },
    });

    expect(controller.hasAnyOn.value).toBe(true);
    await controller.clearAll();

    expect(channel.commits).toHaveLength(1);
    expect(channel.commits[0]).toEqual([
      { kind: 'setPropertyFilter', group: 'type_filters', index: 'ilvl', value: null },
      { kind: 'setPropertyFilter', group: 'misc_filters', index: 'corrupted', value: null },
    ]);
    expect(controller.hasAnyOn.value).toBe(false);
    expect(channel.getSnapshot()).toEqual({
      filters: {
        type_filters: { disabled: false, filters: {} },
        misc_filters: { disabled: false, filters: { synthesised_item: { option: 'false' } } },
      },
    });
  });

  it('marks fields absent from the active catalog as disabled', async () => {
    const { controller } = await setup({
      shortcuts: [{ group: 'socket_filters', field: 'links', defaultMin: 6 }],
    });
    expect(controller.entries.value[0].status).toBe('disabled');
  });

  it('applies defaultOption for option and boolean shortcuts, and opens popover when boolean defaultOption is null', async () => {
    const { controller, channel } = await setup({
      shortcuts: [
        { group: 'type_filters', field: 'rarity', defaultOption: 'rare' },
        { group: 'misc_filters', field: 'corrupted', defaultOption: 'false' },
        { group: 'misc_filters', field: 'mirrored', defaultOption: null },
      ],
    });

    const rarityRes = await controller.toggle('type_filters.rarity');
    expect(rarityRes).toEqual({ openPopover: false });
    expect(channel.commits[0]).toContainEqual({
      kind: 'setPropertyFilter',
      group: 'type_filters',
      index: 'rarity',
      value: { option: 'rare' },
    });

    const corruptedRes = await controller.toggle('misc_filters.corrupted');
    expect(corruptedRes).toEqual({ openPopover: false });
    expect(channel.commits[1]).toContainEqual({
      kind: 'setPropertyFilter',
      group: 'misc_filters',
      index: 'corrupted',
      value: { option: 'false' },
    });

    const mirroredRes = await controller.toggle('misc_filters.mirrored');
    expect(mirroredRes).toEqual({ openPopover: true });
  });

  it('keeps Remembered Values across a new search in the same tab and forgets them with a new controller', async () => {
    const shortcuts: FilterShortcutDefinition[] = [
      { group: 'type_filters', field: 'ilvl', values: { from: 75, to: 82, step: 1 } },
    ];
    const { controller, channel, prefs } = await setup({ shortcuts });
    const ilvlKey = filterShortcutKey(shortcuts[0]);

    await controller.setNumericValue(ilvlKey, { min: 81 });
    await controller.toggle(ilvlKey);
    expect(controller.entries.value[0]).toMatchObject({ status: 'off', hasRememberedValue: true });

    // 同分頁開新搜尋：官方表單換成另一份查詢，Remembered Value 保留
    channel.setSnapshot({ filters: { misc_filters: { disabled: false, filters: {} } } });
    await controller.syncFromForm();
    expect(controller.entries.value[0]).toMatchObject({ status: 'off', hasRememberedValue: true });
    await controller.toggle(ilvlKey);
    expect(channel.getSnapshot()).toMatchObject({
      filters: { type_filters: { filters: { ilvl: { min: 81 } } } },
    });

    // 重新載入頁面＝重建控制器：Remembered Value 歸零
    await controller.toggle(ilvlKey);
    controller.dispose();
    const reloaded = createFilterShortcutController({
      version: 'poe2',
      channel: channel.channel,
      preferences: prefs.module,
      getCatalog: () => TEST_CATALOG,
    });
    await reloaded.start();
    expect(reloaded.entries.value[0]).toMatchObject({ status: 'off', hasRememberedValue: false });
    expect(await reloaded.toggle(ilvlKey)).toEqual({ openPopover: true });
  });

  it('never starts a search or touches the Criteria Overlay undo slot: it only reads and writes single fields', async () => {
    const fake = createFakeChannel();
    const accessed = new Set<string>();
    // 只允許 read / commit：任何其他成員（搜尋、網址同步、復原）被取用即失敗
    const strictChannel = new Proxy(fake.channel, {
      get(target, prop, receiver) {
        accessed.add(String(prop));
        if (prop !== 'read' && prop !== 'commit' && prop !== 'then') {
          throw new Error(`unexpected channel access: ${String(prop)}`);
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const prefs = createFakePreferences(getDefaultFilterShortcuts('poe2'));
    const controller = createFilterShortcutController({
      version: 'poe2',
      channel: strictChannel,
      preferences: prefs.module,
      getCatalog: () => TEST_CATALOG,
    });
    await controller.start();

    const corruptedKey = filterShortcutKey({ group: 'misc_filters', field: 'corrupted' });
    const ilvlKey = filterShortcutKey({ group: 'type_filters', field: 'ilvl' });
    await controller.toggle(corruptedKey);
    await controller.toggle(ilvlKey);
    await controller.pickOption(corruptedKey, 'true');
    await controller.setNumericValue(ilvlKey, { min: 70, max: 80 });
    await controller.clearOne(ilvlKey);
    await controller.clearAll();

    expect([...accessed].filter((prop) => prop !== 'then').sort()).toEqual(['commit', 'read']);
    const opKinds = new Set(fake.commits.flat().map((op) => op.kind));
    expect([...opKinds].sort()).toEqual(['setPropertyFilter', 'setPropertyFilterGroupDisabled']);
    for (const op of fake.commits.flat()) {
      if (op.kind === 'setPropertyFilter') expect(['corrupted', 'ilvl']).toContain(op.index);
    }
  });
});
