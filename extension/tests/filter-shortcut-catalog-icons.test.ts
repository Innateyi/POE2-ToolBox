import { afterEach, describe, expect, it } from 'vitest';
import {
  catalogFieldKey,
  getFilterShortcutCatalog,
  parsePropertyFilterCatalog,
  resetLivePropertyFilterCatalogForTests,
  setLivePropertyFilterCatalog,
} from '@/utils/filter-shortcut-catalog';
import { getShortcutIconCatalog, resolveShortcutIcon } from '@/utils/filter-shortcut-icons';

describe('filter-shortcut-catalog', () => {
  afterEach(() => {
    resetLivePropertyFilterCatalogForTests();
  });

  it('parses official propertyFilters into numeric, boolean, and option fields while excluding stats, price, and account', () => {
    const raw = [
      {
        id: 'type_filters',
        title: 'Type Filters',
        filters: [
          {
            id: 'rarity',
            text: 'Item Rarity',
            option: {
              options: [
                { id: null, text: 'Any' },
                { id: 'normal', text: 'Normal' },
                { id: 'rare', text: 'Rare' },
              ],
            },
          },
        ],
      },
      {
        id: 'misc_filters',
        title: 'Miscellaneous',
        filters: [
          { id: 'ilvl', text: 'Item Level', minMax: true },
          {
            id: 'corrupted',
            text: 'Corrupted',
            option: {
              options: [
                { id: null, text: 'Any' },
                { id: 'true', text: 'Yes' },
                { id: 'false', text: 'No' },
              ],
            },
          },
        ],
      },
      {
        id: 'trade_filters',
        title: 'Trade Filters',
        filters: [
          { id: 'price', text: 'Buyout Price', minMax: true },
          { id: 'account', text: 'Seller Account' },
          {
            id: 'indexed',
            text: 'Listed',
            option: { options: [{ id: '1day', text: 'Up to a Day Ago' }] },
          },
        ],
      },
      {
        id: 'stats',
        title: 'Stat Filters',
        filters: [{ id: 'explicit.stat_1', text: 'Life' }],
      },
    ];

    const catalog = parsePropertyFilterCatalog(raw);
    expect(catalog).not.toBeNull();
    expect(catalog!.groups.map((g) => g.id)).toEqual([
      'type_filters',
      'misc_filters',
      'trade_filters',
    ]);
    expect(catalog!.byKey.get(catalogFieldKey('type_filters', 'rarity'))).toEqual({
      group: 'type_filters',
      field: 'rarity',
      kind: 'option',
      options: ['normal', 'rare'],
    });
    expect(catalog!.byKey.get(catalogFieldKey('misc_filters', 'ilvl'))?.kind).toBe('numeric');
    expect(catalog!.byKey.get(catalogFieldKey('misc_filters', 'corrupted'))?.kind).toBe('boolean');
    expect(catalog!.byKey.has(catalogFieldKey('trade_filters', 'price'))).toBe(false);
    expect(catalog!.byKey.has(catalogFieldKey('trade_filters', 'account'))).toBe(false);
    expect(catalog!.byKey.has(catalogFieldKey('trade_filters', 'indexed'))).toBe(true);
  });

  it('stores live catalog per game version and falls back when unset', () => {
    expect(getFilterShortcutCatalog('poe2').source).toBe('fallback');
    expect(
      setLivePropertyFilterCatalog('poe2', [
        { id: 'misc_filters', filters: [{ id: 'ilvl', minMax: true }] },
      ]),
    ).toBe(true);
    expect(getFilterShortcutCatalog('poe2').source).toBe('live');
    expect(getFilterShortcutCatalog('poe1').source).toBe('fallback');
  });
});

