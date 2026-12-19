import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { resetI18nStateForTests } from '@/utils/i18n';
import { createSaleModAnalyzer } from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import {
  DAY,
  NOW,
  readPublicJson,
  resetSaleSeq,
  sale,
  setup,
  utcDayKey,
  watchersEye,
} from './helpers/sales-workspace-fixtures';

beforeEach(() => {
  resetSaleSeq();
  resetI18nStateForTests('en');
});

describe('SalesAnalyticsWorkspace KPIs', () => {
  it('widens the default range to all time when the ledger has no sale inside it', async () => {
    const { workspace } = await setup([sale({ daysAgo: 200 }), sale({ daysAgo: 260 })]);

    expect(workspace.rangePreset.value).toBe('all');
    expect(workspace.kpis.value.count).toBe(2);
  });

  it('keeps a range the user picked even when it is empty', async () => {
    const { workspace } = await setup([sale({ daysAgo: 200 })]);
    workspace.setRangePreset('7d');
    await workspace.refreshPartitions();

    expect(workspace.rangePreset.value).toBe('7d');
  });

  it('summarises revenue with median and average within the selected date range', async () => {
    const { workspace } = await setup([
      sale({ amount: 1 }),
      sale({ amount: 3 }),
      sale({ amount: 20 }),
      sale({ amount: 400, currency: 'chaos', daysAgo: 2 }),
      sale({ amount: 50, daysAgo: 45 }),
    ]);

    expect(workspace.kpis.value).toMatchObject({
      count: 4,
      total: 26,
      median: 2.5,
      average: 6.5,
      excluded: 0,
    });
    expect(workspace.kpis.value.highest?.value).toBe(20);

    workspace.setRangePreset('all');
    expect(workspace.kpis.value).toMatchObject({ count: 5, total: 76 });
  });

  it('leaves sales without a sale-time rate unconverted instead of guessing a rate', async () => {
    const { workspace } = await setup([
      sale({ amount: 200, currency: 'chaos' }),
      sale({ amount: 300, currency: 'chaos', valuation: null }),
    ]);

    // 200c/div：只換算有成交時匯率的那筆，另一筆只算進實收通貨
    expect(workspace.kpis.value.total).toBeCloseTo(1);
    expect(workspace.kpis.value.excluded).toBe(1);
    expect(workspace.kpis.value.perCurrency).toEqual([
      { currency: 'chaos', amount: 500, count: 2 },
    ]);
  });

  it('falls back to per-currency totals and reports excluded sales without any rate', async () => {
    const { workspace } = await setup([
      sale({ realm: 'tencent', amount: 2, valuation: null }),
      sale({ realm: 'tencent', amount: 150, currency: 'chaos', valuation: null }),
      sale({ realm: 'tencent', amount: 1, valuation: null }),
    ]);

    expect(workspace.kpis.value).toMatchObject({ count: 3, excluded: 3 });
    expect(workspace.kpis.value.total).toBeUndefined();
    expect(workspace.kpis.value.perCurrency).toEqual([
      { currency: 'chaos', amount: 150, count: 1 },
      { currency: 'divine', amount: 3, count: 2 },
    ]);
  });

  it('lists the currencies actually received next to the converted total, largest first', async () => {
    const { workspace } = await setup([
      sale({ amount: 2 }),
      sale({ amount: 300, currency: 'chaos' }),
      sale({ amount: 1 }),
      sale({ amount: 50, currency: 'exalted', valuation: null }),
    ]);

    // 200c/div：300c = 1.5 div；崇高石沒有匯率，不給換算值
    expect(workspace.kpis.value.total).toBeCloseTo(4.5);
    expect(workspace.kpis.value.perCurrency).toEqual([
      { currency: 'divine', amount: 3, count: 2, value: 3 },
      { currency: 'chaos', amount: 300, count: 1, value: 1.5 },
      { currency: 'exalted', amount: 50, count: 1 },
    ]);
    expect(workspace.canConvert.value).toBe(true);
  });

  it('reports that nothing can be converted when no sale has a rate', async () => {
    const { workspace } = await setup([sale({ realm: 'tencent', amount: 2, valuation: null })]);
    expect(workspace.canConvert.value).toBe(false);
  });

  it('judges conversion by the selected range, so charts and KPIs agree', async () => {
    const { workspace } = await setup([
      sale({ daysAgo: 1 }),
      sale({ daysAgo: 20, valuation: null }),
    ]);
    expect(workspace.canConvert.value).toBe(true);
    // 範圍內只剩沒有成交時匯率的舊售出：KPI 沒有換算值，圖表與表格也不該顯示
    workspace.setCustomRange({ from: NOW - 25 * DAY, to: NOW - 10 * DAY });
    expect(workspace.kpis.value.total).toBeUndefined();
    expect(workspace.canConvert.value).toBe(false);
  });
});

