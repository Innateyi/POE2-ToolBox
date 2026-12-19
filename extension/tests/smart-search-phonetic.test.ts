import { describe, expect, it } from 'vitest';
import {
  filterBySmartSearch,
  planSmartSearch,
  smartSearchHighlightRanges,
} from '@/utils/smart-search';
import {
  createPhoneticIndex,
  parsePinyinTable,
  serializePinyinTable,
} from '@/utils/smart-search-phonetic';

/** 手寫的小對照表：讀音與 poexd-data 產出格式相同（不帶聲調、ü 寫成 v） */
const TABLE = parsePinyinTable({
  schemaVersion: 1,
  readings: {
    最: ['zui'],
    大: ['da', 'dai'],
    生: ['sheng'],
    命: ['ming'],
    火: ['huo'],
    焰: ['yan'],
    抗: ['kang'],
    性: ['xing'],
    重: ['zhong', 'chong'],
    擊: ['ji'],
    綠: ['lv', 'lu'],
    色: ['se', 'shai'],
    全: ['quan'],
    局: ['ju'],
    有: ['you'],
    效: ['xiao'],
    物: ['wu'],
    理: ['li'],
    盾: ['dun'],
    月: ['yue'],
    永: ['yong'],
    而: ['er'],
    是: ['shi'],
    雷: ['lei'],
  },
});
const phonetic = createPhoneticIndex(TABLE!);

const LABELS = [
  '+# 最大生命',
  '+#% 火焰抗性',
  '#% 重擊機率',
  '綠色插槽',
  '全局物理傷害',
  '有效護盾',
  '雷擊而是永月',
  '+# to maximum Life',
];

const search = (query: string, labels = LABELS) =>
  filterBySmartSearch(query, labels, (label) => label, { phonetic });

describe('Smart Search Match Tier 4 (pinyin)', () => {
  it('matches full syllables, initials, and both mixed in one query', () => {
    expect(search('zuidashengming')).toEqual(['+# 最大生命']);
    expect(search('zdsm')).toEqual(['+# 最大生命']);
    expect(search('zuidasm')).toEqual(['+# 最大生命']);
    expect(search('hykx')).toEqual(['+#% 火焰抗性']);
  });

  it('accepts zh/ch/sh as one or two letters', () => {
    expect(search('zhongji')).toEqual(['#% 重擊機率']);
    expect(search('zji')).toEqual(['#% 重擊機率']);
    expect(search('zhj')).toEqual(['#% 重擊機率']);
  });

  it('matches a polyphone through any reading, and ü typed as v', () => {
    expect(search('chongji')).toEqual(['#% 重擊機率']);
    expect(search('lvse')).toEqual(['綠色插槽']);
    expect(search('lushai')).toEqual(['綠色插槽']);
  });

  it('needs the typed characters to be consecutive', () => {
    // 最、命 中間隔著大、生
    expect(search('zuiming')).toEqual([]);
  });

  it('ignores spaces in a pinyin query', () => {
    expect(search('zd sm')).toEqual(['+# 最大生命']);
  });

  it('lets English text win, and only runs when Tiers 1–3 find nothing', () => {
    expect(search('life')).toEqual(['+# to maximum Life']);
    expect(planSmartSearch('life', LABELS, { phonetic })?.tier).toBe('contiguous');
    expect(planSmartSearch('zdsm', LABELS, { phonetic })?.tier).toBe('phonetic');
  });

  it('never uses pinyin for queries with Chinese characters or a leading ~', () => {
    expect(search('最d')).toEqual([]);
    expect(search('~zdsm')).toEqual([]);
  });

  it('skips Tier 4 without a table', () => {
    expect(filterBySmartSearch('zdsm', LABELS, (label) => label)).toEqual([]);
    expect(filterBySmartSearch('zdsm', LABELS, (label) => label, { phonetic: null })).toEqual([]);
  });

  it('highlights exactly the matched characters', () => {
    const plan = planSmartSearch('hykx', LABELS, { phonetic });
    expect(smartSearchHighlightRanges(plan, '+#% 火焰抗性')).toEqual([[4, 8]]);
    expect(smartSearchHighlightRanges(plan, '+# 最大生命')).toEqual([]);
  });

  it('skips ASCII wrappers in bilingual labels and keeps repeated searches isolated', () => {
    const bilingual = [
      '(explicit) +# 最大生命 (+# to maximum Life)',
      '(explicit) +#% 火焰抗性 (+#% to Fire Resistance)',
    ];
    expect(search('maxlife', bilingual)).toEqual([]);
    expect(search('zdsm', bilingual)).toEqual(['(explicit) +# 最大生命 (+# to maximum Life)']);
    expect(search('zuidashengming', bilingual)).toEqual([
      '(explicit) +# 最大生命 (+# to maximum Life)',
    ]);
    // 超過字串長度的拼音不會誤中，也不會殘留上一次失敗記憶狀態
    expect(search('zuidashengmingextra', bilingual)).toEqual([]);
    expect(search('hykx', bilingual)).toEqual(['(explicit) +#% 火焰抗性 (+#% to Fire Resistance)']);
  });
});

describe('Smart Search Match Tier 4 (Zhuyin keys on the Dàqiān layout)', () => {
  it('matches full Zhuyin keys with tones, without tones, and the space for the first tone', () => {
    expect(search('yjo4284g/ au/4')).toEqual(['+# 最大生命']);
    expect(search('yjo28g/au/')).toEqual(['+# 最大生命']);
  });

  it('matches the first Zhuyin symbol of each character', () => {
    expect(search('y2ga')).toEqual(['+# 最大生命']);
  });

  it('converts the special pinyin spellings correctly', () => {
    // 全 quan → ㄑㄩㄢ、局 ju → ㄐㄩ、物 wu → ㄨ、理 li → ㄌㄧ
    expect(search('fm0rmjxu')).toEqual(['全局物理傷害']);
    // 有 you → ㄧㄡ、效 xiao → ㄒㄧㄠ、盾 dun → ㄉㄨㄣ（un → uen）
    expect(search('u.vul')).toEqual(['有效護盾']);
    expect(search('2jp')).toEqual(['有效護盾']);
    // 雷 lei → ㄌㄟ、擊 ji → ㄐㄧ、而 er → ㄦ、是 shi → ㄕ（只有聲母）、永 yong → ㄩㄥ、月 yue → ㄩㄝ
    expect(search('xoru-gm/m,')).toEqual(['雷擊而是永月']);
    // 綠 lv → ㄌㄩ、色 se → ㄙㄜ
    expect(search('xmnk')).toEqual(['綠色插槽']);
  });

  it('accepts pinyin and Zhuyin keys for different characters in one query', () => {
    expect(search('zui28shengau/')).toEqual(['+# 最大生命']);
  });
});

describe('pinyin table validation', () => {
  it('rejects unknown schema versions and malformed readings', () => {
    expect(parsePinyinTable({ schemaVersion: 2, readings: {} })).toBeNull();
    expect(parsePinyinTable({ schemaVersion: 1, readings: { 最: ['zuì'] } })).toBeNull();
    expect(parsePinyinTable({ schemaVersion: 1, readings: [] })).toBeNull();
    expect(parsePinyinTable(null)).toBeNull();
  });

  it('round-trips through the JSON sent to the main world', () => {
    expect(parsePinyinTable(JSON.parse(serializePinyinTable(TABLE!)))).toEqual(TABLE);
  });
});
