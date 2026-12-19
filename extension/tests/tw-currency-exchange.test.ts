import { describe, expect, it, vi } from 'vitest';
import {
  buildTwCurrencyExchangeUrl,
  createTwCurrencyExchangeAdapter,
  FALLBACK_CURRENCY_EXCHANGE_IDS,
  getLatestCompletedHourTimestamp,
  hasSufficientCoreCoverage,
  solveTwCurrencyRates,
  TwCurrencyExchangeEmptyError,
  TwCurrencyExchangeHttpError,
  type TwCurrencyExchangeBucket,
} from '@/utils/tw-currency-exchange';

const CHAOS = 'Metadata/Items/Currency/CurrencyRerollRare';
const DIVINE = 'Metadata/Items/Currency/CurrencyModValues';
const EXALTED = 'Metadata/Items/Currency/CurrencyAddModToRare';
const GREATER_EXALT = 'Metadata/Items/Currency/CurrencyAddModToRare2';
const MIRROR = 'Metadata/Items/Currency/CurrencyDuplicate';
const ALCH = 'Metadata/Items/Currency/CurrencyUpgradeToRare';
const VAAL = 'Metadata/Items/Currency/CurrencyCorrupt';
const ANNUL = 'Metadata/Items/Currency/CurrencyRemoveMod';

function market(league: string, a: string, volA: number, b: string, volB: number) {
  return {
    league,
    market_pair: [a, b],
    volume_traded: { [a]: volA, [b]: volB },
  };
}

describe('tw-currency-exchange helpers', () => {
  it('builds PoE 1 and PoE 2 webtw.poecdn.com URLs and rounds to the latest completed UTC hour', () => {
    expect(buildTwCurrencyExchangeUrl('poe1', 1796562000)).toBe(
      'https://webtw.poecdn.com/api/currency-exchange/1796562000',
    );
    expect(buildTwCurrencyExchangeUrl('poe2', 1796562000)).toBe(
      'https://webtw.poecdn.com/api/currency-exchange/poe2/1796562000',
    );
    // 2026-12-06T14:38:10Z -> current hour 14:00 (1796565600), completed hour 13:00 (1796562000)
    const nowMs = Date.UTC(2026, 11, 6, 14, 38, 10);
    expect(getLatestCompletedHourTimestamp(nowMs)).toBe(1796562000);
  });
});