describe('SalesAnalyticsWorkspace trend', () => {
  it('groups by week when the sales span more than 90 days, unless the user picked a granularity', async () => {
    const { workspace } = await setup([sale({ daysAgo: 1 }), sale({ daysAgo: 120 })]);
    workspace.setRangePreset('all');

    expect(workspace.granularity.value).toBe('week');
    workspace.setGranularity('day');
    expect(workspace.granularity.value).toBe('day');
  });

  it('keeps daily buckets for a short span', async () => {
    const { workspace } = await setup([sale({ daysAgo: 1 }), sale({ daysAgo: 20 })]);

    expect(workspace.granularity.value).toBe('day');
  });

  it('buckets revenue and volume by day, filling empty days, and filters the table by a clicked day', async () => {
    const { workspace } = await setup([
      sale({ daysAgo: 1, amount: 2 }),
      sale({ daysAgo: 1, amount: 3 }),
      sale({ daysAgo: 3, amount: 1 }),
    ]);

    const divine = (amount: number, count: number) => [
      { currency: 'divine', amount, count, value: amount },
    ];
    expect(workspace.trend.value).toEqual([
      { key: '2026-12-07', count: 1, revenue: 1, excluded: 0, perCurrency: divine(1, 1) },
      { key: '2026-12-08', count: 0, revenue: 0, excluded: 0, perCurrency: [] },
      { key: '2026-12-09', count: 2, revenue: 5, excluded: 0, perCurrency: divine(5, 2) },
    ]);

    workspace.toggleDay('2026-12-09');
    expect(workspace.tableRows.value).toHaveLength(2);
    workspace.toggleDay('2026-12-09');
    expect(workspace.tableRows.value).toHaveLength(3);
  });

  it('groups weekly from Monday', async () => {
    const { workspace } = await setup([
      sale({ daysAgo: 1 }),
      sale({ daysAgo: 3 }),
      sale({ daysAgo: 8 }),
    ]);
    workspace.setGranularity('week');
    expect(workspace.trend.value.map((bucket) => [bucket.key, bucket.count])).toEqual([
      ['2026-11-30', 1],
      ['2026-12-07', 2],
    ]);
  });
});

