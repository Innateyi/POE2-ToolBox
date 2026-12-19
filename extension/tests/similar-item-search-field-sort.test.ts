import { describe, expect, it } from 'vitest';
import {
  nextFieldSortDirection,
  orderByField,
  readSortFieldValue,
  type FetchedResult,
} from '@/utils/similar-item-search';

const DURATION = 'stat.explicit.stat_1256719186';

const mod = (hash: string, description: string, min: string, max: string) => ({
  description,
  domain: hash.split('.')[1],
  hash,
  mods: [{ name: 'x', tier: 'S1', magnitudes: [{ min, max }] }],
});

const entry = (
  id: string,
  item: Record<string, unknown>,
  listing: Record<string, unknown> = {},
): FetchedResult => ({ id, item, listing });

describe('readSortFieldValue', () => {
  it('reads a stat from its description and takes the sign from negative magnitudes', () => {
    const reduced = entry('a', {
      explicitMods: [mod(DURATION, '29% reduced Duration', '-32', '-28')],
    });
    const increased = entry('b', {
      explicitMods: [mod(DURATION, '25% increased Duration', '20', '25')],
    });
    expect(readSortFieldValue(reduced, DURATION)).toBe(-29);
    expect(readSortFieldValue(increased, DURATION)).toBe(25);
  });

  it('keeps an explicit minus sign without negating twice', () => {
    const fire = 'stat.explicit.stat_3372524247';
    const item = entry('a', {
      explicitMods: [mod(fire, '-10% to Fire Resistance', '-12', '-8')],
    });
    expect(readSortFieldValue(item, fire)).toBe(-10);
  });

  it('averages "X to Y" stats and ignores digits inside keyword markup', () => {
    const adds = 'stat.explicit.stat_709508406';
    const added = entry('a', {
      explicitMods: [mod(adds, 'Adds 10 to 20 Fire Damage', '8', '24')],
    });
    expect(readSortFieldValue(added, adds)).toBe(15);

    const keyword = 'stat.explicit.stat_1';
    const marked = entry('b', {
      explicitMods: [mod(keyword, '12% increased [Spell2440|Spell] Damage', '10', '14')],
    });
    expect(readSortFieldValue(marked, keyword)).toBe(12);
  });

  it('only matches the mod list of the field domain and sums repeated hashes', () => {
    const life = 'stat.explicit.stat_3299347043';
    const item = entry('a', {
      implicitMods: [mod('stat.implicit.stat_3299347043', '+30 to maximum Life', '30', '40')],
      explicitMods: [
        mod(life, '+50 to maximum Life', '40', '60'),
        mod(life, '+20 to maximum Life', '15', '25'),
      ],
    });
    expect(readSortFieldValue(item, life)).toBe(70);
    expect(readSortFieldValue(item, 'stat.implicit.stat_3299347043')).toBe(30);
    expect(readSortFieldValue(item, 'stat.crafted.stat_3299347043')).toBeUndefined();
  });

  it('treats option stats as presence only', () => {
    const option = 'stat.enchant.stat_2954116742|49772';
    const item = entry('a', {
      enchantMods: [
        {
          description: 'Allocates [super_strength_notable2440|Utmost Might]',
          hash: option,
          mods: [{ magnitudes: [{ min: 1, max: 1 }] }],
        },
      ],
    });
    expect(readSortFieldValue(item, option)).toBe(1);
  });

  it('maps property types to official fields', () => {
    const item = entry('a', {
      properties: [
        { name: 'Quality', values: [['+20%', 1]], displayMode: 0, type: 6 },
        { name: 'Physical Damage', values: [['100-200', 1]], displayMode: 0, type: 9 },
        {
          name: 'Elemental Damage',
          values: [
            ['10-20', 4],
            ['30-40', 5],
          ],
          displayMode: 0,
          type: 10,
        },
        { name: 'Attacks per Second', values: [['1.50', 0]], displayMode: 0, type: 13 },
      ],
      requirements: [{ name: 'Level', values: [['68', 0]], displayMode: 0, type: 62 }],
    });
    expect(readSortFieldValue(item, 'quality')).toBe(20);
    expect(readSortFieldValue(item, 'pdamage')).toBe(150);
    expect(readSortFieldValue(item, 'edamage')).toBe(50);
    expect(readSortFieldValue(item, 'aps')).toBe(1.5);
    expect(readSortFieldValue(item, 'lvl')).toBe(68);
  });

  it('reads ilvl, extended values and listing fields', () => {
    const item = entry(
      'a',
      { ilvl: 85, extended: { dps: 321.5, ar: 900 } },
      {
        fee: 5031,
        indexed: '2026-11-27T23:41:46Z',
        price: { amount: 5, currency: 'chaos' },
      },
    );
    expect(readSortFieldValue(item, 'ilvl')).toBe(85);
    expect(readSortFieldValue(item, 'dps')).toBe(321.5);
    expect(readSortFieldValue(item, 'ar')).toBe(900);
    expect(readSortFieldValue(item, 'fee')).toBe(5031);
    expect(readSortFieldValue(item, 'indexed')).toBe(Date.parse('2026-11-27T23:41:46Z'));
    expect(readSortFieldValue(item, 'price')).toBeUndefined();
    expect(readSortFieldValue(item, 'price', { priceOf: () => 42 })).toBe(42);
    expect(readSortFieldValue(item, 'unknown_field')).toBeUndefined();
  });
});

