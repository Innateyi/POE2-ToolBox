import { describe, expect, it } from 'vitest';
import {
  createSaleTextLocalizer,
  UNTRANSLATED_SALE_TEXT,
} from '@/utils/market-analytics/sale-text-localizer';

const localizer = createSaleTextLocalizer({
  items: { 'gold ring': '黃金戒指', 'darkness enthroned': '王座之暗', 'fine belt': '精良腰帶' },
  mods: { translate: (line) => (line === '+26 to Strength' ? '+26 力量' : undefined) },
  affixes: { prefix: { thirsty: '口渴的' }, suffix: {} },
  rareNames: { prefix: { viper: '毒蛇' }, suffix: { knot: '之結' } },
  labels: { Quality: '品質' },
});

describe('SaleTextLocalizer', () => {
  it('translates unique names and base types from the official item names', () => {
    expect(
      localizer.itemTitle({ name: 'Darkness Enthroned', typeLine: 'Fine Belt', frameType: 3 }),
    ).toEqual({ name: '王座之暗', typeLine: '精良腰帶' });
  });

  it('translates rare names only when both word halves are known', () => {
    expect(
      localizer.itemTitle({ name: 'Viper Knot', typeLine: 'Gold Ring', rarity: 'Rare' }),
    ).toEqual({ name: '毒蛇 之結', typeLine: '黃金戒指' });
    expect(
      localizer.itemTitle({ name: 'Viper Fang', typeLine: 'Gold Ring', rarity: 'Rare' }).name,
    ).toBe('Viper Fang');
  });

  it('translates magic item titles with the affix names', () => {
    expect(
      localizer.itemTitle({ name: '', typeLine: 'Thirsty Gold Ring', rarity: 'Magic' }).typeLine,
    ).toBe('口渴的黃金戒指');
  });

  it('keeps English text the data cannot translate', () => {
    expect(localizer.modLine('+26 to Strength')).toBe('+26 力量');
    expect(localizer.modLine('Adds 1 to 42 Lightning damage')).toBe(
      'Adds 1 to 42 Lightning damage',
    );
    expect(localizer.name('Unknown Base')).toBe('Unknown Base');
    expect(localizer.label('Quality')).toBe('品質');
    expect(localizer.label('Spirit')).toBe('Spirit');
  });

  it('leaves text untouched for untranslated locales and realms', () => {
    expect(UNTRANSLATED_SALE_TEXT.itemTitle({ name: 'A', typeLine: 'B' })).toEqual({
      name: 'A',
      typeLine: 'B',
    });
  });
});
