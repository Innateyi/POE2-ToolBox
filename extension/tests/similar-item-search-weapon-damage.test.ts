import { describe, expect, it } from 'vitest';
import baseStatsJson from '@/public/json/poe1/base-stats.json';
import poe1Stats from '@/public/json/poe1/locales/en/trade-stats.json';
import { similarSourceOfPobEntry, type ShoppingMod } from '@/utils/pob-entry-search';
import {
  createSimilarSearchDraft,
  orderBySimilarity,
  parsePoe1BaseStats,
  setWeaponMode,
  withDerivedWeaponProperties,
} from '@/utils/similar-item-search';

const stats = poe1Stats.stats as Record<string, string | string[]>;
const englishStatText = (statId: string): string | undefined => {
  const text = stats[statId];
  return Array.isArray(text) ? text[0] : text;
};
const baseStats = parsePoe1BaseStats(baseStatsJson)!;

const INC_PHYS = 'explicit.stat_1509134228';
const FLAT_PHYS = 'explicit.stat_1940865751';
const LOCAL_APS = 'explicit.stat_210067635';
const LOCAL_CRIT = 'explicit.stat_2375316951';
const ACCURACY = 'explicit.stat_803737631';
const STAFF_ICON =
  'https://web.poecdn.com/image/Art/2DItems/Weapons/TwoHandWeapons/Staves/Staff09.png';

const mod = (text: string, id: string, value: number): ShoppingMod => ({
  text,
  kind: 'explicit',
  searched: true,
  stat: { id, value, defaultEnabled: true },
});

/** PoB 購物清單的審判長杖（混合增傷 193% + 85%） */
const pobStaff = () =>
  similarSourceOfPobEntry({
    kind: 'equipment',
    rarity: 'RARE',
    icon: STAFF_ICON,
    searchBase: { type: 'Judgement Staff' },
    mods: [
      mod('193% increased Physical Damage', INC_PHYS, 193),
      mod('85% increased Physical Damage', INC_PHYS, 85),
      mod('Adds 48 to 89 Physical Damage', FLAT_PHYS, 68.5),
      mod('27% increased Attack Speed', LOCAL_APS, 27),
      mod('+209 to Accuracy Rating', ACCURACY, 209),
      mod('25% increased Critical Strike Chance', LOCAL_CRIT, 25),
    ],
  })!;

/** 官方 `/fetch` 形狀的長杖結果：只帶相似度會讀到的欄位 */
const staffResult = (
  id: string,
  dps: number,
  aps: number,
  mods: readonly [string, string][],
): { id: string; item: Record<string, unknown> } => ({
  id,
  item: {
    rarity: 'Rare',
    identified: true,
    baseType: 'Judgement Staff',
    icon: STAFF_ICON,
    extended: { dps, pdps: dps, edps: 0 },
    properties: [{ type: 13, values: [[aps.toFixed(2), 0]] }],
    explicitMods: mods.map(([description, hash]) => ({ description, hash: `stat.${hash}` })),
  },
});

describe('PoB 武器以基底推算 DPS', () => {
  it('物理 DPS = (基底平均 + 平加) × (1 + 增傷) × 1.2 × 攻速', () => {
    const item = withDerivedWeaponProperties(pobStaff(), baseStats);
    // (104.5 + 68.5) × 3.78 × 1.2 = 784.73；攻速 1.3 × 1.27 = 1.651
    expect(item.extended).toMatchObject({ pdps: 1295.6, edps: 0, dps: 1295.6 });
    const draft = createSimilarSearchDraft(item, { version: 'poe1', englishStatText })!;
    expect(draft.weaponMode).toBe('pdps');
    // 單次傷害 = DPS ÷ 攻速（1.65）
    expect(draft.properties.find((property) => property.id === 'damage')?.value).toBe(785.2);
  });

  it('已有官方 DPS、沒有基底資料或不是武器時原樣回傳', () => {
    const official = { ...pobStaff(), extended: { dps: 900, pdps: 900 } };
    expect(withDerivedWeaponProperties(official, baseStats)).toBe(official);
    const staff = pobStaff();
    expect(withDerivedWeaponProperties(staff, undefined)).toBe(staff);
  });
});

describe('武器以 DPS／單次傷害為主比較', () => {
  const draft = () =>
    createSimilarSearchDraft(withDerivedWeaponProperties(pobStaff(), baseStats), {
      version: 'poe1',
      englishStatText,
    })!;

  it('已反映在 DPS 裡的局部增傷、平加傷害與攻速預設不帶入；暴擊、命中照常', () => {
    const roles = Object.fromEntries(draft().stats.map((stat) => [stat.key, stat.role]));
    expect(roles[INC_PHYS]).toBe('ignored');
    expect(roles[FLAT_PHYS]).toBe('ignored');
    expect(roles[LOCAL_APS]).toBe('ignored');
    expect(roles[LOCAL_CRIT]).toBe('reference');
  });

  it('DPS 接近來源的武器排在詞綴比較像、但 DPS 低很多的武器前面', () => {
    const strong = staffResult('strong', 1250, 1.6, [
      ['175% increased Physical Damage', INC_PHYS],
      ['Adds 40 to 80 Physical Damage', FLAT_PHYS],
    ]);
    const weak = staffResult('weak', 420, 1.55, [
      ['25% increased Critical Strike Chance', LOCAL_CRIT],
      ['+300 to Accuracy Rating', ACCURACY],
      ['27% increased Attack Speed', LOCAL_APS],
    ]);
    const ordered = orderBySimilarity(draft(), [weak, strong], { englishStatText });
    expect(ordered.map((entry) => entry.id)).toEqual(['strong', 'weak']);
    expect(ordered[1].similarity).toBeLessThan(0.6);
  });

  it('大傷模式只比單次傷害：攻速慢但每下傷害高的武器勝出', () => {
    const fast = staffResult('fast', 1200, 2.0, []); // 每下 600
    const slow = staffResult('slow', 1100, 1.4, []); // 每下 786
    const byDps = orderBySimilarity(draft(), [slow, fast], { englishStatText });
    expect(byDps[0].id).toBe('fast');
    const byHit = orderBySimilarity(setWeaponMode(draft(), 'damage'), [fast, slow], {
      englishStatText,
    });
    expect(byHit[0].id).toBe('slow');
  });
});
