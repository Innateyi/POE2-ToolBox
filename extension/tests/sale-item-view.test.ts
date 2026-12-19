import { describe, expect, it } from 'vitest';
import { buildSaleItemView } from '@/components/market-analytics/sale-item-view';
import { createSaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';

const localizer = createSaleTextLocalizer({
  items: { 'gold ring': '金光戒指' },
  mods: { translate: (line) => (line === '+26 to Strength' ? '+26 力量' : undefined) },
  labels: { Quality: '品質' },
});

describe('buildSaleItemView', () => {
  it('lists translated properties, item level and mods grouped by category', () => {
    const view = buildSaleItemView(
      {
        rarity: 'Rare',
        name: 'Viper Knot',
        typeLine: 'Gold Ring',
        ilvl: 82,
        icon: 'https://web.poecdn.com/gen/image/ring.png',
        properties: [{ name: '[Quality]', values: [['+20%', 1]], displayMode: 0 }],
        requirements: [
          { name: 'Level', values: [['57', 0]], displayMode: 0 },
          { name: 'Dex', values: [['109', 1]], displayMode: 1 },
        ],
        implicitMods: ['+26 to Strength'],
        explicitMods: ['+76 to maximum Life'],
        corrupted: true,
      },
      localizer,
    );

    expect(view).toMatchObject({
      rarity: 'rare',
      typeLine: '金光戒指',
      itemLevel: 82,
      icon: 'https://web.poecdn.com/gen/image/ring.png',
      corrupted: true,
      properties: [{ label: '品質', values: [{ text: '+20%', augmented: true }] }],
      requirements: [
        { label: 'Level', values: [{ text: '57', augmented: false }] },
        { label: 'Dex', values: [{ text: '109', augmented: true }], valueFirst: true },
      ],
      mods: [
        { category: 'implicit', lines: ['+26 力量'] },
        { category: 'explicit', lines: ['+76 to maximum Life'] },
      ],
    });
  });

  it('drops item art that is not served from the official CDN', () => {
    const view = buildSaleItemView(
      { frameType: 3, name: 'X', typeLine: 'Y', icon: 'http://evil.example/ring.png' },
      localizer,
    );
    expect(view.rarity).toBe('unique');
    expect(view.icon).toBeUndefined();
  });

  it('prefers frameType over rarity for gems, currency and divination cards', () => {
    expect(
      buildSaleItemView({ rarity: 'Normal', frameType: 4, typeLine: 'Vaal Grace' }, localizer)
        .rarity,
    ).toBe('gem');
    expect(
      buildSaleItemView({ rarity: 'Normal', frameType: 5, typeLine: 'Divine Orb' }, localizer)
        .rarity,
    ).toBe('currency');
    expect(
      buildSaleItemView({ rarity: 'Normal', frameType: 6, typeLine: 'The Doctor' }, localizer)
        .rarity,
    ).toBe('divination');
  });
});