describe('SalesAnalyticsWorkspace ranking and mod comparison', () => {
  const eyeSales = () => [
    sale({ amount: 10, item: watchersEye(['Discipline: 12% of Damage taken Recouped as Mana']) }),
    sale({ amount: 30, item: watchersEye(['Discipline: +40 to maximum Energy Shield']) }),
    sale({
      amount: 50,
      item: watchersEye([
        'Discipline: +38 to maximum Energy Shield',
        'Haste: 10% chance to gain Onslaught',
      ]),
    }),
    sale({ amount: 2 }),
    sale({
      amount: 4,
      item: { name: '', typeLine: 'Ruby Ring', baseType: 'Ruby Ring', rarity: 'Rare' },
    }),
  ];

  it('ranks uniques and base types by revenue and filters by kind', async () => {
    const { workspace } = await setup(eyeSales());

    expect(
      workspace.ranking.value.map((row) => [row.name, row.count, row.revenue, row.median]),
    ).toEqual([
      ["Watcher's Eye", 3, 90, 30],
      ['Ruby Ring', 1, 4, 4],
      ['Amethyst Ring', 1, 2, 2],
    ]);
    expect(workspace.hasMixedKinds.value).toBe(true);
    workspace.rankingKind.value = 'base';
    expect(workspace.ranking.value.map((row) => row.name)).toEqual(['Ruby Ring', 'Amethyst Ring']);
  });

  it('ignores the ranking kind when every item is the same kind', async () => {
    const { workspace } = await setup([sale({ amount: 2 }), sale({ amount: 3 })]);
    workspace.rankingKind.value = 'unique';
    expect(workspace.hasMixedKinds.value).toBe(false);
    expect(workspace.ranking.value.map((row) => row.name)).toEqual(['Amethyst Ring']);
  });

  it('shows official item art in the ranking and ignores art from other hosts', async () => {
    const { workspace } = await setup([
      sale({ item: { typeLine: 'Ruby Ring', icon: 'https://evil.example/ruby.png' } }),
      sale({ item: { typeLine: 'Ruby Ring', icon: 'https://web.poecdn.com/gen/image/ruby.png' } }),
    ]);
    expect(workspace.ranking.value[0]?.icon).toBe('https://web.poecdn.com/gen/image/ruby.png');
    expect(workspace.ranking.value[0]?.rarity).toBeUndefined();
  });

  it('assigns fixed rarity colours in the ranking for uniques, gems, currency and divination cards', async () => {
    const { workspace } = await setup([
      sale({ amount: 5, item: watchersEye([]) }),
      sale({ amount: 3, item: { typeLine: 'Awakened Multistrike', frameType: 4 } }),
      sale({ amount: 2, item: { typeLine: 'The Doctor', frameType: 6 } }),
      sale({ amount: 1, item: { typeLine: 'Ruby Ring', frameType: 2 } }),
    ]);
    expect(workspace.ranking.value.map((row) => [row.name, row.rarity])).toEqual([
      ["Watcher's Eye", 'unique'],
      ['Awakened Multistrike', 'gem'],
      ['The Doctor', 'divination'],
      ['Ruby Ring', undefined],
    ]);
  });

  it('opens a detail view for one unique with its mods, observed value ranges and table columns', async () => {
    const { workspace } = await setup(eyeSales());
    workspace.selectTarget(workspace.ranking.value[0].key);

    const detail = workspace.itemDetail.value;
    expect(detail.all).toMatchObject({ count: 3, min: 10, median: 30, max: 50 });
    expect(detail.mods[0]).toMatchObject({
      label: '#% to maximum Energy Shield',
      count: 3,
      valued: 3,
      min: 5,
      max: 5,
    });
    const discipline = detail.mods.find(
      (mod) => mod.label === 'Discipline: # to maximum Energy Shield',
    )!;
    expect(discipline).toMatchObject({ count: 2, valued: 2, min: 38, max: 40 });
    expect(detail.columns).toEqual([detail.mods[0].key, discipline.key]);
    expect(workspace.detailRows.value.map((row) => row.value)).toEqual([10, 30, 50]);
  });

  it('filters the detail by actual mod values and exports only the matching sales', async () => {
    const { workspace, effects } = await setup(eyeSales());
    workspace.selectTarget(workspace.ranking.value[0].key);
    const discipline = workspace.itemDetail.value.mods.find(
      (mod) => mod.label === 'Discipline: # to maximum Energy Shield',
    )!;

    workspace.setModFilter(discipline.key, { min: 39 });
    expect(workspace.itemDetail.value.matched).toMatchObject({ count: 1, median: 30 });
    expect(workspace.itemDetail.value.points.map((point) => point.matches)).toEqual([
      false,
      true,
      false,
    ]);
    expect(workspace.detailRows.value.map((row) => row.value)).toEqual([30]);

    workspace.exportCsv();
    const lines = effects.downloads[0].content.replace('\uFEFF', '').split('\r\n');
    expect(lines.filter((line) => line.length > 0)).toHaveLength(2);

    workspace.setModFilter(discipline.key, {});
    expect(workspace.detailRows.value.map((row) => row.value)).toEqual([30, 50]);
    workspace.clearModFilters();
    expect(workspace.detailRows.value).toHaveLength(3);
  });

  it('opens the detail view of the item a sale row belongs to', async () => {
    const { workspace } = await setup(eyeSales());
    const eye = workspace.tableRows.value.find((entry) => entry.name.includes("Watcher's Eye"))!;
    workspace.openSale(eye.record);
    expect(workspace.target.value?.kind).toBe('unique');
    expect(workspace.modFilters.value.size).toBe(0);
    expect(workspace.detailRows.value).toHaveLength(3);
    // 物品卡可以顯示這件物品的每一筆售出，並帶著詞綴
    expect(workspace.detailSales.value).toHaveLength(3);
    expect(workspace.detailSales.value[0].mods.length).toBeGreaterThan(0);

    // 已在看同一件物品時不重設篩選
    const discipline = workspace.itemDetail.value.mods.find((mod) =>
      mod.label.startsWith('Discipline: # to maximum'),
    )!;
    workspace.setModFilter(discipline.key, {});
    workspace.openSale(eye.record);
    expect(workspace.modFilters.value.size).toBe(1);

    // 換到另一件物品時清掉舊的篩選
    const rubyRecord = workspace.records.value.find(
      (record) => record.item.typeLine === 'Ruby Ring',
    )!;
    workspace.openSale(rubyRecord);
    expect(workspace.target.value?.name).toBe('Ruby Ring');
    expect(workspace.modFilters.value.size).toBe(0);
  });

  it('charts the focused mod as actual price against its value, without any trend or baseline', async () => {
    const rolls = [80, 95, 85, 90];
    const prices = [1, 2.4, 2.6, 4.4];
    const { workspace } = await setup(
      rolls.map((roll, index) =>
        sale({
          amount: prices[index],
          daysAgo: 8 - index,
          item: watchersEye([`Discipline: +${roll} to maximum Energy Shield`]),
        }),
      ),
    );
    workspace.selectTarget(workspace.ranking.value[0].key);
    const discipline = workspace.itemDetail.value.mods.find(
      (mod) => mod.label === 'Discipline: # to maximum Energy Shield',
    )!;
    workspace.focusOn(discipline.key);

    expect(workspace.focusSeries.value.points.map(({ x, y }) => [x, y])).toEqual(
      rolls.map((roll, index) => [roll, prices[index]]),
    );
    expect(Object.keys(workspace.focusSeries.value)).toEqual(['points']);
    expect(workspace.focusValues.value.size).toBe(4);
  });

  it('applies the clicked trend day to the detail and exports from the detail only while it shows', async () => {
    const { workspace, effects } = await setup([
      sale({ amount: 10, daysAgo: 1, item: watchersEye(['Haste: 10% chance to gain Onslaught']) }),
      sale({ amount: 20, daysAgo: 1, item: watchersEye([]) }),
      sale({ amount: 30, daysAgo: 3, item: watchersEye([]) }),
      sale({ amount: 5, daysAgo: 20, item: watchersEye([]) }),
      sale({ amount: 2, daysAgo: 1 }),
    ]);
    workspace.selectTarget(workspace.ranking.value[0].key);
    workspace.toggleDay('2026-12-09');
    expect(workspace.detailRows.value.map((row) => row.value)).toEqual([10, 20]);
    expect(workspace.itemDetail.value.all.count).toBe(4);
    expect(workspace.itemDetail.value.matched.count).toBe(2);
  });

  it('exports the sales table once the selected item has no sales in the new range', async () => {
    const { workspace, effects } = await setup([
      sale({ amount: 30, daysAgo: 3, item: watchersEye([]) }),
      sale({ amount: 2, daysAgo: 1 }),
    ]);
    workspace.selectTarget(workspace.ranking.value.find((row) => row.kind === 'unique')!.key);
    workspace.setCustomRange({ from: NOW - 2 * DAY, to: NOW });
    expect(workspace.target.value).toBeUndefined();

    workspace.exportCsv();
    const lines = effects.downloads[0].content.split('\r\n').filter((line) => line.length > 0);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('Amethyst Ring');
  });

  it('ignores a mod filter while no sale in the current range has that mod', async () => {
    const { workspace } = await setup([
      sale({ amount: 10, daysAgo: 1, item: watchersEye([]) }),
      sale({ amount: 30, daysAgo: 10, item: watchersEye(['Haste: 10% chance to gain Onslaught']) }),
    ]);
    workspace.selectTarget(workspace.ranking.value[0].key);
    const haste = workspace.itemDetail.value.mods.find((mod) => mod.label.startsWith('Haste'))!;
    workspace.setModFilter(haste.key, {});
    expect(workspace.detailRows.value).toHaveLength(1);

    workspace.setRangePreset('7d');
    expect(workspace.modFilters.value.size).toBe(0);
    expect(workspace.detailRows.value).toHaveLength(1);
    // 換回有這條詞綴的範圍時，原本的篩選又看得到、也照常套用
    workspace.setRangePreset('30d');
    expect(workspace.modFilters.value.size).toBe(1);
    expect(workspace.detailRows.value).toHaveLength(1);
  });

  it('falls back to a mod whose values vary when the picked mod has no number', async () => {
    const rolls = [80, 95, 85, 90, 82, 99, 88, 93];
    const prices = [1, 2.4, 2.6, 4.4, 4.2, 7.2, 6.6, 8.6];
    const { workspace } = await setup(
      rolls.map((roll, index) =>
        sale({
          amount: prices[index],
          daysAgo: 8 - index,
          item: watchersEye([`Discipline: +${roll} to maximum Energy Shield`, 'Cannot be Frozen']),
        }),
      ),
    );
    workspace.selectTarget(workspace.ranking.value[0].key);
    const frozen = workspace.detailSales.value[0].mods.find(
      (mod) => mod.label === 'Cannot be Frozen',
    )!;
    workspace.focusOn(frozen.key);
    expect(workspace.focusMod.value).not.toBe(frozen.key);
    expect(workspace.focusMod.value).toBe(
      workspace.itemDetail.value.mods.find((mod) => mod.label.startsWith('Discipline'))!.key,
    );
  });

  it('jumps to a sale hidden by a mod filter by clearing the filter', async () => {
    const { workspace } = await setup(eyeSales());
    workspace.selectTarget(workspace.ranking.value[0].key);
    const discipline = workspace.itemDetail.value.mods.find(
      (mod) => mod.label === 'Discipline: # to maximum Energy Shield',
    )!;
    workspace.setModFilter(discipline.key, { min: 39 });
    const hidden = workspace.itemDetail.value.points.find((point) => !point.matches)!;

    workspace.jumpToSale(hidden.itemId);

    expect(workspace.modFilters.value.size).toBe(0);
    expect(workspace.target.value?.kind).toBe('unique');
    expect(workspace.highlightedItemId.value).toBe(hidden.itemId);
  });
});

