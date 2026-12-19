import { describe, expect, it } from 'vitest';
import {
  exportSaleLedgerBackup,
  importSaleLedgerBackup,
  MARKET_ANALYTICS_BACKUP_FORMAT,
} from '@/utils/market-analytics';
import { HOUR, T0, itemId, saleEntry, setupLedger } from './helpers/sale-ledger-fixtures';

const partition = {
  gameVersion: 'poe1',
  realm: 'garena-tw',
  league: 'Keepers',
  account: 'Exile#1234',
} as const;

async function seededLedger() {
  const ledger = setupLedger({
    daily: () => ({ primary: 'chaos', rates: { chaos: 1, divine: 120 } }),
  });
  await ledger.coordinator.ingest({
    ...partition,
    entries: [
      saleEntry('a', { currency: 'divine', time: new Date(T0 - 48 * HOUR).toISOString() }),
      saleEntry('b'),
    ],
  });
  return ledger;
}

describe('Market Analytics backup', () => {
  it('round-trips records, valuations and cached daily rates into an empty ledger', async () => {
    const source = await seededLedger();
    const backup = await exportSaleLedgerBackup(source.store, T0);
    expect(backup).toMatchObject({ format: MARKET_ANALYTICS_BACKUP_FORMAT, version: 1 });

    const target = setupLedger();
    const outcome = await importSaleLedgerBackup(target.store, JSON.parse(JSON.stringify(backup)));

    expect(outcome).toEqual({ ok: true, inserted: 2, skipped: 0, rateBuckets: 1 });
    const restored = await target.coordinator.listRecords(partition);
    expect(restored.find((record) => record.itemId === itemId('a'))?.valuation).toMatchObject({
      currencyRate: 120,
    });
    expect(await target.store.listRateBuckets()).toHaveLength(1);
  });

  it('merges into an existing ledger without duplicating sales', async () => {
    const source = await seededLedger();
    const backup = await exportSaleLedgerBackup(source.store, T0);
    const target = setupLedger();
    await target.coordinator.ingest({ ...partition, entries: [saleEntry('b'), saleEntry('c')] });

    const outcome = await importSaleLedgerBackup(target.store, backup);

    expect(outcome).toMatchObject({ ok: true, inserted: 1, skipped: 1 });
    expect(await target.coordinator.listRecords(partition)).toHaveLength(3);
  });

  it('rejects files that are not Market Analytics backups and skips invalid records', async () => {
    const target = setupLedger();
    expect(await importSaleLedgerBackup(target.store, { format: 'poexd-settings' })).toEqual({
      ok: false,
      reason: 'invalid-format',
    });

    const source = await seededLedger();
    const backup = await exportSaleLedgerBackup(source.store, T0);
    const tampered = {
      ...backup,
      records: [...backup.records, { ...backup.records[0], itemId: 'zz', realm: 'mars' }],
    };
    expect(await importSaleLedgerBackup(target.store, tampered)).toMatchObject({
      ok: true,
      inserted: 2,
      skipped: 1,
    });
  });

  it('exports a single league or a single account partition in the same backup format', async () => {
    const source = await seededLedger();
    const otherAccount = { ...partition, account: 'Alt#9999' } as const;
    const otherLeague = { ...partition, league: 'Standard' } as const;
    await source.coordinator.ingest({ ...otherAccount, entries: [saleEntry('c')] });
    await source.coordinator.ingest({
      ...otherLeague,
      entries: [saleEntry('d', { time: new Date(T0 - 48 * HOUR).toISOString() })],
    });

    const leagueBackup = await exportSaleLedgerBackup(source.store, T0, {
      kind: 'league',
      league: { gameVersion: 'poe1', realm: 'garena-tw', league: 'Keepers' },
    });
    expect(leagueBackup.records.map((r) => r.account).sort()).toEqual([
      'Alt#9999',
      'Exile#1234',
      'Exile#1234',
    ]);
    expect(leagueBackup.rateBuckets.every((b) => b.league === 'Keepers')).toBe(true);

    const partitionBackup = await exportSaleLedgerBackup(source.store, T0, {
      kind: 'partition',
      partition: otherAccount,
    });
    expect(partitionBackup.records).toHaveLength(1);
    expect(partitionBackup.records[0].account).toBe('Alt#9999');
    expect(partitionBackup.rateBuckets.every((b) => b.league === 'Keepers')).toBe(true);

    const target = setupLedger();
    expect(await importSaleLedgerBackup(target.store, partitionBackup)).toMatchObject({
      ok: true,
      inserted: 1,
      skipped: 0,
    });
  });

  it('normalizes legacy hyphenated accounts on import and deduplicates against canonical records', async () => {
    const target = setupLedger();
    await target.coordinator.ingest({ ...partition, entries: [saleEntry('a')] });

    const legacyBackup = {
      format: MARKET_ANALYTICS_BACKUP_FORMAT,
      version: 1,
      exportedAt: T0,
      records: [
        {
          ...partition,
          account: 'Exile-1234',
          itemId: itemId('a'),
          soldAt: T0 - HOUR,
          capturedAt: T0,
          item: { name: '', typeLine: 'Amethyst Ring', baseType: 'Amethyst Ring' },
          price: { amount: 1, currency: 'chaos' },
        },
        {
          ...partition,
          account: 'Exile-1234',
          itemId: itemId('b'),
          soldAt: T0 - HOUR,
          capturedAt: T0,
          item: { name: '', typeLine: 'Amethyst Ring', baseType: 'Amethyst Ring' },
          price: { amount: 2, currency: 'chaos' },
        },
      ],
      rateBuckets: [],
    };

    expect(await importSaleLedgerBackup(target.store, legacyBackup)).toEqual({
      ok: true,
      inserted: 1,
      skipped: 1,
      rateBuckets: 0,
    });
    expect(await target.coordinator.listPartitions()).toEqual([
      expect.objectContaining({ ...partition, count: 2 }),
    ]);
  });
});
