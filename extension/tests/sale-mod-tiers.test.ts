import { beforeEach, describe, expect, it } from 'vitest';
import { readPublicJson } from './helpers/sales-workspace-fixtures';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import { buildItemDetail } from '@/components/market-analytics/sales-workspace/item-detail';
import type { SaleMod } from '@/components/market-analytics/sales-workspace/mod-comparison';
import {
  createSaleModAnalyzer,
  fallbackSaleModAnalysis,
} from '@/components/market-analytics/sales-workspace/sale-mod-analyzer';
import type { ValuedSale } from '@/components/market-analytics/sales-workspace/sales-projections';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { resetI18nStateForTests } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

const loadJson = readPublicJson;

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

/** 官方 icon 網址：`/gen/image/<base64url([w, h, { f: '2DItems/…' }])>/` */
const iconOf = (art: string) => {
  const segment = btoa(JSON.stringify([25, 14, { f: `2DItems/${art}` }]))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `https://web.poecdn.com/gen/image/${segment}/abc/Item.png`;
};

const HELMET_ICON = iconOf('Armours/Helmets/HelmetStr1');

let seq = 0;
function sale(
  item: Record<string, unknown>,
  amount: number,
  realm: SaleRecord['realm'] = 'international',
): SaleRecord {
  seq += 1;
  const soldAt = NOW - DAY;
  return {
    gameVersion: 'poe1',
    realm,
    league: 'Keepers',
    account: 'Exile#1234',
    itemId: seq.toString(16).padStart(64, '0'),
    soldAt,
    capturedAt: soldAt,
    item,
    price: { amount, currency: 'divine' },
    valuation: {
      source: 'poe-ninja',
      primary: 'chaos',
      currencyRate: 200,
      divineRate: 200,
      lockedAt: soldAt,
    },
  };
}

const helmet = (explicitMods: string[], extra: Record<string, unknown> = {}) => ({
  name: 'Doom Visor',
  typeLine: 'Royal Burgonet',
  baseType: 'Royal Burgonet',
  rarity: 'Rare',
  frameType: 2,
  icon: HELMET_ICON,
  explicitMods,
  ...extra,
});

const analyzer = createSaleModAnalyzer(loadJson);

/** 以真實遊戲資料分析一筆售出（顯示語言英文，不翻譯） */
async function analyze(record: SaleRecord) {
  const prepared = await analyzer.prepare(record.gameVersion, record.realm, 'en');
  return prepared.analyze(record);
}

beforeEach(() => {
  seq = 0;
  resetI18nStateForTests('en');
});

describe('非傳奇詞綴的階級推算（真實遊戲資料）', () => {
  it('依數值與頭盔的一般池推算階級，代碼與數值都保留', async () => {
    const mods = await analyze(
      sale(helmet(['+95 to maximum Life', '+46% to Fire Resistance']), 10),
    );
    // PoE 1 頭盔生命：T1 130–144 … T4 85–99；火抗 T1 46–48
    expect(mods.map((mod) => [mod.key, mod.tier])).toEqual([
      ['explicit:stat_3299347043', 4],
      ['explicit:stat_3372524247', 1],
    ]);
  });

  it('台服的中文物品文字也能對到同一個代碼與階級', async () => {
    const mods = await analyze(sale(helmet(['+95 最大生命', '+46% 火焰抗性']), 10, 'garena-tw'));
    expect(mods.map((mod) => [mod.key, mod.tier])).toEqual([
      ['explicit:stat_3299347043', 4],
      ['explicit:stat_3372524247', 1],
    ]);
  });

  it('傳奇、工藝與固定詞綴不推算階級', async () => {
    const unique = await analyze(
      sale(helmet(['+95 to maximum Life'], { rarity: 'Unique', frameType: 3 }), 10),
    );
    expect(unique[0].tier).toBeUndefined();
    const rare = await analyze(
      sale(
        helmet(['+95 to maximum Life'], {
          craftedMods: ['+46% to Fire Resistance'],
          implicitMods: ['+30 to Strength'],
        }),
        10,
      ),
    );
    expect(rare.map((mod) => [mod.domain, mod.tier])).toEqual([
      ['implicit', undefined],
      ['explicit', 4],
      ['crafted', undefined],
    ]);
  });

  it('詳細檢視列出各階實際出現的數值範圍，依數值篩選只留範圍內的售出', async () => {
    const fake = createFakeSalesHost(
      [
        sale(helmet(['+135 to maximum Life', '+40% to Fire Resistance']), 50),
        sale(helmet(['+131 to maximum Life']), 30),
        sale(helmet(['+95 to maximum Life', '+46% to Fire Resistance']), 6),
        sale(helmet(['+46% to Fire Resistance']), 1),
      ],
      { now: NOW },
    );
    const workspace = createSalesAnalyticsWorkspace(fake.host, {
      dayKey: (ms) => new Date(ms).toISOString().slice(0, 10),
      analyzer,
    });
    await workspace.start();
    workspace.selectTarget(workspace.ranking.value[0].key);

    const life = workspace.itemDetail.value.mods.find(
      (mod) => mod.key === 'explicit:stat_3299347043',
    )!;
    expect(life).toMatchObject({ count: 3, valued: 3, min: 95, max: 135 });
    expect(life.tiers).toEqual([
      { tier: 1, count: 2, min: 131, max: 135 },
      { tier: 4, count: 1, min: 95, max: 95 },
    ]);
    expect(workspace.detailRows.value[0].mods.find((mod) => mod.key === life.key)?.tier).toBe(1);

    workspace.setModFilter(life.key, { min: 131, max: 135 });
    expect(workspace.itemDetail.value.matched).toMatchObject({
      count: 2,
      min: 30,
      median: 40,
      max: 50,
    });
    expect(workspace.detailRows.value.map((row) => row.value)).toEqual([50, 30]);
  });
});

describe('tier spans', () => {
  const record = (n: number): SaleRecord => sale({ typeLine: `Item ${n}` }, n);
  const mod = (tier?: number, value?: number): SaleMod => ({
    key: 'explicit:life',
    domain: 'explicit',
    label: '+# to maximum Life',
    text: '+# to maximum Life',
    ...(tier !== undefined ? { tier } : {}),
    ...(value !== undefined ? { value } : {}),
  });

  it('summarizes tier spans only from mods that have both a tier and a value', () => {
    const sales: ValuedSale[] = [1, 2, 3].map((n) => ({
      record: record(n),
      value: n,
    }));
    const tiers = new Map<SaleRecord, SaleMod[]>([
      [sales[0].record, [mod(2, 70)]],
      [sales[1].record, [mod(undefined, 80)]],
      [sales[2].record, [mod(1, 99)]],
    ]);
    const detail = buildItemDetail(sales, (r) => tiers.get(r) ?? [], new Map());
    expect(detail.mods[0]).toMatchObject({ count: 3, valued: 3, min: 70, max: 99 });
    expect(detail.mods[0].tiers).toEqual([
      { tier: 1, count: 1, min: 99, max: 99 },
      { tier: 2, count: 1, min: 70, max: 70 },
    ]);
    const plain = buildItemDetail(sales, () => [mod()], new Map());
    expect(plain.mods[0].tiers).toBeUndefined();
  });

  it('keeps the plain template fallback when no game data is prepared', () => {
    const mods = fallbackSaleModAnalysis().analyze(sale(helmet(['+95 to maximum Life']), 1));
    expect(mods).toEqual([
      {
        key: 'explicit:# to maximum life',
        domain: 'explicit',
        label: '# to maximum Life',
        text: '+95 to maximum Life',
        value: 95,
      },
    ]);
  });
});
