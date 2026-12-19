import { describe, expect, it } from 'vitest';
import poe1Stats from '@/public/json/poe1/locales/en/trade-stats.json';
import { similarSourceOfPobEntry, type PobSimilarSourceEntry } from '@/utils/pob-entry-search';
import { createSimilarSearchDraft, isSimilarSearchEligible } from '@/utils/similar-item-search';

const stats = poe1Stats.stats as Record<string, string | string[]>;
const englishStatText = (statId: string): string | undefined => {
  const text = stats[statId];
  return Array.isArray(text) ? text[0] : text;
};

const HELMET_ICON = 'https://web.poecdn.com/image/Art/2DItems/Armours/Helmets/HelmetStrInt1.png';

const helmet = (overrides: Partial<PobSimilarSourceEntry> = {}): PobSimilarSourceEntry => ({
  kind: 'equipment',
  rarity: 'RARE',
  icon: HELMET_ICON,
  searchBase: { type: 'Eternal Burgonet' },
  defences: { section: 'armour_filters', values: { ar: 620, es: 140 } },
  mods: [
    {
      text: '+60 to maximum Life',
      kind: 'implicit',
      searched: true,
      stat: { id: 'implicit.stat_3299347043', value: 60, defaultEnabled: true },
    },
    {
      text: '+90 to maximum Life',
      kind: 'explicit',
      searched: true,
      stat: { id: 'explicit.stat_3299347043', value: 90, defaultEnabled: true },
    },
    {
      text: '+40% to Fire Resistance',
      kind: 'explicit',
      searched: true,
      stat: { id: 'explicit.stat_3372524247', value: 40, defaultEnabled: true },
    },
    {
      text: '+30% to Cold Resistance',
      kind: 'crafted',
      searched: true,
      stat: { id: 'crafted.stat_4220027924', value: 30, defaultEnabled: true },
    },
    {
      text: '15% reduced Attribute Requirements',
      kind: 'explicit',
      searched: false,
      stat: { id: 'explicit.stat_3639275092', value: -15, defaultEnabled: false },
    },
    // 對不到市集代碼的行不帶入
    { text: 'Some PoB-only line', kind: 'explicit', searched: false },
  ],
  ...overrides,
});

describe('similarSourceOfPobEntry', () => {
  it('稀有裝備轉成找相似可用的物品：類別取自 PoB 圖示、防禦帶入 extended', () => {
    const item = similarSourceOfPobEntry(helmet());
    expect(item).toBeDefined();
    expect(isSimilarSearchEligible(item, 'poe1')).toBe(true);
    const draft = createSimilarSearchDraft(item!, { version: 'poe1', englishStatText });
    expect(draft?.category).toBe('armour.helmet');
    expect(draft?.baseType).toBe('Eternal Burgonet');
    expect(draft?.properties.map((property) => [property.id, property.value])).toEqual([
      ['ar', 620],
      ['es', 140],
    ]);
  });

  it('詞綴依型態合併成 pseudo 總和；負向詞綴保留負號', () => {
    const draft = createSimilarSearchDraft(similarSourceOfPobEntry(helmet())!, {
      version: 'poe1',
      englishStatText,
    });
    const byKey = new Map(draft?.stats.map((stat) => [stat.key, stat]));
    expect(byKey.get('pseudo.pseudo_total_life')?.value).toBe(150);
    expect(byKey.get('pseudo.pseudo_total_elemental_resistance')?.value).toBe(70);
    expect(byKey.get('explicit.stat_3639275092')?.value).toBe(-15);
  });

  it('負向詞綴只用 PoB 比對出的數值當 magnitude，不把句中寫死的數字算進去', () => {
    const item = similarSourceOfPobEntry(
      helmet({
        mods: [
          {
            text: '8% reduced Movement Speed per 10 Dexterity',
            kind: 'explicit',
            searched: false,
            stat: { id: 'explicit.stat_2250533757', value: -8, defaultEnabled: false },
          },
        ],
      }),
    ) as { explicitMods: { mods?: { magnitudes: unknown[] }[] }[] };
    expect(item.explicitMods[0]?.mods).toEqual([{ magnitudes: [{ min: -8, max: -8 }] }]);
  });

  it('PoE 2 的 poexd-art 圖示網址也能推得類別', () => {
    const item = similarSourceOfPobEntry(
      helmet({
        icon: 'https://yehshune.github.io/poexd-art/poe2/Armours/Helmets/Basetypes/HelmetStr01.webp',
      }),
    );
    expect(isSimilarSearchEligible(item, 'poe2')).toBe(true);
  });

  it('非稀有、非裝備或沒有基底、圖示時不提供', () => {
    expect(similarSourceOfPobEntry(helmet({ rarity: 'UNIQUE' }))).toBeUndefined();
    expect(similarSourceOfPobEntry(helmet({ kind: 'gem' }))).toBeUndefined();
    expect(similarSourceOfPobEntry(helmet({ searchBase: null }))).toBeUndefined();
    expect(similarSourceOfPobEntry(helmet({ icon: undefined }))).toBeUndefined();
  });
});
