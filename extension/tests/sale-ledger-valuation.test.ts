import { describe, expect, it } from 'vitest';
import { HOUR, T0, saleEntry, setupLedger } from './helpers/sale-ledger-fixtures';

const DAY = 24 * HOUR;
const intl = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Keepers',
  account: 'Exile#1234',
} as const;
const tw = { ...intl, realm: 'garena-tw' } as const;
const tencent = { ...intl, realm: 'tencent' } as const;
const liveRates = { primary: 'chaos', rates: { chaos: 1, divine: 200 } };

const at = (ms: number) => new Date(ms).toISOString();

describe('Sale Record valuation', () => {
  it('locks the live poe.ninja rate for International sales captured within 24 hours', async () => {
    const { coordinator } = setupLedger({ live: () => liveRates });
    await coordinator.ingest({
      ...intl,
      entries: [saleEntry('a', { amount: 2, currency: 'divine', time: at(T0 - 23 * HOUR) })],
    });

    const [record] = await coordinator.listRecords(intl);
    expect(record.valuation).toMatchObject({
      source: 'poe-ninja',
      primary: 'chaos',
      currencyRate: 200,
      divineRate: 200,
    });
  });

  it('automatically backfills older International sales from the daily CDN snapshot', async () => {
    const daily = (_key: unknown, day: string) =>
      day === '2026-12-05' ? { primary: 'chaos', rates: { chaos: 1, divine: 150 } } : undefined;
    const { coordinator, rateCalls } = setupLedger({ live: () => liveRates, daily });
    await coordinator.ingest({
      ...intl,
      entries: [saleEntry('a', { currency: 'divine', time: at(T0 - 5 * DAY) })],
    });

    expect(rateCalls.daily).toEqual(['2026-12-05']);
    expect((await coordinator.listRecords(intl))[0].valuation).toMatchObject({
      source: 'currency-exchange-cdn',
      currencyRate: 150,
    });
  });

  it('backfills Taiwan sales from the daily CDN snapshot and fetches each completed day once', async () => {
    const daily = () => ({ primary: 'chaos', rates: { chaos: 1, divine: 120 } });
    const { coordinator, rateCalls } = setupLedger({ daily });
    await coordinator.ingest({
      ...tw,
      entries: [
        saleEntry('a', { currency: 'divine', time: at(T0 - 3 * DAY) }),
        saleEntry('b', { currency: 'divine', time: at(T0 - 3 * DAY + HOUR) }),
      ],
    });
    await coordinator.ingest({
      ...tw,
      account: 'Alt#1',
      entries: [saleEntry('c', { currency: 'divine', time: at(T0 - 3 * DAY) })],
    });

    expect(rateCalls.daily).toEqual(['2026-12-07']);
    const records = await coordinator.listRecords(tw);
    expect(records.every((record) => record.valuation?.currencyRate === 120)).toBe(true);
  });

  it('does not cache the still-running current day', async () => {
    const daily = () => ({ primary: 'chaos', rates: { chaos: 1, divine: 120 } });
    const { coordinator, rateCalls } = setupLedger({ daily });
    await coordinator.ingest({ ...tw, entries: [saleEntry('a', { time: at(T0 - HOUR) })] });
    await coordinator.ingest({ ...tw, entries: [saleEntry('b', { time: at(T0 - HOUR) })] });
    expect(rateCalls.daily).toEqual(['2026-12-10', '2026-12-10']);
  });

  it('keeps Tencent sales and unpriced currencies unvalued', async () => {
    const { coordinator, rateCalls } = setupLedger({ live: () => liveRates });
    await coordinator.ingest({ ...tencent, entries: [saleEntry('a')] });
    await coordinator.ingest({ ...intl, entries: [saleEntry('b', { currency: 'mirror-shard' })] });

    expect((await coordinator.listRecords(tencent))[0].valuation).toBeUndefined();
    expect((await coordinator.listRecords(intl))[0].valuation).toBeUndefined();
    expect(rateCalls.live).toHaveLength(1);
  });

  it('still archives sales when the rate source fails, and retries on backfill', async () => {
    let fail = true;
    const { coordinator } = setupLedger({
      live: () => {
        if (fail) throw new Error('offline');
        return liveRates;
      },
    });
    const outcome = await coordinator.ingest({ ...intl, entries: [saleEntry('a')] });
    expect(outcome).toMatchObject({ ok: true, inserted: 1 });

    fail = false;
    expect(await coordinator.backfillValuations()).toBe(1);
  });
});
