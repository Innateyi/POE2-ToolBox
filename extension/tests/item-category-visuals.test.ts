import { describe, expect, it } from 'vitest';
import { tradeMappings } from '@/components/sidebar/mapping-registry';
import {
  getCategoryColorTones,
  getCategoryLabelSegments,
  getCategoryToneClass,
  splitTypeGroupsIntoColumns,
} from '@/utils/item-category-visuals';

describe('item-category-visuals', () => {
  it('assigns semantic attribute, jewel, and flask text tones', () => {
    expect(getCategoryColorTones('body_armours_str')).toEqual(['str']);
    expect(getCategoryColorTones('body_armours_str_dex')).toEqual(['str', 'dex']);
    expect(getCategoryColorTones('body_armours_str_dex_int')).toEqual(['str', 'dex', 'int']);
    expect(getCategoryColorTones('helmets_ward')).toEqual(['ward']);
    expect(getCategoryColorTones('shields_minion')).toEqual(['minion']);
    expect(getCategoryColorTones('crimson_jewel')).toEqual(['str']);
    expect(getCategoryColorTones('viridian_jewel')).toEqual(['dex']);
    expect(getCategoryColorTones('cobalt_jewel')).toEqual(['int']);
    expect(getCategoryColorTones('prismatic_jewel')).toEqual(['prismatic']);
    expect(getCategoryColorTones('ruby')).toEqual(['str']);
    expect(getCategoryColorTones('emerald')).toEqual(['dex']);
    expect(getCategoryColorTones('sapphire')).toEqual(['int']);
    expect(getCategoryColorTones('diamond')).toEqual(['prismatic']);
    expect(getCategoryColorTones('hybrid-flask')).toEqual(['hybrid']);
    expect(getCategoryColorTones('utility-flask')).toEqual(['utility']);
    expect(getCategoryColorTones('iron-flask')).toEqual(['ward']);
    expect(getCategoryColorTones('one-hand-sword')).toEqual([]);

    expect(getCategoryToneClass('ward')).toBe('pxd-category-tone-ward');
    expect(getCategoryToneClass('utility')).toBe('pxd-category-tone-utility');

    for (const tone of [
      'str',
      'dex',
      'int',
      'ward',
      'minion',
      'prismatic',
      'utility',
      'hybrid',
    ] as const) {
      expect(getCategoryToneClass(tone)).toBeTruthy();
    }
  });

  it('splits multi-attribute labels into per-tone segments while keeping slashes neutral', () => {
    expect(getCategoryLabelSegments('body_armours_str', '力')).toEqual([
      { text: '力', tone: 'str' },
    ]);
    expect(getCategoryLabelSegments('body_armours_str_dex', '力敏')).toEqual([
      { text: '力', tone: 'str' },
      { text: '敏', tone: 'dex' },
    ]);
    expect(getCategoryLabelSegments('body_armours_str_dex_int', '力敏智')).toEqual([
      { text: '力', tone: 'str' },
      { text: '敏', tone: 'dex' },
      { text: '智', tone: 'int' },
    ]);
    expect(getCategoryLabelSegments('body_armours_str_dex', 'S/D')).toEqual([
      { text: 'S', tone: 'str' },
      { text: '/' },
      { text: 'D', tone: 'dex' },
    ]);
    expect(getCategoryLabelSegments('body_armours_str_dex_int', 'S/D/I')).toEqual([
      { text: 'S', tone: 'str' },
      { text: '/' },
      { text: 'D', tone: 'dex' },
      { text: '/' },
      { text: 'I', tone: 'int' },
    ]);
    expect(getCategoryLabelSegments('body_armours_str_int', '力量／智慧')).toEqual([
      { text: '力量', tone: 'str' },
      { text: '／' },
      { text: '智慧', tone: 'int' },
    ]);
    expect(getCategoryLabelSegments('prismatic_jewel', '三相')).toEqual([
      { text: '三相', tone: 'prismatic' },
    ]);
    expect(getCategoryLabelSegments('hybrid-flask', '複合')).toEqual([
      { text: '複合', tone: 'hybrid' },
    ]);
    expect(getCategoryLabelSegments('large_cluster_jewel', '巨型')).toEqual([{ text: '巨型' }]);
  });

  it.each(['poe1', 'poe2'] as const)(
    'balances %s groups across two columns without losing any group',
    (version) => {
      const mapping = tradeMappings[version];
      const groups = mapping.groups.map((g) => ({
        groupLabel: g.groupLabel,
        rows: mapping.typeRowConfigs.filter((r) => g.keys.includes(r.mainKey)),
        singleOptions: g.keys.filter(
          (k) =>
            !mapping.typeRowConfigs.some(
              (r) => r.mainKey === k || Object.prototype.hasOwnProperty.call(r.subKeys, k),
            ),
        ),
      }));

      const [left, right] = splitTypeGroupsIntoColumns(groups);
      expect(left.length).toBeGreaterThan(0);
      expect(right.length).toBeGreaterThan(0);
      expect(left.length + right.length).toBe(groups.length);
    },
  );
});
