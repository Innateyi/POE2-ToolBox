import { describe, expect, it } from 'vitest';
import poe1Stats from '@/public/json/poe1/locales/en/trade-stats.json';
import poe2Stats from '@/public/json/poe2/locales/en/trade-stats.json';
import {
  createSimilarSearchDraft,
  draftKeysOfStatId,
  resetStatThreshold,
  setStatThreshold,
  setTolerance,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';

const statsOf = { poe1: poe1Stats.stats, poe2: poe2Stats.stats } as const;

function englishStatTextOf(version: PoeVersion) {
  const stats = statsOf[version] as Record<string, string | string[]>;
  return (statId: string): string | undefined => {
    const text = stats[statId];
    return Array.isArray(text) ? text[0] : text;
  };
}

const iconFor = (path: string): string =>
  `https://web.poecdn.com/gen/image/${Buffer.from(
    JSON.stringify([25, 14, { f: `2DItems/${path}`, w: 1, h: 1, scale: 1 }]),
  ).toString('base64')}/x/icon.png`;

interface Line {
  text: string;
  hash: string;
  tier?: string;
}

function mod(line: Line, domain: 'explicit' | 'implicit') {
  return {
    description: line.text,
    domain,
    hash: `stat.${domain}.${line.hash}`,
    mods: [{ name: 'X', tier: line.tier ?? 'P1', magnitudes: [] }],
  };
}

function ring(explicit: Line[], implicit: Line[] = []) {
  return {
    id: 'ring',
    icon: iconFor('Rings/Ring1'),
    rarity: 'Rare',
    frameType: 2,
    baseType: 'Two-Stone Ring',
    identified: true,
    explicitMods: explicit.map((line) => mod(line, 'explicit')),
    ...(implicit.length > 0 ? { implicitMods: implicit.map((line) => mod(line, 'implicit')) } : {}),
    extended: {},
  };
}

function draftOf(item: Record<string, unknown>, version: PoeVersion = 'poe1') {
  const draft = createSimilarSearchDraft(item, {
    version,
    englishStatText: englishStatTextOf(version),
  });
  if (!draft) throw new Error('expected a draft');
  return draft;
}

const statOf = (draft: SimilarSearchDraft, key: string) =>
  draft.stats.find((stat) => stat.key === key);

describe('Similar Search Draft：擴充的 pseudo 合併', () => {
  it('`+to all Attributes` 只對到一條 pseudo_total_all_attributes，不拆成三條屬性', () => {
    const draft = draftOf(ring([{ text: '+12 to all Attributes', hash: 'stat_1379411836' }]));
    expect(draft.stats.map((stat) => stat.key)).toEqual(['pseudo.pseudo_total_all_attributes']);
    expect(statOf(draft, 'pseudo.pseudo_total_all_attributes')).toMatchObject({
      value: 12,
      pseudo: true,
    });
  });

  it('PoE 1 的魔力、護盾、移動速度與攻擊類總和合併成官方 pseudo，隱性與顯性相加', () => {
    const draft = draftOf(
      ring(
        [
          { text: '+40 to maximum Mana', hash: 'stat_1050105434' },
          { text: '+30 to maximum Energy Shield', hash: 'stat_3489782002' },
          { text: '8% increased maximum Energy Shield', hash: 'stat_2482852589' },
          { text: '10% increased Movement Speed', hash: 'stat_2250533757' },
          { text: '7% increased Attack Speed', hash: 'stat_681332047' },
          { text: '9% increased Cast Speed', hash: 'stat_2891184298' },
          { text: '25% increased Global Critical Strike Chance', hash: 'stat_587431675' },
          { text: '30% increased Spell Critical Strike Chance', hash: 'stat_737908626' },
          { text: '+20% to Global Critical Strike Multiplier', hash: 'stat_3556824919' },
          { text: '18% increased Spell Damage', hash: 'stat_2974417149' },
          {
            text: '22% increased Elemental Damage with Attack Skills',
            hash: 'stat_387439868',
          },
          { text: '15% increased Rarity of Items found', hash: 'stat_3917489142' },
        ],
        [{ text: '+20 to maximum Mana', hash: 'stat_1050105434' }],
      ),
    );
    expect(Object.fromEntries(draft.stats.map((stat) => [stat.key, stat.value]))).toEqual({
      'pseudo.pseudo_total_mana': 60,
      'pseudo.pseudo_total_energy_shield': 30,
      'pseudo.pseudo_increased_energy_shield': 8,
      'pseudo.pseudo_increased_movement_speed': 10,
      'pseudo.pseudo_total_attack_speed': 7,
      'pseudo.pseudo_total_cast_speed': 9,
      'pseudo.pseudo_global_critical_strike_chance': 25,
      'pseudo.pseudo_critical_strike_chance_for_spells': 30,
      'pseudo.pseudo_global_critical_strike_multiplier': 20,
      'pseudo.pseudo_increased_spell_damage': 18,
      'pseudo.pseudo_increased_elemental_damage_with_attack_skills': 22,
      'pseudo.pseudo_increased_rarity': 15,
    });
  });

  it('PoE 2 只合併該版本官方有的 pseudo（魔力、護盾、移動速度、全屬性），其他維持 explicit', () => {
    const draft = draftOf(
      ring([
        { text: '+40 to maximum Mana', hash: 'stat_1050105434' },
        { text: '10% increased Movement Speed', hash: 'stat_2250533757' },
        { text: '+8 to all Attributes', hash: 'stat_1379411836' },
        { text: '18% increased Spell Damage', hash: 'stat_2974417149' },
      ]),
      'poe2',
    );
    expect(draft.stats.map((stat) => stat.key)).toEqual([
      'pseudo.pseudo_total_mana',
      'pseudo.pseudo_increased_movement_speed',
      'pseudo.pseudo_total_all_attributes',
      'explicit.stat_2974417149',
    ]);
  });

  it('結果列的詞綴行依遊戲版本對到同一組 pseudo 鍵', () => {
    const text = englishStatTextOf('poe1');
    expect(draftKeysOfStatId('explicit.stat_1379411836', text, 'poe1')).toEqual([
      'pseudo.pseudo_total_all_attributes',
    ]);
    expect(draftKeysOfStatId('crafted.stat_2974417149', text, 'poe1')).toEqual([
      'pseudo.pseudo_increased_spell_damage',
    ]);
    expect(
      draftKeysOfStatId('explicit.stat_2974417149', englishStatTextOf('poe2'), 'poe2'),
    ).toEqual(['explicit.stat_2974417149']);
  });
});

describe('Similar Search Draft：小的離散整數保留原值', () => {
  const gemDraft = () =>
    draftOf(
      ring([
        { text: '+2 to Level of all Minion Skill Gems', hash: 'stat_2162097452' },
        { text: '+1 to Level of Socketed Support Gems', hash: 'stat_4154259475' },
        { text: '+50 to maximum Life', hash: 'stat_3299347043' },
      ]),
    );

  it('1..5 的整數在預設容忍度下維持原值，其他數值照常套用容忍度', () => {
    const draft = gemDraft();
    expect(statOf(draft, 'explicit.stat_2162097452')?.threshold).toBe(2);
    expect(statOf(draft, 'explicit.stat_4154259475')?.threshold).toBe(1);
    expect(statOf(draft, 'pseudo.pseudo_total_life')?.threshold).toBe(40);
  });

  it('調整容忍度與還原門檻時仍保留原值；使用者手動改門檻則照改', () => {
    const lowered = setTolerance(gemDraft(), 50);
    expect(statOf(lowered, 'explicit.stat_2162097452')?.threshold).toBe(2);
    expect(statOf(lowered, 'pseudo.pseudo_total_life')?.threshold).toBe(25);

    const edited = setStatThreshold(lowered, 'explicit.stat_2162097452', 1);
    expect(statOf(edited, 'explicit.stat_2162097452')).toMatchObject({
      threshold: 1,
      customized: true,
    });
    const reset = resetStatThreshold(edited, 'explicit.stat_2162097452');
    expect(statOf(reset, 'explicit.stat_2162097452')?.threshold).toBe(2);
  });
});
