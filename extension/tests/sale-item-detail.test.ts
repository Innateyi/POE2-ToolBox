import { describe, expect, it } from 'vitest';
import {
  buildItemDetail,
  filterSalesByMods,
  findUniversalStaticModKeys,
  matchesModFilters,
  modPriceSeries,
} from '@/components/market-analytics/sales-workspace/item-detail';
import {
  displayValueOf,
  type SaleMod,
} from '@/components/market-analytics/sales-workspace/mod-comparison';
import { timeTicks } from '@/components/market-analytics/item-detail/detail-format';
import type { ValuedSale } from '@/components/market-analytics/sales-workspace/sales-projections';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-12-01T00:00:00Z');

let seq = 0;
function record(day: number, item: Record<string, unknown> = {}): SaleRecord {
  seq += 1;
  return {
    gameVersion: 'poe1',
    realm: 'international',
    league: 'Keepers',
    account: 'Exile#1234',
    itemId: seq.toString(16).padStart(64, '0'),
    soldAt: START + day * DAY,
    capturedAt: START + day * DAY,
    item: { typeLine: 'Thing', rarity: 'Unique', ...item },
    price: { amount: 1, currency: 'divine' },
  };
}

const mod = (key: string, value?: number, extra: Partial<SaleMod> = {}): SaleMod => ({
  key,
  domain: 'explicit',
  label: key,
  text: key,
  ...(value !== undefined ? { value } : {}),
  ...extra,
});

/** 依序建立售出：每筆是 [第幾天, 售價, 詞綴, 物品欄位] */
function build(rows: Array<[number, number, SaleMod[], Record<string, unknown>?]>) {
  const byRecord = new Map<SaleRecord, SaleMod[]>();
  const sales: ValuedSale[] = rows.map(([day, value, mods, item]) => {
    const r = record(day, item);
    byRecord.set(r, mods);
    return { record: r, value };
  });
  return { sales, modsOf: (r: SaleRecord) => byRecord.get(r) ?? [] };
}

describe('詞綴數值', () => {
  it('用比對器的數值；比對器把 reduced 轉成負數時顯示原本的正數；沒有比對器時取文字數字平均', () => {
    expect(displayValueOf('+40 to maximum Life', 40)).toBe(40);
    expect(displayValueOf('12% reduced Mana Cost', -12)).toBe(12);
    expect(displayValueOf('-5% to Fire Resistance', -5)).toBe(-5);
    expect(displayValueOf('Adds 10 to 20 Fire Damage', undefined)).toBe(15);
    expect(displayValueOf('Cannot be Frozen', undefined)).toBeUndefined();
    // 範圍寫法的連字號不是負號；彼此無關的兩個數字不猜
    expect(displayValueOf('Adds 5-10 Fire Damage', undefined)).toBe(7.5);
    expect(
      displayValueOf('10% chance to gain Onslaught for 4 seconds on Kill', undefined),
    ).toBeUndefined();
  });
});

describe('數值篩選', () => {
  const mods = [mod('life', 90), mod('haste')];
  it('沒有範圍只要有這條詞綴；有範圍時用實際數值，兩端都含', () => {
    expect(matchesModFilters(mods, new Map([['haste', {}]]))).toBe(true);
    expect(matchesModFilters(mods, new Map([['life', { min: 90, max: 95 }]]))).toBe(true);
    expect(matchesModFilters(mods, new Map([['life', { min: 91 }]]))).toBe(false);
    expect(matchesModFilters(mods, new Map([['life', { max: 89 }]]))).toBe(false);
    // 沒有數值的詞綴碰到數值範圍就不符合
    expect(matchesModFilters(mods, new Map([['haste', { min: 1 }]]))).toBe(false);
    expect(matchesModFilters(mods, new Map([['mana', {}]]))).toBe(false);
  });

  it('多條篩選要全部符合', () => {
    const { sales, modsOf } = build([
      [0, 1, [mod('life', 80), mod('res', 30)]],
      [1, 2, [mod('life', 95), mod('res', 30)]],
      [2, 3, [mod('life', 95), mod('res', 45)]],
    ]);
    const filters = new Map([
      ['life', { min: 90 }],
      ['res', { min: 40 }],
    ]);
    expect(filterSalesByMods(sales, modsOf, filters).map((sale) => sale.value)).toEqual([3]);
    expect(filterSalesByMods(sales, modsOf, new Map())).toHaveLength(3);
  });
});

