import { describe, expect, it } from 'vitest';
import poe1Stats from '@/public/json/poe1/locales/en/trade-stats.json';
import poe2Stats from '@/public/json/poe2/locales/en/trade-stats.json';
import poe1Chest from './fixtures/similar-item-search/poe1-chest.json';
import poe1Weapon from './fixtures/similar-item-search/poe1-weapon.json';
import poe2Chest from './fixtures/similar-item-search/poe2-chest.json';
import poe2Weapon from './fixtures/similar-item-search/poe2-weapon.json';
import {
  buildSimilarSearchQuery,
  createSimilarSearchDraft,
  setPropertiesOff,
  setPropertyEnabled,
  setPropertyThreshold,
  setStatDomain,
  setStatRole,
  setStatThreshold,
  setTolerance,
  setWeaponMode,
  type SimilarSearchContext,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';

const statsOf = { poe1: poe1Stats.stats, poe2: poe2Stats.stats } as const;

/** 同一個代碼有多種寫法時，市集資料是陣列；取第一種 */
function englishStatTextOf(version: PoeVersion) {
  const stats = statsOf[version] as Record<string, string | string[]>;
  return (statId: string): string | undefined => {
    const text = stats[statId];
    return Array.isArray(text) ? text[0] : text;
  };
}

function contextFor(
  version: PoeVersion,
  overrides: Partial<SimilarSearchContext> = {},
): SimilarSearchContext {
  return {
    version,
    englishStatText: englishStatTextOf(version),
    ...overrides,
  };
}

const iconFor = (path: string): string =>
  `https://web.poecdn.com/gen/image/${Buffer.from(
    JSON.stringify([25, 14, { f: `2DItems/${path}`, w: 1, h: 1, scale: 1 }]),
  ).toString('base64')}/x/icon.png`;

describe('createSimilarSearchDraft：哪些物品可以找相似', () => {
  it('從 icon 的美術路徑判斷市集類別（與伺服器語言無關）', () => {
    expect(createSimilarSearchDraft(poe1Weapon, contextFor('poe1'))?.category).toBe(
      'weapon.onesword',
    );
    expect(createSimilarSearchDraft(poe1Chest, contextFor('poe1'))?.category).toBe('armour.chest');
    expect(createSimilarSearchDraft(poe2Weapon, contextFor('poe2'))?.category).toBe(
      'weapon.onemace',
    );
    expect(createSimilarSearchDraft(poe2Chest, contextFor('poe2'))?.category).toBe('armour.chest');
  });

  it('傳奇、藥劑與無法辨識類別的物品不提供找相似', () => {
    expect(
      createSimilarSearchDraft(
        { ...poe1Weapon, rarity: 'Unique', frameType: 3 },
        contextFor('poe1'),
      ),
    ).toBeNull();
    expect(
      createSimilarSearchDraft(
        { ...poe1Weapon, icon: iconFor('Flasks/lifeflask1') },
        contextFor('poe1'),
      ),
    ).toBeNull();
    expect(
      createSimilarSearchDraft(
        { ...poe1Weapon, icon: 'https://example.com/x.png' },
        contextFor('poe1'),
      ),
    ).toBeNull();
    expect(
      createSimilarSearchDraft(
        { ...poe1Chest, icon: iconFor('Jewels/ShadowProsperosCoin1'), properties: [] },
        contextFor('poe2'),
      ),
    ).toBeNull();
  });

  it('戒指、項鍊、腰帶、珠寶與 PoE 2 副手都可以找相似', () => {
    const cases: [string, PoeVersion, string][] = [
      ['Rings/Ring1', 'poe1', 'accessory.ring'],
      ['Amulets/Basetypes/Amulet1', 'poe2', 'accessory.amulet'],
      ['Belts/Belt1', 'poe1', 'accessory.belt'],
      ['Jewels/basicstr', 'poe1', 'jewel'],
      ['Weapons/TwoHandWeapons/WarStaves/Staff1', 'poe2', 'weapon.warstaff'],
      ['Offhand/Shields/Tower01', 'poe2', 'armour.towershield'],
      ['Offhand/Shields/Shield01', 'poe2', 'armour.targe'],
      ['Offhand/Shields/Crest01', 'poe2', 'armour.crestshield'],
      ['Offhand/Shields/Uniques/TheSurrender', 'poe2', 'armour.shield'],
      ['Offhand/Shields/Buckler01', 'poe2', 'armour.buckler'],
      ['Offhand/Foci/Basetypes/Focus01', 'poe2', 'armour.focus'],
      ['Offhand/Talismans/ChangelingTalisman', 'poe2', 'weapon.talisman'],
      ['Weapons/TwoHandWeapons/Traps/Trap01', 'poe2', 'weapon.trap'],
    ];
    for (const [path, version, category] of cases) {
      const item = { ...poe1Chest, icon: iconFor(path), properties: [], extended: {} };
      expect(createSimilarSearchDraft(item, contextFor(version))?.category).toBe(category);
    }
    for (const poe2OnlyPath of [
      'Offhand/Foci/Basetypes/Focus01',
      'Offhand/Shields/Tower01',
      'Offhand/Shields/Shield01',
      'Offhand/Shields/Crest01',
      'Offhand/Shields/Buckler01',
      'Weapons/TwoHandWeapons/Traps/Trap01',
    ]) {
      expect(
        createSimilarSearchDraft(
          { ...poe1Chest, icon: iconFor(poe2OnlyPath), properties: [] },
          contextFor('poe1'),
        ),
      ).toBeNull();
    }
  });
});

type ModEntry = Record<string, unknown>;
const mod = (
  description: string,
  hash: string,
  domain: string,
  tier?: string,
  magnitudes: { min: string; max: string }[] = [{ min: '1', max: '1' }],
): ModEntry => ({
  description,
  domain,
  hash: `stat.${hash}`,
  mods: [{ ...(tier ? { name: 'X', tier } : {}), magnitudes }],
});

const statOf = (draft: ReturnType<typeof createSimilarSearchDraft>, key: string) =>
  draft?.stats.find((stat) => stat.key === key);

describe('createSimilarSearchDraft：stat 的預設角色與門檻', () => {
  it('T1–T3 是參考、其餘忽略，沒有任何必要條件；門檻是數值的 80% 無條件捨去', () => {
    const draft = createSimilarSearchDraft(poe1Weapon, contextFor('poe1'));
    expect(draft?.stats.map(({ key, role, threshold }) => [key, role, threshold])).toEqual([
      ['pseudo.pseudo_global_critical_strike_multiplier', 'ignored', 20],
      ['explicit.stat_829382474', 'reference', 2],
      ['explicit.stat_1509134228', 'ignored', 84],
      ['explicit.stat_1940865751', 'ignored', 8],
      ['explicit.stat_821021828', 'ignored', 6],
      ['explicit.stat_2517001139', 'reference', 22],
    ]);
    expect(statOf(draft, 'explicit.stat_1940865751')).toMatchObject({ value: 10.5, tier: 7 });
  });

  it('PoE 2：小數保留一位、屬性併成 pseudo 總和並沿用最好的階級', () => {
    const draft = createSimilarSearchDraft(poe2Weapon, contextFor('poe2'));
    expect(statOf(draft, 'explicit.stat_518292764')).toMatchObject({
      text: '+4.66% to Critical Hit Chance',
      value: 4.66,
      role: 'reference',
      threshold: 3.7,
    });
    expect(statOf(draft, 'pseudo.pseudo_total_strength')).toMatchObject({
      value: 30,
      tier: 2,
      role: 'reference',
      threshold: 24,
      pseudo: true,
    });
    expect(statOf(draft, 'explicit.stat_4080418644')).toBeUndefined();
  });

  it('工藝、破裂、褻瀆詞綴預設以 explicit 搜尋，可縮小到該型態；工藝詞預設參考', () => {
    const weapon = {
      ...poe1Weapon,
      explicitMods: [
        mod('105% increased Physical Damage', 'fractured.stat_1509134228', 'fractured', 'P5'),
        mod('28% increased Stun Duration on Enemies', 'explicit.stat_2517001139', 'crafted'),
      ],
    };
    const draft = createSimilarSearchDraft(weapon, contextFor('poe1'));
    expect(statOf(draft, 'explicit.stat_1509134228')).toMatchObject({
      id: 'explicit.stat_1509134228',
      role: 'ignored',
      domain: 'any',
      domains: ['any', 'fractured'],
    });
    expect(statOf(draft, 'explicit.stat_2517001139')).toMatchObject({
      role: 'reference',
      domains: ['any', 'crafted'],
    });

    const chest = {
      ...poe2Chest,
      explicitMods: [],
      desecratedMods: [
        mod('+61 to maximum Life', 'desecrated.stat_3299347043', 'desecrated', 'P1'),
      ],
    };
    expect(
      statOf(createSimilarSearchDraft(chest, contextFor('poe2')), 'pseudo.pseudo_total_life'),
    ).toMatchObject({ value: 61, role: 'reference' });
  });

  it('生命、抗性含基底與複合詞併成 pseudo 總和；只有基底貢獻時不當參考', () => {
    const chest = {
      ...poe1Chest,
      implicitMods: [
        mod('+20 to maximum Life', 'implicit.stat_3299347043', 'implicit'),
        mod('+10% to all Elemental Resistances', 'implicit.stat_2901986750', 'implicit'),
      ],
      explicitMods: [
        mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P2'),
        mod('+30% to Fire Resistance', 'explicit.stat_3372524247', 'explicit', 'S5'),
        mod('+12% to Fire and Cold Resistances', 'explicit.stat_2915988346', 'explicit', 'S6'),
      ],
    };
    const draft = createSimilarSearchDraft(chest, contextFor('poe1'));
    expect(draft?.stats.map((stat) => stat.key)).toEqual([
      'pseudo.pseudo_total_life',
      'pseudo.pseudo_total_elemental_resistance',
    ]);
    expect(statOf(draft, 'pseudo.pseudo_total_life')).toMatchObject({
      value: 110,
      tier: 2,
      role: 'reference',
      threshold: 88,
      text: '+20 to maximum Life / +90 to maximum Life',
    });
    expect(statOf(draft, 'pseudo.pseudo_total_elemental_resistance')).toMatchObject({
      value: 84,
      role: 'ignored',
    });
  });

  it('沒有數字的詞綴也列出，只要求存在且不隨容忍度產生門檻', () => {
    const chest = {
      ...poe1Chest,
      explicitMods: [mod('Cannot be Frozen', 'explicit.stat_876831634', 'explicit', 'S1')],
    };
    const draft = createSimilarSearchDraft(chest, contextFor('poe1'));
    expect(statOf(draft, 'explicit.stat_876831634')).toMatchObject({
      role: 'reference',
      value: 1,
      valueless: true,
    });
    expect(statOf(draft, 'explicit.stat_876831634')?.threshold).toBeUndefined();
    expect(statOf(setTolerance(draft!, 50), 'explicit.stat_876831634')?.threshold).toBeUndefined();
  });

  it('結構化詞綴缺少 domain 時沿用 entry.flags，並以 magnitudes 略過詞綴裡的固定常數', () => {
    const chest = {
      ...poe1Chest,
      explicitMods: [
        {
          description: '28% increased Stun Duration on Enemies',
          flags: { crafted: true },
          hash: 'stat.explicit.stat_2517001139',
          mods: [{ magnitudes: [{ min: '25', max: '30' }] }],
        },
        mod('1% increased Damage per 10 Intelligence', 'explicit.stat_111111', 'explicit', 'S1', [
          { min: '1', max: '1' },
        ]),
        mod(
          'Hits against Enemies within 6 metres have +25% to Critical Strike Multiplier',
          'explicit.stat_222222',
          'explicit',
          'S1',
          [{ min: '20', max: '30' }],
        ),
      ],
    };
    const draft = createSimilarSearchDraft(chest, contextFor('poe1'));
    expect(statOf(draft, 'explicit.stat_2517001139')).toMatchObject({
      role: 'reference',
      domains: ['any', 'crafted'],
    });
    expect(statOf(draft, 'explicit.stat_111111')?.value).toBe(1);
    expect(statOf(draft, 'explicit.stat_222222')?.value).toBe(25);
  });

  it('負號：描述明確的負號優先於 magnitudes，reduced 靠 magnitudes，範圍的連字號不算負號', () => {
    const amulet = {
      ...poe1Chest,
      explicitMods: [
        // 實機（2026-11-29）：Focused Amulet 上描述為 -2，但 Exalter's 的 magnitudes 是 +1
        mod('-2 to Level of all Skill Gems', 'explicit.stat_4283407333', 'explicit', 'P1'),
        mod('29% reduced Duration', 'explicit.stat_1256719186', 'explicit', 'S1', [
          { min: '-32', max: '-28' },
        ]),
        mod('-10% to Fire Resistance', 'explicit.stat_3372524247', 'explicit', 'S1', [
          { min: '-12', max: '-8' },
        ]),
        mod('Adds 7-14 Physical Damage', 'explicit.stat_333333', 'explicit', 'P1', [
          { min: '5', max: '8' },
          { min: '12', max: '16' },
        ]),
      ],
    };
    const draft = createSimilarSearchDraft(amulet, contextFor('poe1'));
    expect(statOf(draft, 'explicit.stat_4283407333')).toMatchObject({ value: -2, threshold: -2 });
    expect(statOf(draft, 'explicit.stat_1256719186')?.value).toBe(-29);
    expect(statOf(draft, 'pseudo.pseudo_total_elemental_resistance')?.value).toBe(-10);
    expect(statOf(draft, 'explicit.stat_333333')?.value).toBe(10.5);

    const query = buildSimilarSearchQuery(draft!, { phase: 'strict' });
    const { stats } = query.body.query as { stats: { type: string; filters: unknown[] }[] };
    const andFilters = stats.find((group) => group.type === 'and')?.filters;
    expect(andFilters).toContainEqual({ id: 'explicit.stat_4283407333', value: { max: -2 } });
  });

  it('舊版字串詞綴沒有階級：照樣合併 pseudo，但不當參考', () => {
    const chest = {
      ...poe1Chest,
      explicitMods: ['+90 to maximum Life', '47% increased Evasion Rating'],
      extended: {
        ev: 709,
        hashes: {
          explicit: [
            ['explicit.stat_3299347043', [0]],
            ['explicit.stat_124859000', [1]],
          ],
        },
      },
    };
    const draft = createSimilarSearchDraft(chest, contextFor('poe1'));
    expect(draft?.stats.map(({ key, value, role }) => [key, value, role])).toEqual([
      ['pseudo.pseudo_total_life', 90, 'ignored'],
      ['explicit.stat_124859000', 47, 'ignored'],
    ]);
  });

  it('附魔與符文不參考；販售狀態跟著頁面、沒有時為直購', () => {
    const weapon = {
      ...poe1Weapon,
      enchantMods: [mod('10% increased Attack Speed', 'enchant.stat_210067635', 'enchant')],
    };
    const draft = createSimilarSearchDraft(weapon, contextFor('poe1', { status: 'available' }));
    expect(statOf(draft, 'enchant.stat_210067635')?.role).toBe('ignored');
    expect(draft?.status).toBe('available');
    expect(createSimilarSearchDraft(poe1Weapon, contextFor('poe1'))?.status).toBe('securable');
  });
});

describe('草稿調整：容忍度與單行覆寫', () => {
  const draftOf = (): SimilarSearchDraft => {
    const draft = createSimilarSearchDraft(poe2Weapon, contextFor('poe2'));
    if (!draft) throw new Error('no draft');
    return draft;
  };

  it('容忍度重算所有門檻，使用者改過的那行不跟著變', () => {
    const edited = setStatThreshold(draftOf(), 'pseudo.pseudo_total_strength', 28);
    const loosened = setTolerance(edited, 50);
    expect(loosened.tolerance).toBe(50);
    expect(statOf(loosened, 'explicit.stat_518292764')?.threshold).toBe(2.3);
    expect(statOf(loosened, 'explicit.stat_748522257')?.threshold).toBe(10);
    expect(statOf(loosened, 'pseudo.pseudo_total_strength')).toMatchObject({
      threshold: 28,
      customized: true,
    });
  });

  it('容忍度限制在 50–100；清空門檻代表不設', () => {
    expect(setTolerance(draftOf(), 30).tolerance).toBe(50);
    expect(setTolerance(draftOf(), 120).tolerance).toBe(100);
    const cleared = setStatThreshold(draftOf(), 'explicit.stat_518292764', undefined);
    expect(statOf(cleared, 'explicit.stat_518292764')?.threshold).toBeUndefined();
  });

  it('鎖定成必要、改成忽略；調整不改動原本的草稿', () => {
    const original = draftOf();
    const locked = setStatRole(original, 'explicit.stat_3336890334', 'required');
    expect(statOf(locked, 'explicit.stat_3336890334')?.role).toBe('required');
    expect(statOf(original, 'explicit.stat_3336890334')?.role).toBe('ignored');
  });

  it('縮小型態時改用該型態的 stat 代碼，不在選項內的型態不接受', () => {
    const weapon = {
      ...poe1Weapon,
      explicitMods: [
        mod('105% increased Physical Damage', 'fractured.stat_1509134228', 'fractured', 'P1'),
      ],
    };
    const draft = createSimilarSearchDraft(weapon, contextFor('poe1'));
    if (!draft) throw new Error('no draft');
    const narrowed = setStatDomain(draft, 'explicit.stat_1509134228', 'fractured');
    expect(statOf(narrowed, 'explicit.stat_1509134228')).toMatchObject({
      domain: 'fractured',
      id: 'fractured.stat_1509134228',
    });
    const back = setStatDomain(narrowed, 'explicit.stat_1509134228', 'any');
    expect(statOf(back, 'explicit.stat_1509134228')?.id).toBe('explicit.stat_1509134228');
    expect(setStatDomain(draft, 'explicit.stat_1509134228', 'crafted')).toBe(draft);
  });
});

const propertiesOf = (draft: SimilarSearchDraft | null) =>
  draft?.properties.map(({ id, value, enabled, threshold }) => [id, value, enabled, threshold]);

describe('createSimilarSearchDraft：武器與防具屬性', () => {
  it('武器依 DPS 組成預選比較方式；攻速與暴擊預設不帶', () => {
    const draft = createSimilarSearchDraft(poe2Weapon, contextFor('poe2'));
    expect(draft?.weaponMode).toBe('pdps');
    expect(propertiesOf(draft)).toEqual([
      ['dps', 138.48, false, 110],
      ['pdps', 117.45, true, 93],
      ['edps', 21.03, false, 16],
      ['damage', 95.5, false, 76],
      ['aps', 1.45, false, 1.1],
      ['crit', 9.66, false, 7.7],
    ]);
  });

  it('物理、元素各半時比總 DPS；沒有的傷害類型不列出；偏好可指定比較方式', () => {
    const mixed = { ...poe2Weapon, extended: { dps: 100, pdps: 50, edps: 50 } };
    expect(createSimilarSearchDraft(mixed, contextFor('poe2'))?.weaponMode).toBe('dps');
    const elemental = { ...poe2Weapon, extended: { dps: 100, pdps: 30, edps: 70 } };
    expect(createSimilarSearchDraft(elemental, contextFor('poe2'))?.weaponMode).toBe('edps');

    const physical = createSimilarSearchDraft(poe1Weapon, contextFor('poe1'));
    expect(physical?.properties.map((property) => property.id)).toEqual([
      'dps',
      'pdps',
      'damage',
      'aps',
      'crit',
    ]);
    const byHit = createSimilarSearchDraft(
      poe1Weapon,
      contextFor('poe1', { weaponMode: 'damage' }),
    );
    expect(byHit?.weaponMode).toBe('damage');
    expect(byHit?.properties.find((property) => property.enabled)).toMatchObject({
      id: 'damage',
      value: 138,
    });
  });

  it('偏好的比較方式在這把武器上沒有數值時退回自動判斷', () => {
    const draft = createSimilarSearchDraft(poe1Weapon, contextFor('poe1', { weaponMode: 'edps' }));
    expect(draft?.weaponMode).toBe('pdps');
  });

  it('防具帶入物品有的防禦（已含 20 品質）', () => {
    expect(propertiesOf(createSimilarSearchDraft(poe2Chest, contextFor('poe2')))).toEqual([
      ['ar', 253, true, 202],
      ['ev', 234, true, 187],
    ]);
    expect(propertiesOf(createSimilarSearchDraft(poe1Chest, contextFor('poe1')))).toEqual([
      ['ev', 709, true, 567],
    ]);
    expect(createSimilarSearchDraft(poe1Chest, contextFor('poe1'))?.weaponMode).toBeUndefined();
  });

  it('防具的局部防禦詞綴已反映在防禦屬性裡：有對應屬性時預設不帶，其他詞綴照常', () => {
    const chest = {
      ...poe1Chest,
      explicitMods: [
        mod('+60 to Armour', 'explicit.stat_3484657501', 'explicit', 'P1'),
        mod('50% increased Armour and Energy Shield', 'explicit.stat_3321629045', 'explicit', 'P1'),
        mod('+30 to maximum Energy Shield', 'explicit.stat_4052037485', 'explicit', 'P2'),
        mod('+40 to Evasion Rating', 'explicit.stat_53045048', 'explicit', 'P1'),
        mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P1'),
      ],
      extended: { ar: 500, es: 200 },
    };
    const draft = createSimilarSearchDraft(chest, contextFor('poe1'));
    expect(statOf(draft, 'explicit.stat_3484657501')?.role).toBe('ignored');
    expect(statOf(draft, 'explicit.stat_3321629045')?.role).toBe('ignored');
    expect(statOf(draft, 'explicit.stat_4052037485')?.role).toBe('ignored');
    // 物品沒有閃避屬性可比，閃避詞綴仍是參考
    expect(statOf(draft, 'explicit.stat_53045048')?.role).toBe('reference');
    expect(statOf(draft, 'pseudo.pseudo_total_life')?.role).toBe('reference');

    // 沒有任何防禦數值（例如 PoB 物品缺防禦）時照原規則帶入
    const bare = createSimilarSearchDraft({ ...chest, extended: {} }, contextFor('poe1'));
    expect(statOf(bare, 'explicit.stat_3484657501')?.role).toBe('reference');
  });

  describe('不比較 DPS／防禦屬性', () => {
    const INC_PHYS = 'explicit.stat_1509134228';
    const FLAT_PHYS = 'explicit.stat_1940865751';
    const sword = {
      ...poe1Weapon,
      explicitMods: [
        mod('105% increased Physical Damage', INC_PHYS, 'explicit', 'P1'),
        mod('Adds 7 to 14 Physical Damage', FLAT_PHYS, 'explicit', 'P2'),
        mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P1'),
      ],
    };
    const chest = {
      ...poe1Chest,
      explicitMods: [
        mod('+40 to Evasion Rating', 'explicit.stat_53045048', 'explicit', 'P1'),
        mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P1'),
      ],
    };
    const enabledIds = (draft: SimilarSearchDraft | null) =>
      draft?.properties.filter((property) => property.enabled).map((property) => property.id);

    it('武器偏好「不比」：傷害屬性全部不勾，局部傷害詞綴恢復成參考', () => {
      const draft = createSimilarSearchDraft(sword, contextFor('poe1', { weaponMode: 'none' }));
      expect(draft?.propertiesOff).toBe(true);
      expect(draft?.weaponMode).toBe('pdps');
      expect(enabledIds(draft)).toEqual([]);
      expect(statOf(draft, INC_PHYS)?.role).toBe('reference');
      expect(statOf(draft, FLAT_PHYS)?.role).toBe('reference');
    });

    it('切換不比／比較時一起翻轉屬性與局部詞綴，使用者改過的詞綴不動', () => {
      const draft = createSimilarSearchDraft(sword, contextFor('poe1'))!;
      expect(statOf(draft, INC_PHYS)?.role).toBe('ignored');
      const pinned = setStatRole(draft, FLAT_PHYS, 'required');

      const off = setPropertiesOff(pinned, true);
      expect(off.propertiesOff).toBe(true);
      expect(enabledIds(off)).toEqual([]);
      expect(statOf(off, INC_PHYS)?.role).toBe('reference');
      expect(statOf(off, FLAT_PHYS)?.role).toBe('required');

      const back = setWeaponMode(off, 'dps');
      expect(back.propertiesOff).toBeUndefined();
      expect(enabledIds(back)).toEqual(['dps']);
      expect(statOf(back, INC_PHYS)?.role).toBe('ignored');
      expect(statOf(back, FLAT_PHYS)?.role).toBe('required');
      expect(statOf(back, 'pseudo.pseudo_total_life')?.role).toBe('reference');
    });

    it('防具偏好不比較防禦：防禦屬性不勾、局部防禦詞綴恢復參考；切回比較再排除', () => {
      const off = createSimilarSearchDraft(chest, contextFor('poe1', { compareDefences: false }))!;
      expect(off.propertiesOff).toBe(true);
      expect(enabledIds(off)).toEqual([]);
      expect(statOf(off, 'explicit.stat_53045048')?.role).toBe('reference');

      const on = setPropertiesOff(off, false);
      expect(on.propertiesOff).toBeUndefined();
      expect(enabledIds(on)).toEqual(['ev']);
      expect(statOf(on, 'explicit.stat_53045048')?.role).toBe('ignored');
    });

    it('防具切到不比再切回時，還原切換前勾著的防禦屬性', () => {
      const hybrid = { ...chest, extended: { ...(chest.extended ?? {}), ar: 400, ev: 300 } };
      const draft = createSimilarSearchDraft(hybrid, contextFor('poe1'))!;
      expect(enabledIds(draft)).toEqual(['ar', 'ev']);
      const dropped = setPropertyEnabled(draft, 'ar', false);
      const back = setPropertiesOff(setPropertiesOff(dropped, true), false);
      expect(enabledIds(back)).toEqual(['ev']);
      expect(back.enabledBeforeOff).toBeUndefined();
    });

    it('物品上沒有影響 DPS／防禦的局部詞綴時預設為不比，仍可切回比較', () => {
      const casterSword = createSimilarSearchDraft(
        {
          ...sword,
          explicitMods: [
            mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P1'),
            mod(
              '25% increased Critical Strike Chance',
              'explicit.stat_2375316951',
              'explicit',
              'P1',
            ),
          ],
        },
        contextFor('poe1'),
      )!;
      expect(casterSword.propertiesOff).toBe(true);
      expect(enabledIds(casterSword)).toEqual([]);
      expect(enabledIds(setWeaponMode(casterSword, 'pdps'))).toEqual(['pdps']);

      const lifeChest = createSimilarSearchDraft(
        {
          ...chest,
          explicitMods: [mod('+90 to maximum Life', 'explicit.stat_3299347043', 'explicit', 'P1')],
        },
        contextFor('poe1'),
      )!;
      expect(lifeChest.propertiesOff).toBe(true);
      expect(enabledIds(setPropertiesOff(lifeChest, false))).toEqual(['ev']);

      // 有相關局部詞綴（即使階級低、預設不參考）就照常比較
      const lowTier = createSimilarSearchDraft(
        {
          ...chest,
          explicitMods: [mod('+18 to Evasion Rating', 'explicit.stat_53045048', 'explicit', 'P10')],
        },
        contextFor('poe1'),
      );
      expect(lowTier?.propertiesOff).toBeUndefined();
    });

    it('不比時手動勾選該組屬性等同切回比較，局部詞綴改回忽略、只勾這一項', () => {
      const off = setPropertiesOff(createSimilarSearchDraft(sword, contextFor('poe1'))!, true);
      const edps = off.properties.some((property) => property.id === 'edps') ? 'edps' : 'dps';
      const picked = setPropertyEnabled(off, edps, true);
      expect(picked.propertiesOff).toBeUndefined();
      expect(picked.weaponMode).toBe(edps);
      expect(enabledIds(picked)).toEqual([edps]);
      expect(statOf(picked, INC_PHYS)?.role).toBe('ignored');

      const chestOff = createSimilarSearchDraft(
        chest,
        contextFor('poe1', { compareDefences: false }),
      )!;
      const ev = setPropertyEnabled(chestOff, 'ev', true);
      expect(ev.propertiesOff).toBeUndefined();
      expect(enabledIds(ev)).toEqual(['ev']);
      expect(statOf(ev, 'explicit.stat_53045048')?.role).toBe('ignored');

      // 取消勾選或不比時勾選其他屬性照舊
      expect(setPropertyEnabled(ev, 'ev', false).propertiesOff).toBeUndefined();
    });

    it('沒有該組屬性可比時也是不比', () => {
      const bareSword = createSimilarSearchDraft(
        { ...sword, extended: {}, properties: [] },
        contextFor('poe1'),
      )!;
      expect(bareSword.propertiesOff).toBe(true);
      expect(statOf(bareSword, INC_PHYS)?.role).toBe('reference');
      expect(setPropertiesOff(bareSword, false)).toBe(bareSword);
    });

    it('沒有可切換的屬性時不變', () => {
      const ring = createSimilarSearchDraft(
        { ...poe1Chest, icon: iconFor('Rings/Ring1'), extended: {} },
        contextFor('poe1'),
      )!;
      expect(setPropertiesOff(ring, true)).toBe(ring);
    });
  });

  it('切換比較方式、開關屬性與自訂門檻', () => {
    const draft = createSimilarSearchDraft(poe2Weapon, contextFor('poe2'));
    if (!draft) throw new Error('no draft');
    const byTotal = setWeaponMode(draft, 'dps');
    expect(byTotal.weaponMode).toBe('dps');
    expect(byTotal.properties.filter((p) => p.enabled).map((p) => p.id)).toEqual(['dps']);
    expect(
      setWeaponMode(createSimilarSearchDraft(poe1Weapon, contextFor('poe1'))!, 'edps').weaponMode,
    ).toBe('pdps');

    const withSpeed = setPropertyEnabled(byTotal, 'aps', true);
    expect(withSpeed.properties.find((p) => p.id === 'aps')?.enabled).toBe(true);
    const custom = setTolerance(setPropertyThreshold(withSpeed, 'aps', 1.4), 50);
    expect(custom.properties.find((p) => p.id === 'aps')).toMatchObject({
      threshold: 1.4,
      customized: true,
    });
    expect(custom.properties.find((p) => p.id === 'dps')?.threshold).toBe(69);
  });
});
