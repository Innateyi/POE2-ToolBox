import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import type { SaleRecord, SaleValuation } from '@/utils/market-analytics/sale-record';

/** 市集統計工作區測試共用的售出紀錄與工作區建立方式 */
export const DAY = 24 * 60 * 60 * 1000;
export const NOW = Date.parse('2026-12-10T12:00:00Z');
export const utcDayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

let seq = 0;
/** 每個測試開始前重設，讓 itemId 從頭編號 */
export function resetSaleSeq(): void {
  seq = 0;
}

export function sale(
  overrides: {
    gameVersion?: SaleRecord['gameVersion'];
    league?: string;
    account?: string;
    daysAgo?: number;
    amount?: number;
    currency?: string;
    item?: Record<string, unknown>;
    valuation?: SaleValuation | null;
    realm?: SaleRecord['realm'];
  } = {},
): SaleRecord {
  seq += 1;
  const soldAt = NOW - (overrides.daysAgo ?? 1) * DAY;
  return {
    gameVersion: overrides.gameVersion ?? 'poe1',
    realm: overrides.realm ?? 'international',
    league: overrides.league ?? 'Keepers',
    account: overrides.account ?? 'Exile#1234',
    itemId: seq.toString(16).padStart(64, '0'),
    soldAt,
    capturedAt: soldAt,
    item: overrides.item ?? { name: '', typeLine: 'Amethyst Ring', baseType: 'Amethyst Ring' },
    price: { amount: overrides.amount ?? 1, currency: overrides.currency ?? 'divine' },
    ...(overrides.valuation === null
      ? {}
      : {
          valuation: overrides.valuation ?? {
            source: 'poe-ninja',
            primary: 'chaos',
            currencyRate: overrides.currency === 'chaos' ? 1 : 200,
            divineRate: 200,
            lockedAt: soldAt,
          },
        }),
  };
}

/** 以 `public/` 底下的真實遊戲資料取代擴充的 JSON 載入器 */
export const readPublicJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(resolve(__dirname, '../../public', path), 'utf8'));

export const watchersEye = (mods: string[]) => ({
  name: "Watcher's Eye",
  typeLine: 'Prismatic Jewel',
  baseType: 'Prismatic Jewel',
  rarity: 'Unique',
  frameType: 3,
  explicitMods: ['+5% to maximum Energy Shield', ...mods],
});

export async function setup(records: SaleRecord[]) {
  const fake = createFakeSalesHost(records, { now: NOW });
  const workspace = createSalesAnalyticsWorkspace(fake.host, { dayKey: utcDayKey });
  await workspace.start();
  return { workspace, ...fake };
}