describe('SalesAnalyticsWorkspace table and actions', () => {
  it('narrows the detail rows to the selected item and filters the table by text and currency', async () => {
    const { workspace } = await setup([
      sale({ item: watchersEye([]) }),
      sale({ currency: 'chaos', amount: 100 }),
      sale({
        item: {
          name: '',
          typeLine: 'Ruby Ring',
          baseType: 'Ruby Ring',
          explicitMods: ['+30 to Strength'],
        },
      }),
    ]);
    workspace.selectTarget(workspace.ranking.value.find((row) => row.kind === 'unique')!.key);
    expect(workspace.detailRows.value).toHaveLength(1);

    workspace.clearComparison();
    expect(workspace.target.value).toBeUndefined();
    expect(workspace.tableRows.value).toHaveLength(3);
    workspace.query.value = 'strength';
    expect(workspace.tableRows.value.map((row) => row.name)).toEqual(['Ruby Ring']);
    workspace.query.value = '';
    workspace.currency.value = 'chaos';
    expect(workspace.tableRows.value.map((row) => row.name)).toEqual(['Amethyst Ring']);
  });

  it('exports the filtered table as CSV with spreadsheet-safe cells', async () => {
    const { workspace, effects } = await setup([
      sale({
        amount: 2,
        item: { name: '=cmd', typeLine: 'Amethyst Ring', explicitMods: ['+1 to "x", y'] },
      }),
    ]);

    workspace.exportCsv();

    const [download] = effects.downloads;
    expect(download.filename).toBe('poexd-sales-Keepers-2026-12-10.csv');
    const [header, row] = download.content.replace('﻿', '').split('\r\n');
    expect(header).toBe(
      'soldAt,league,account,name,baseType,amount,currency,valueDivine,itemId,mods',
    );
    expect(row).toContain(`'=cmd Amethyst Ring`);
    // 以 + 開頭的詞綴也加上 ' 前綴，避免試算表當成公式
    expect(row).toContain(`"'+1 to ""x"", y"`);
    expect(row).toContain(',2,divine,2,');
  });

  it('jumps to the highest sale by clearing filters that hide it', async () => {
    const { workspace } = await setup([
      sale({ amount: 9, daysAgo: 1 }),
      sale({ amount: 1, daysAgo: 2 }),
    ]);
    workspace.toggleDay('2026-12-08');
    workspace.jumpToSale(workspace.kpis.value.highest!.record.itemId);
    expect(workspace.selectedDay.value).toBeNull();
    expect(workspace.highlightedItemId.value).toBe(workspace.kpis.value.highest!.record.itemId);
  });
});