describe('nextFieldSortDirection', () => {
  it('follows the official defaults and toggles the same field', () => {
    expect(nextFieldSortDirection('price', undefined)).toBe('asc');
    expect(nextFieldSortDirection('fee', undefined)).toBe('asc');
    expect(nextFieldSortDirection(DURATION, undefined)).toBe('desc');
    expect(nextFieldSortDirection(DURATION, { field: DURATION, direction: 'desc' })).toBe('asc');
    expect(nextFieldSortDirection(DURATION, { field: DURATION, direction: 'asc' })).toBe('desc');
    expect(nextFieldSortDirection('ilvl', { field: DURATION, direction: 'asc' })).toBe('desc');
  });
});

describe('orderByField', () => {
  const flask = (id: string, value: number | undefined, chaos?: number) =>
    entry(
      id,
      {
        explicitMods:
          value === undefined
            ? []
            : [
                mod(
                  DURATION,
                  `${Math.abs(value)}% ${value < 0 ? 'reduced' : 'increased'} Duration`,
                  value < 0 ? '-38' : '20',
                  value < 0 ? '-23' : '30',
                ),
              ],
      },
      chaos === undefined ? {} : { price: { amount: chaos, currency: 'chaos' } },
    );
  const priceOf = (result: FetchedResult) =>
    (result.listing as { price?: { amount: number } } | undefined)?.price?.amount;

  const items = [
    flask('missing', undefined, 1),
    flask('r38', -38, 3),
    flask('i25', 25, 9),
    flask('r23-cheap', -23, 2),
    flask('r23-pricey', -23, 8),
  ];

  it('sorts descending like the official site, ties by price, missing values last', () => {
    const ids = orderByField(
      items,
      (item) => item,
      { field: DURATION, direction: 'desc' },
      {
        priceOf,
      },
    ).map((item) => item.id);
    expect(ids).toEqual(['i25', 'r23-cheap', 'r23-pricey', 'r38', 'missing']);
  });

  it('keeps missing values last when ascending', () => {
    const ids = orderByField(
      items,
      (item) => item,
      { field: DURATION, direction: 'asc' },
      {
        priceOf,
      },
    ).map((item) => item.id);
    expect(ids).toEqual(['r38', 'r23-cheap', 'r23-pricey', 'i25', 'missing']);
  });

  it('keeps the original order for unknown fields and does not mutate the input', () => {
    const snapshot = [...items];
    const ids = orderByField(items, (item) => item, { field: 'nothing', direction: 'desc' }).map(
      (item) => item.id,
    );
    expect(ids).toEqual(snapshot.map((item) => item.id));
    expect(items).toEqual(snapshot);
  });
});