describe('詳細檢視只呈現售出本身', () => {
  it('點只帶售出時間、換算售價與是否符合篩選，不推估行情或溢價', () => {
    const rows: Array<[number, number, SaleMod[]]> = Array.from({ length: 8 }, (_, day) => [
      day,
      2 ** day,
      [mod('life', 80 + day)],
    ]);
    const { sales, modsOf } = build(rows);
    const detail = buildItemDetail(sales, modsOf, new Map());
    expect(Object.keys(detail).sort()).toEqual(['all', 'columns', 'matched', 'mods', 'points']);
    expect(detail.points[3]).toEqual({
      itemId: sales[3].record.itemId,
      soldAt: sales[3].record.soldAt,
      value: 8,
      matches: true,
    });
  });

  it('詞綴數值與售價的散點只放有數值、換算得出售價的售出，依售出時間排序', () => {
    const { sales, modsOf } = build([
      [2, 30, [mod('life', 95)]],
      [0, 10, [mod('life', 80)]],
      [1, 20, [mod('haste')]],
    ]);
    const withUnvalued = [...sales, { record: record(3) }];
    const byRecord = new Map(withUnvalued.map((sale) => [sale.record, modsOf(sale.record)]));
    byRecord.set(withUnvalued[3].record, [mod('life', 99)]);
    const series = modPriceSeries(withUnvalued, (r) => byRecord.get(r) ?? [], 'life');
    expect(series.points).toEqual([
      { itemId: sales[1].record.itemId, x: 80, y: 10 },
      { itemId: sales[0].record.itemId, x: 95, y: 30 },
    ]);
  });

  it('瓦詞不當成表格欄位', () => {
    const gems = mod('gems', undefined, { domain: 'implicit', corruption: true });
    const { sales, modsOf } = build([
      [0, 10, [mod('life', 80)]],
      [1, 30, [mod('life', 90), gems], { corrupted: true }],
      [2, 30, [mod('life', 85), gems], { corrupted: true }],
    ]);
    const detail = buildItemDetail(sales, modsOf, new Map());
    expect(detail.mods.find((entry) => entry.key === 'gems')?.corruption).toBe(true);
    expect(detail.columns).toEqual(['life']);
  });

  it('篩選只影響符合標記與篩選後統計', () => {
    const rows: Array<[number, number, SaleMod[]]> = [80, 90, 85, 95, 82, 88].map((roll, day) => [
      day,
      roll / 10,
      [mod('life', roll)],
    ]);
    const { sales, modsOf } = build(rows);
    const detail = buildItemDetail(sales, modsOf, new Map([['life', { min: 88 }]]));
    expect(detail.all.count).toBe(6);
    expect(detail.matched.count).toBe(3);
    expect(detail.matched.median).toBeCloseTo(9);
    expect(detail.points.map((point) => point.matches)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
  });
});

describe('時間軸刻度', () => {
  it('跨多天時對齊午夜、標不重複的日期；不到兩天時對齊整點', () => {
    const from = new Date(2026, 11, 1, 7, 30).getTime();
    const days = timeTicks(from, from + 10 * DAY);
    expect(days.length).toBeGreaterThan(1);
    expect(days.length).toBeLessThanOrEqual(6);
    for (const tick of days) {
      const date = new Date(tick.value);
      expect([date.getHours(), date.getMinutes()]).toEqual([0, 0]);
    }
    expect(new Set(days.map((tick) => tick.label)).size).toBe(days.length);

    const hours = timeTicks(from, from + 18 * 60 * 60 * 1000);
    expect(hours.length).toBeGreaterThan(1);
    expect(hours.every((tick) => new Date(tick.value).getMinutes() === 0)).toBe(true);
    expect(new Set(hours.map((tick) => tick.label)).size).toBe(hours.length);
  });
});

describe('findUniversalStaticModKeys', () => {
  it('omits unvalued non-corrupted mods whose text is identical across every sale', () => {
    const mods = [
      { key: 'static-flavor', count: 3, valued: 0, corruption: false },
      { key: 'corrupted-implicit', count: 3, valued: 0, corruption: true },
      { key: 'valued-mod', count: 3, valued: 3, corruption: false },
      { key: 'varying-unvalued', count: 3, valued: 0, corruption: false },
    ];
    const rows = [
      {
        mods: [
          { key: 'static-flavor', text: 'Grants Level 20 Aspect of the Spider' },
          { key: 'corrupted-implicit', text: 'Corrupted Blood cannot be inflicted on you' },
          { key: 'valued-mod', text: '+80 to maximum Energy Shield' },
          { key: 'varying-unvalued', text: 'Adds 10 to 20 Fire Damage' },
        ],
      },
      {
        mods: [
          { key: 'static-flavor', text: 'Grants Level 20 Aspect of the Spider' },
          { key: 'corrupted-implicit', text: 'Corrupted Blood cannot be inflicted on you' },
          { key: 'valued-mod', text: '+90 to maximum Energy Shield' },
          { key: 'varying-unvalued', text: 'Adds 12 to 24 Fire Damage' },
        ],
      },
      {
        mods: [
          { key: 'static-flavor', text: 'Grants Level 20 Aspect of the Spider' },
          { key: 'corrupted-implicit', text: 'Corrupted Blood cannot be inflicted on you' },
          { key: 'valued-mod', text: '+95 to maximum Energy Shield' },
          { key: 'varying-unvalued', text: 'Adds 15 to 30 Fire Damage' },
        ],
      },
    ];
    const omitted = findUniversalStaticModKeys(mods, rows, 3);
    expect([...omitted]).toEqual(['static-flavor']);
  });

  it('returns an empty set when there is only one sale', () => {
    const omitted = findUniversalStaticModKeys(
      [{ key: 'static-flavor', count: 1, valued: 0 }],
      [{ mods: [{ key: 'static-flavor', text: 'Static text' }] }],
      1,
    );
    expect(omitted.size).toBe(0);
  });
});