describe('SalesAnalyticsWorkspace display translation', () => {
  it('shows official translations from the analyzer while grouping and search still use the original text', async () => {
    const item = { ...watchersEye([]), explicitMods: ['5% increased maximum Energy Shield'] };
    const records = [sale({ item }), sale({ item })];
    const fake = createFakeSalesHost(records, { now: NOW });
    const workspace = createSalesAnalyticsWorkspace(fake.host, {
      dayKey: utcDayKey,
      analyzer: createSaleModAnalyzer(readPublicJson),
      displayLocale: () => 'zh-TW',
    });
    await workspace.start();

    expect(workspace.ranking.value).toHaveLength(1);
    expect(workspace.ranking.value[0].name).toBe('看守之眼');
    expect(workspace.tableRows.value[0].name).toBe('看守之眼 三相珠寶');

    workspace.query.value = "watcher's";
    expect(workspace.tableRows.value).toHaveLength(2);
    workspace.query.value = '能量護盾';
    expect(workspace.tableRows.value).toHaveLength(2);

    workspace.selectTarget(workspace.ranking.value[0].key);
    expect(workspace.detailSales.value[0].mods[0]).toMatchObject({
      key: 'explicit:stat_2482852589',
      text: '增加 5% 最大能量護盾',
    });
  });
});