describe('filter-shortcut-icons', () => {
  it('resolves distinct local icons for PoE 1 and PoE 2 from shared game-icons and respects explicit null', () => {
    const poe1Corrupted = resolveShortcutIcon('corrupted', undefined, 'poe1');
    const poe2Corrupted = resolveShortcutIcon('corrupted', undefined, 'poe2');
    expect(poe1Corrupted?.id).toBe('item:vaal');
    expect(poe1Corrupted?.url).toContain('/json/game-icons/poe1-vaal.webp');
    expect(poe2Corrupted?.id).toBe('item:vaal');
    expect(poe2Corrupted?.url).toContain('/json/game-icons/poe2-vaal.webp');
    expect(poe1Corrupted?.url).not.toBe(poe2Corrupted?.url);

    const poe1Quality = resolveShortcutIcon('quality', undefined, 'poe1');
    const poe2Quality = resolveShortcutIcon('quality', undefined, 'poe2');
    expect(poe1Quality?.id).toBe('item:gcp');
    expect(poe2Quality?.id).toBe('item:gcp');
    expect(poe1Quality?.url).not.toBe(poe2Quality?.url);

    const poe1Links = resolveShortcutIcon('links', undefined, 'poe1');
    expect(poe1Links?.id).toBe('item:fusing');
    expect(resolveShortcutIcon('links', undefined, 'poe2')).toBeNull();

    const poe2Waystone = resolveShortcutIcon('map_tier', undefined, 'poe2');
    expect(poe2Waystone?.id).toBe('item:waystone');

    // Authentic game-specific symbols & mechanics
    expect(resolveShortcutIcon('twice_corrupted', undefined, 'poe1')?.id).toBe(
      'item:twice-corrupted',
    );
    expect(resolveShortcutIcon('twice_corrupted', undefined, 'poe2')?.id).toBe(
      'item:twice-corrupted',
    );
    expect(resolveShortcutIcon('searing_item', undefined, 'poe1')?.id).toBe('item:searing');
    expect(resolveShortcutIcon('tangled_item', undefined, 'poe1')?.id).toBe('item:tangled');
    expect(resolveShortcutIcon('veiled', undefined, 'poe1')?.id).toBe('item:veiled-chaos');
    expect(resolveShortcutIcon('veiled', undefined, 'poe2')?.id).toBe('item:unrevealed');
    expect(resolveShortcutIcon('rune_sockets', undefined, 'poe2')?.id).toBe('item:artificer');
    expect(resolveShortcutIcon('spirit', undefined, 'poe2')?.id).toBe('item:spirit');
    expect(resolveShortcutIcon('sanctified', undefined, 'poe2')?.id).toBe('item:sanctified');
    expect(resolveShortcutIcon('desecrated', undefined, 'poe2')?.id).toBe('item:desecrated');

    // Item rarity uses each game's rarity emblem; item level borrows the PoE 2 level-up arrow in both games
    expect(resolveShortcutIcon('rarity', undefined, 'poe1')?.url).toContain('poe1-rarity.webp');
    expect(resolveShortcutIcon('rarity', undefined, 'poe2')?.url).toContain('poe2-rarity.webp');
    expect(resolveShortcutIcon('ilvl', undefined, 'poe1')?.url).toContain('item-item-level.webp');
    expect(resolveShortcutIcon('ilvl', undefined, 'poe2')?.url).toContain('item-item-level.webp');
    // Required level uses each game's passive-point "+" button shown after levelling up
    expect(resolveShortcutIcon('lvl', undefined, 'poe1')?.url).toContain(
      'poe1-required-level.webp',
    );
    expect(resolveShortcutIcon('lvl', undefined, 'poe2')?.url).toContain(
      'poe2-required-level.webp',
    );

    // Abstract fields default to clean text (null) instead of unrelated currencies
    for (const abstractField of ['category', 'dps', 'ar', 'ev', 'es']) {
      expect(resolveShortcutIcon(abstractField, undefined, 'poe1')).toBeNull();
      expect(resolveShortcutIcon(abstractField, undefined, 'poe2')).toBeNull();
    }
    // Users can manually pick any catalog icon (including legacy IDs) for abstract fields
    expect(resolveShortcutIcon('ilvl', 'item:divine', 'poe2')?.url).toContain('poe2-divine.webp');
    expect(resolveShortcutIcon('ilvl', 'poe2:divine', 'poe2')?.id).toBe('item:divine');
    expect(resolveShortcutIcon('ilvl', 'folder:item-vaal', 'poe1')?.id).toBe('item:vaal');

    expect(resolveShortcutIcon('corrupted', null, 'poe2')).toBeNull();
    expect(resolveShortcutIcon('unknown_field', undefined, 'poe2')).toBeNull();
  });

  it('lists version-specific currency and item icons without cross-game bleed', () => {
    const poe1Icons = getShortcutIconCatalog('poe1');
    const poe2Icons = getShortcutIconCatalog('poe2');
    expect(poe1Icons.some((i) => i.id === 'item:fusing')).toBe(true);
    expect(poe2Icons.some((i) => i.id === 'item:fusing')).toBe(false);
    expect(poe2Icons.some((i) => i.id === 'item:artificer')).toBe(true);
    expect(poe1Icons.some((i) => i.id === 'item:artificer')).toBe(false);
    expect(poe1Icons.every((i) => !i.url.startsWith('http'))).toBe(true);
    expect(poe2Icons.every((i) => !i.url.startsWith('http'))).toBe(true);
  });
});
