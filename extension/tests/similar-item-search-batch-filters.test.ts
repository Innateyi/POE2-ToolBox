import { describe, expect, it } from 'vitest';
import {
  batchFilterRows,
  batchFiltersOf,
  buildSimilarSearchQuery,
  setStatLimit,
  setStatRole,
  type SimilarSearchDraft,
} from '@/utils/similar-item-search';
import { chestDraft } from './helpers/similar-search-fixtures';

const LIFE = 'pseudo.pseudo_total_life';
const RES = 'pseudo.pseudo_total_elemental_resistance';
const EVASION_INC = 'explicit.stat_124859000';

const withEvasion = (): SimilarSearchDraft =>
  chestDraft({
    properties: [{ id: 'ev', value: 602, enabled: true, threshold: 481, customized: false }],
  });

describe('batchFiltersOf', () => {
  it('嚴格搜尋：每條詞綴都在 and 群組，帶出屬性篩選', () => {
    const draft = withEvasion();
    const filters = batchFiltersOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body);
    expect(filters.stats.filter((filter) => filter.group === 'and').map((f) => f.id)).toEqual([
      LIFE,
      RES,
      EVASION_INC,
    ]);
    expect(filters.properties.ev).toEqual({ min: 481 });
    expect(filters.countMin).toBeUndefined();
  });

  it('放寬：count 群組的條數與每條軟下限；craft 位置條件另外記錄、不算詞綴', () => {
    const floor = batchFiltersOf(
      buildSimilarSearchQuery(chestDraft(), { phase: 'floor', countMin: 2 }).body,
    );
    expect(floor.countMin).toBe(2);
    expect(floor.stats.find((filter) => filter.id === LIFE)).toEqual({
      id: LIFE,
      group: 'count',
      bound: { min: 70 },
    });

    const craft = batchFiltersOf(
      buildSimilarSearchQuery(chestDraft(), {
        phase: 'craft',
        craft: { statKey: LIFE, affix: 'prefix' },
      }).body,
    );
    expect(craft.craftAffix).toBe('prefix');
    expect(craft.countMin).toBeUndefined();
    expect(craft.stats.some((filter) => filter.id.includes('number_of_'))).toBe(false);
  });

  it('不認得的形狀安全略過', () => {
    expect(batchFiltersOf({})).toEqual({ stats: [], properties: {} });
    expect(batchFiltersOf({ query: { stats: [{ type: 'not', filters: [{ id: 'x' }] }] } })).toEqual(
      { stats: [], properties: {} },
    );
  });
});

describe('batchFilterRows', () => {
  it('嚴格搜尋跟草稿相同；忽略的詞綴不列', () => {
    const draft = setStatRole(withEvasion(), RES, 'ignored');
    const rows = batchFilterRows(
      draft,
      batchFiltersOf(buildSimilarSearchQuery(draft, { phase: 'strict' }).body),
    );
    expect(rows.map((row) => [row.key, row.status])).toEqual([
      [LIFE, 'same'],
      [EVASION_INC, 'same'],
      ['ev', 'same'],
    ]);
  });

  it('放寬批次標成 relaxed 並帶出這一批的數值；使用者上限一起比對', () => {
    const draft = setStatLimit(chestDraft(), LIFE, 120);
    const rows = batchFilterRows(
      draft,
      batchFiltersOf(buildSimilarSearchQuery(draft, { phase: 'floor', countMin: 2 }).body),
    );
    expect(rows[0]).toEqual({
      kind: 'stat',
      key: LIFE,
      status: 'relaxed',
      draft: { min: 80, max: 120 },
      batch: { min: 70, max: 120 },
    });
  });

  it('craft 探測拿掉的詞綴標成 dropped', () => {
    const draft = chestDraft();
    const rows = batchFilterRows(
      draft,
      batchFiltersOf(
        buildSimilarSearchQuery(draft, {
          phase: 'craft',
          craft: { statKey: LIFE, affix: 'prefix' },
        }).body,
      ),
    );
    expect(rows.find((row) => row.key === LIFE)?.status).toBe('dropped');
    expect(rows.find((row) => row.key === RES)?.status).toBe('same');
  });
});