describe('solveTwCurrencyRates', () => {
  it('computes PoE 1 rates anchored in chaos with 2-hop mirror pricing and ignores other leagues / zero volume', () => {
    const bucket: TwCurrencyExchangeBucket = {
      markets: [
        market('巫影密會', CHAOS, 300000, DIVINE, 1500), // 1 divine = 200 chaos
        market('巫影密會', MIRROR, 2, DIVINE, 1600), // 1 mirror = 800 divine = 160,000 chaos
        market('巫影密會', VAAL, 4000, CHAOS, 5000), // 1 vaal = 1.25 chaos
        market('巫影密會', ALCH, 0, CHAOS, 0), // zero volume -> ignored
        market('標準模式', CHAOS, 999999, DIVINE, 1), // different league -> ignored
      ],
    };

    const snapshot = solveTwCurrencyRates({
      version: 'poe1',
      league: '巫影密會',
      buckets: [bucket],
      metadataToTradeId: FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    expect(snapshot).toBeDefined();
    expect(snapshot?.primary).toBe('chaos');
    expect(snapshot?.rates.chaos).toBe(1);
    expect(snapshot?.rates.divine).toBeCloseTo(200, 6);
    expect(snapshot?.rates.mirror).toBeCloseTo(160000, 4);
    expect(snapshot?.rates.vaal).toBeCloseTo(1.25, 6);
    expect(snapshot?.rates.alch).toBeUndefined();
    expect(hasSufficientCoreCoverage('poe1', snapshot)).toBe(true);
  });

  it('handles PoE 2 early-league Exalted-centric markets via multi-hop from divine anchor', () => {
    const bucket: TwCurrencyExchangeBucket = {
      markets: [
        market('禁忌儀式', DIVINE, 100, EXALTED, 10000), // 1 exalted = 0.01 divine
        market('禁忌儀式', CHAOS, 200, EXALTED, 500), // 1 chaos = 2.5 exalted = 0.025 divine (2-hop)
        market('禁忌儀式', VAAL, 100, EXALTED, 200), // 1 vaal = 2 exalted = 0.02 divine
        market('禁忌儀式', ANNUL, 25, EXALTED, 500), // 1 annul = 20 exalted = 0.2 divine
      ],
    };

    const snapshot = solveTwCurrencyRates({
      version: 'poe2',
      league: '禁忌儀式',
      buckets: [bucket],
      metadataToTradeId: FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    expect(snapshot?.primary).toBe('divine');
    expect(snapshot?.rates.divine).toBe(1);
    expect(snapshot?.rates.exalted).toBeCloseTo(0.01, 6);
    expect(snapshot?.rates.chaos).toBeCloseTo(0.025, 6);
    expect(snapshot?.rates.vaal).toBeCloseTo(0.02, 6);
    expect(snapshot?.rates.annul).toBeCloseTo(0.2, 6);
    expect(hasSufficientCoreCoverage('poe2', snapshot)).toBe(true);
  });

  it('uses liquidity-weighted averages so a tiny outlier edge cannot override high-volume hub trades', () => {
    const bucket: TwCurrencyExchangeBucket = {
      markets: [
        market('禁忌儀式', DIVINE, 10, EXALTED, 10000), // 1 exalted = 0.001 divine
        market('禁忌儀式', ALCH, 1000, DIVINE, 5), // liquidity = 5 divine, rate = 0.005 divine/alch
        market('禁忌儀式', ALCH, 1, EXALTED, 50), // liquidity = 0.05 divine, outlier = 0.05 divine/alch
      ],
    };

    const snapshot = solveTwCurrencyRates({
      version: 'poe2',
      league: '禁忌儀式',
      buckets: [bucket],
      metadataToTradeId: FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    // Weighted average should stay very close to 0.005 rather than being pulled to 0.0275
    expect(snapshot?.rates.alch).toBeGreaterThan(0.005);
    expect(snapshot?.rates.alch).toBeLessThan(0.006);
  });

  it('applies recency decay across merged buckets so fresher hours dominate while older hours backfill gaps', () => {
    const fresher: TwCurrencyExchangeBucket = {
      markets: [market('巫影密會', CHAOS, 24000, DIVINE, 100)], // 240c/d
    };
    const older: TwCurrencyExchangeBucket = {
      markets: [
        market('巫影密會', CHAOS, 20000, DIVINE, 100), // 200c/d -> decayed by 0.5
        market('巫影密會', EXALTED, 100, CHAOS, 300), // backfilled only from older bucket
      ],
    };

    const snapshot = solveTwCurrencyRates({
      version: 'poe1',
      league: '巫影密會',
      buckets: [fresher, older],
      metadataToTradeId: FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    // (24000 + 10000) / (100 + 50) = 226.67c/d
    expect(snapshot?.rates.divine).toBeCloseTo(34000 / 150, 4);
    expect(snapshot?.rates.exalted).toBeCloseTo(3, 6);
  });
});

describe('createTwCurrencyExchangeAdapter', () => {
  it('stops after 1 request when the latest completed hour already covers core currencies', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 14, 30, 0);
    const http = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        markets: [market('巫影密會', CHAOS, 20000, DIVINE, 100)],
      }),
    }));

    const adapter = createTwCurrencyExchangeAdapter({
      version: 'poe1',
      http,
      now: () => nowMs,
      loadIdMap: async () => FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    const snapshot = await adapter.fetch('巫影密會');
    expect(http).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledWith(
      `https://webtw.poecdn.com/api/currency-exchange/${getLatestCompletedHourTimestamp(nowMs)}`,
    );
    expect(snapshot.rates.divine).toBeCloseTo(200, 6);
  });

  it('skips 404 on just-ended hour and backfills missing PoE 2 currencies up to maxLookbackHours', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 14, 0, 2);
    const latest = getLatestCompletedHourTimestamp(nowMs);
    const calls: string[] = [];

    const http = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.endsWith(`/${latest}`)) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url.endsWith(`/${latest - 3600}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            markets: [
              market('禁忌儀式', CHAOS, 340, DIVINE, 100),
              market('禁忌儀式', GREATER_EXALT, 500, DIVINE, 10),
            ],
          }),
        };
      }
      if (url.endsWith(`/${latest - 7200}`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            markets: [market('禁忌儀式', EXALTED, 10000, DIVINE, 10)],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ markets: [] }) };
    });

    const adapter = createTwCurrencyExchangeAdapter({
      version: 'poe2',
      http,
      now: () => nowMs,
      maxLookbackHours: 6,
      loadIdMap: async () => FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    const snapshot = await adapter.fetch('禁忌儀式');
    expect(calls).toHaveLength(3);
    expect(snapshot.primary).toBe('divine');
    expect(snapshot.rates.chaos).toBeCloseTo(100 / 340, 6);
    expect(snapshot.rates.exalted).toBeCloseTo(0.001, 6);
    expect(snapshot.rates['greater-exalted-orb']).toBeCloseTo(0.02, 6);
  });

  it('returns partial late-league PoE 2 snapshot after exhausting lookback when exalted never traded', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 14, 30, 0);
    const http = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        markets: [market('禁忌儀式', CHAOS, 340, DIVINE, 100)],
      }),
    }));

    const adapter = createTwCurrencyExchangeAdapter({
      version: 'poe2',
      http,
      now: () => nowMs,
      maxLookbackHours: 3,
      loadIdMap: async () => FALLBACK_CURRENCY_EXCHANGE_IDS,
    });

    const snapshot = await adapter.fetch('禁忌儀式');
    expect(http).toHaveBeenCalledTimes(3);
    expect(snapshot.primary).toBe('divine');
    expect(snapshot.rates.chaos).toBeCloseTo(100 / 340, 6);
    expect(snapshot.rates.exalted).toBeUndefined();
  });

  it('throws typed errors on HTTP failures or completely empty league history', async () => {
    const nowMs = Date.UTC(2026, 11, 6, 14, 30, 0);

    const serverErrAdapter = createTwCurrencyExchangeAdapter({
      version: 'poe1',
      http: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      now: () => nowMs,
      maxLookbackHours: 2,
      loadIdMap: async () => FALLBACK_CURRENCY_EXCHANGE_IDS,
    });
    await expect(serverErrAdapter.fetch('巫影密會')).rejects.toBeInstanceOf(
      TwCurrencyExchangeHttpError,
    );

    const emptyAdapter = createTwCurrencyExchangeAdapter({
      version: 'poe1',
      http: async () => ({ ok: true, status: 200, json: async () => ({ markets: [] }) }),
      now: () => nowMs,
      maxLookbackHours: 2,
      loadIdMap: async () => FALLBACK_CURRENCY_EXCHANGE_IDS,
    });
    await expect(emptyAdapter.fetch('冷門聯盟')).rejects.toBeInstanceOf(
      TwCurrencyExchangeEmptyError,
    );
  });
});
