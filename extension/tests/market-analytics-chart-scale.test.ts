import { afterEach, describe, expect, it, vi } from 'vitest';
import { niceTicks } from '@/components/market-analytics/chart-scale';
import { sanitizeBackupSlug } from '@/components/market-analytics/useLedgerManagement';
import { createIndexedDbSaleLedgerStore } from '@/utils/market-analytics/indexeddb-ledger-store';

describe('niceTicks', () => {
  it('produces unique integer ticks without duplicates for small counts in integerOnly mode', () => {
    for (const max of [1, 2, 3, 4, 5, 7, 11]) {
      const ticks = niceTicks(0, max, 4, { integerOnly: true });
      expect(ticks.every((v) => Number.isInteger(v))).toBe(true);
      expect(new Set(ticks).size).toBe(ticks.length);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max - (ticks[1] - ticks[0]));
    }
    // max = 11 with count = 4 previously picked step = 2.5 and dropped non-integer ticks
    expect(niceTicks(0, 11, 4, { integerOnly: true })).toEqual([0, 5, 10]);
  });

  it('produces clean decimal ticks for currency values', () => {
    expect(niceTicks(0, 10, 4)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(niceTicks(1, 1, 4)).toEqual([1]);
  });
});

describe('sanitizeBackupSlug', () => {
  it('preserves CJK characters and trims unsafe punctuation', () => {
    expect(sanitizeBackupSlug('標準模式')).toBe('標準模式');
    expect(sanitizeBackupSlug('未辨識帳號')).toBe('未辨識帳號');
    expect(sanitizeBackupSlug('Exile#1234')).toBe('Exile_1234');
    expect(sanitizeBackupSlug('  Keepers (HC)  ')).toBe('Keepers_HC');
    expect(sanitizeBackupSlug('///')).toBe('ledger');
  });
});

describe('createIndexedDbSaleLedgerStore().estimateUsage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns 0 instead of total usage when usageDetails omits indexedDB (empty DB on Chromium)', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn().mockResolvedValue({
          usage: 1_200_000,
          usageDetails: { serviceWorkerRegistrations: 1_200_000 },
        }),
      },
    });
    const store = createIndexedDbSaleLedgerStore();
    expect(await store.estimateUsage()).toBe(0);
  });

  it('returns usageDetails.indexedDB when present and falls back to usage when usageDetails is absent', async () => {
    const estimate = vi
      .fn()
      .mockResolvedValueOnce({
        usage: 2_550_000,
        usageDetails: { indexedDB: 220_000, serviceWorkerRegistrations: 2_330_000 },
      })
      .mockResolvedValueOnce({ usage: 42_000 });
    vi.stubGlobal('navigator', { storage: { estimate } });

    const store = createIndexedDbSaleLedgerStore();
    expect(await store.estimateUsage()).toBe(220_000);
    expect(await store.estimateUsage()).toBe(42_000);
  });
});
