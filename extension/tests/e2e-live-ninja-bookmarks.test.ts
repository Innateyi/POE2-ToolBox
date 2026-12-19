import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildBookmarkExport,
  encodeSearchId,
  groupByTier,
  matchNinjaMods,
  toNinjaLeagueSlug,
  type MatchedMod,
} from '../e2e/live/ninja-bookmarks';
import { parseTftBookmarkInput } from '../utils/bookmark-transfer-tft';

const STATS = [
  { id: 'explicit.stat_1|1', text: '全部電弧技能+#等級 (+# to Level of all Arc Skills)' },
  {
    id: 'explicit.stat_1|2',
    text: '全部馴服的盟友技能+#等級 (+# to Level of all Tamed Companion Skills)',
  },
  {
    id: 'explicit.stat_1|3',
    text: '全部馴服的盟友技能+#等級 (+# to Level of all Tamed Companion Skills)',
  },
  { id: 'implicit.stat_1|1', text: '+# to Level of all Arc Skills' },
  { id: 'explicit.stat_2', text: '+# to Level of all Spark Skills' },
];

const mod = (label: string, percent: number, ids = [`explicit.${label}`]): MatchedMod => ({
  text: label,
  label,
  percent,
  statIds: ids,
});

describe('matchNinjaMods', () => {
  it('以英文文字比對官方 explicit stat，合併同文字的多個 id', () => {
    const { matched, missing } = matchNinjaMods(
      [
        { text: '# to Level of all Arc Skills', percent: 3 },
        { text: '# to Level of all Tamed Companion Skills', percent: 2.9 },
        { text: '# to Level of all Spark Skills', percent: 2.8 },
        { text: '# to Level of all Unknown Skills', percent: 1 },
      ],
      STATS,
    );
    expect(matched.map((m) => [m.label, m.statIds])).toEqual([
      ['全部電弧技能+#等級', ['explicit.stat_1|1']],
      ['全部馴服的盟友技能+#等級', ['explicit.stat_1|2', 'explicit.stat_1|3']],
      ['+# to Level of all Spark Skills', ['explicit.stat_2']],
    ]);
    expect(missing).toEqual(['# to Level of all Unknown Skills']);
  });
});

describe('groupByTier', () => {
  it('依門檻分級並排除幾乎必出的固定詞綴', () => {
    const tiers = groupByTier(
      [mod('fixed', 100), mod('a', 4), mod('b', 2), mod('c', 0.6), mod('d', 0.1)],
      [2, 0.5],
    );
    expect(tiers.map((tier) => tier.mods.map((m) => m.label))).toEqual([['a', 'b'], ['c']]);
  });
});

describe('buildBookmarkExport', () => {
  it('產生擴充可匯入的書籤，searchId 解碼後是任一詞綴的查詢', () => {
    const output = buildBookmarkExport(
      { name: 'Prism of Belief', type: 'Diamond', label: '信仰棱鏡 鑽石' },
      [mod('a', 3, ['x|1', 'x|2']), mod('b', 1), mod('c', 0.3)],
      { tiers: [2, 0.5], singlesMin: 0.5 },
      '2026-12-16',
    );
    const parsed = parseTftBookmarkInput(JSON.stringify(output));
    expect(parsed.gameVersion).toBe('poe2');
    const root = parsed.folders[0];
    expect(root.name).toBe('信仰棱鏡 鑽石（ninja 2026-12-16）');
    expect(root.bookmarks.map((b) => b.name)).toEqual(['≥2%（1 個任一）', '0.5–2%（1 個任一）']);
    expect(root.folders?.[0].bookmarks.map((b) => b.name)).toEqual(['a（3.00%）', 'b（1.00%）']);

    const query = JSON.parse(
      gunzipSync(Buffer.from(output.folders[0].bookmarks[0].endpoint, 'base64url')).toString(),
    );
    expect(query).toMatchObject({
      name: 'Prism of Belief',
      type: 'Diamond',
      stats: [{ type: 'count', value: { min: 1 }, filters: [{ id: 'x|1' }, { id: 'x|2' }] }],
    });
  });
});

it('encodeSearchId 可還原', () => {
  const id = encodeSearchId({ a: 1 });
  expect(JSON.parse(gunzipSync(Buffer.from(id, 'base64url')).toString())).toEqual({ a: 1 });
});

it('toNinjaLeagueSlug', () => {
  expect(toNinjaLeagueSlug('Conquerors of Wraeclast')).toBe('conquerorsofwraeclast');
  expect(toNinjaLeagueSlug('HC Conquerors of Wraeclast')).toBe('conquerorsofwraeclasthc');
  expect(toNinjaLeagueSlug('HC SSF Conquerors of Wraeclast')).toBe('conquerorsofwraeclasthcssf');
  expect(toNinjaLeagueSlug('Standard')).toBe('standard');
});
