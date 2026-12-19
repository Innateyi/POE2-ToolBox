import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDataUpdate, type DataUpdateDeps } from '@/utils/data-update';

const PRIMARY = 'https://primary.example';
const FALLBACK = 'https://fallback.example';
const HOUR = 60 * 60 * 1000;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** 一份能通過 batch 一致性檢查的最小 poe1/game 發布 */
function gameFiles(patch = '3.30.0.6', label = 'A'): Record<string, unknown> {
  const stats = (locale: string) => ({ schemaVersion: 2, patch, locale, templates: [label, 'B'] });
  return {
    'poe1/mods-tiers.json': {
      schemaVersion: 2,
      patch,
      tiers: [{}, {}],
      templateCount: 2,
      tierTemplates: [0, 1],
      statTemplates: {},
    },
    'poe1/locales/en/stats.json': stats('en'),
    'poe1/locales/zh-TW/stats.json': stats('zh-TW'),
    'poe1/locales/en/items.json': { patch, items: ['Exalted Orb'] },
    'poe1/locales/zh-TW/items.json': { patch, items: ['崇高石'] },
  };
}

interface PublishOptions {
  builtAt?: string;
  schemaVersion?: number;
  minExtensionVersion?: string;
  files?: Record<string, unknown>;
}

/** 依檔案內容組出 manifest 與內容定址的 blob，回傳「網址 → 回應本文」 */
function publish(options: PublishOptions = {}): Map<string, string> {
  const files = options.files ?? gameFiles();
  const responses = new Map<string, string>();
  const manifestFiles: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(files)) {
    const text = JSON.stringify(value);
    const hash = sha256(text);
    manifestFiles[path] = {
      batch: 'poe1/game',
      sha256: hash,
      bytes: Buffer.byteLength(text),
      schema: 1,
    };
    responses.set(`/blobs/${hash}.json`, text);
  }
  const manifest = {
    manifestVersion: 1,
    generatedAt: options.builtAt ?? '2026-12-10T00:00:00.000Z',
    ...(options.minExtensionVersion ? { minExtensionVersion: options.minExtensionVersion } : {}),
    batches: {
      'poe1/game': {
        builtAt: options.builtAt ?? '2026-12-10T00:00:00.000Z',
        patch: '3.30.0.6',
        schemaVersion: options.schemaVersion ?? 1,
      },
    },
    files: manifestFiles,
  };
  responses.set('/manifest.json', JSON.stringify(manifest));
  return responses;
}

type Reply = string | 'network-error' | { status: number; body?: string };

/** 假鏡像站：每個鏡像一份「路徑 → 回應」，並記下每個請求 */
function fakeMirrors(sites: Record<string, Map<string, Reply>>) {
  const requests: string[] = [];
  const fetch: DataUpdateDeps['fetch'] = async (url) => {
    requests.push(url);
    const { origin, pathname } = new URL(url);
    const reply = sites[origin]?.get(pathname);
    if (reply === 'network-error') throw new TypeError('Failed to fetch');
    if (reply === undefined) return new Response('not found', { status: 404 });
    if (typeof reply === 'string') return new Response(reply, { status: 200 });
    return new Response(reply.body ?? '', { status: reply.status });
  };
  return { fetch, requests };
}

function memoryStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    storage: {
      get: async (keys: readonly string[]) =>
        Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)])),
      set: async (items: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(items)) data.set(key, value);
      },
      remove: async (keys: readonly string[]) => {
        for (const key of keys) data.delete(key);
      },
    },
  };
}

const blobCount = (memory: ReturnType<typeof memoryStorage>) =>
  [...memory.data.keys()].filter((key) => key.startsWith('dataUpdate:blob:')).length;

function setup(sites: Record<string, Map<string, Reply>>, overrides: Partial<DataUpdateDeps> = {}) {
  const mirrors = fakeMirrors(sites);
  const memory = memoryStorage();
  let now = Date.parse('2026-12-11T00:00:00.000Z');
  const dataUpdate = createDataUpdate({
    fetch: mirrors.fetch,
    storage: memory.storage,
    now: () => now,
    mirrors: [PRIMARY, FALLBACK],
    extensionVersion: '1.15.0',
    enabledBatches: ['poe1/game'],
    readBundledBatches: async () => ({ 'poe1/game': { builtAt: '2026-12-01T00:00:00.000Z' } }),
    ...overrides,
  });
  return {
    dataUpdate,
    requests: mirrors.requests,
    memory,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('Data Update', () => {
  it('activates a newer publish and reports it in status', async () => {
    const { dataUpdate } = setup({ [PRIMARY]: publish() });

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome).toEqual({ 'poe1/game': { result: 'updated' } });
    expect(await dataUpdate.status()).toEqual([
      {
        batch: 'poe1/game',
        source: 'update',
        builtAt: '2026-12-10T00:00:00.000Z',
        patch: '3.30.0.6',
        mirror: PRIMARY,
      },
    ]);
  });

  it('keeps the active Data Update when a newer publish has a tampered file', async () => {
    const site = publish();
    const { dataUpdate, advance } = setup({ [PRIMARY]: site });
    await dataUpdate.check({ gameVersion: 'poe1' });

    const newer = publish({ builtAt: '2026-12-12T00:00:00.000Z', files: gameFiles('3.30.0.7') });
    const tamperedPath = [...newer.keys()].find((path) => path.startsWith('/blobs/'))!;
    newer.set(tamperedPath, '{"tampered":true}');
    site.clear();
    for (const [path, body] of newer) site.set(path, body);
    advance(7 * HOUR);

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome['poe1/game']?.result).toBe('failed');
    expect((await dataUpdate.status())[0]).toMatchObject({
      source: 'update',
      builtAt: '2026-12-10T00:00:00.000Z',
    });
  });

  it('falls back to the second mirror when the primary serves an HTML page', async () => {
    const primary = new Map<string, Reply>([
      ['/manifest.json', '<!doctype html><title>Just a moment...</title>'],
    ]);
    const { dataUpdate } = setup({ [PRIMARY]: primary, [FALLBACK]: publish() });

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome).toEqual({ 'poe1/game': { result: 'updated' } });
    expect((await dataUpdate.status())[0]).toMatchObject({ source: 'update', mirror: FALLBACK });
  });

  it('reports a failure without changing anything when no mirror answers', async () => {
    const down = new Map<string, Reply>([['/manifest.json', 'network-error']]);
    const { dataUpdate } = setup({
      [PRIMARY]: down,
      [FALLBACK]: new Map([['/manifest.json', { status: 503 }]]),
    });

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome).toEqual({ 'poe1/game': { result: 'failed', reason: expect.any(String) } });
    expect((await dataUpdate.status())[0].source).toBe('bundled');
  });

  it('skips a publish that needs a newer extension and says so in status', async () => {
    const { dataUpdate } = setup({ [PRIMARY]: publish({ minExtensionVersion: '1.16.0' }) });

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome).toEqual({
      'poe1/game': { result: 'skipped', reason: 'needs-extension-update' },
    });
    expect((await dataUpdate.status())[0]).toMatchObject({
      source: 'bundled',
      needsExtensionUpdate: true,
    });
  });

  it('skips a batch whose schemaVersion this extension cannot read', async () => {
    const { dataUpdate } = setup({ [PRIMARY]: publish({ schemaVersion: 2 }) });

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'skipped', reason: 'unsupported-schema' },
    });
    expect((await dataUpdate.status())[0]).toMatchObject({
      source: 'bundled',
      needsExtensionUpdate: true,
    });
  });

  it('ignores a publish that is not newer than Bundled Data', async () => {
    const { dataUpdate, requests } = setup({
      [PRIMARY]: publish({ builtAt: '2026-11-30T00:00:00.000Z' }),
    });

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'up-to-date' },
    });
    expect(requests.filter((url) => url.includes('/blobs/'))).toEqual([]);
  });

  it('reports up-to-date when the active Data Update is already the latest publish', async () => {
    const { dataUpdate, advance, requests } = setup({ [PRIMARY]: publish() });
    await dataUpdate.check({ gameVersion: 'poe1' });
    advance(7 * HOUR);
    requests.length = 0;

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'up-to-date' },
    });
    expect(requests).toEqual([`${PRIMARY}/manifest.json`]);
  });

  it('checks a game version at most once every 6 hours unless forced', async () => {
    const { dataUpdate, advance, requests } = setup({ [PRIMARY]: publish() });
    await dataUpdate.check({ gameVersion: 'poe1' });
    requests.length = 0;

    advance(5 * HOUR);
    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({});
    expect(requests).toEqual([]);

    expect(await dataUpdate.check({ gameVersion: 'poe1', force: true })).toEqual({
      'poe1/game': { result: 'up-to-date' },
    });

    advance(6 * HOUR);
    await dataUpdate.check({ gameVersion: 'poe1' });
    expect(requests).toEqual([`${PRIMARY}/manifest.json`, `${PRIMARY}/manifest.json`]);
  });

  it('downloads only files whose content changed since the active publish', async () => {
    const site = publish();
    const { dataUpdate, advance, requests } = setup({ [PRIMARY]: site });
    await dataUpdate.check({ gameVersion: 'poe1' });

    const files = gameFiles();
    files['poe1/locales/zh-TW/items.json'] = { patch: '3.30.0.6', items: ['崇高石（新）'] };
    const newer = publish({ builtAt: '2026-12-12T00:00:00.000Z', files });
    for (const [path, body] of newer) site.set(path, body);
    advance(7 * HOUR);
    requests.length = 0;

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'updated' },
    });
    const changedHash = sha256(JSON.stringify(files['poe1/locales/zh-TW/items.json']));
    expect(requests).toEqual([`${PRIMARY}/manifest.json`, `${PRIMARY}/blobs/${changedHash}.json`]);
  });

  it('reset returns to Bundled Data at once and deletes the files after a grace period', async () => {
    const { dataUpdate, memory, advance } = setup({ [PRIMARY]: publish() });
    await dataUpdate.check({ gameVersion: 'poe1' });

    await dataUpdate.reset();

    expect((await dataUpdate.status())[0].source).toBe('bundled');
    // 已開啟的頁面可能還拿著舊 index，檔案先保留，避免同一頁混用 Data Update 與 Bundled Data
    expect(blobCount(memory)).toBe(5);

    advance(25 * HOUR);
    await dataUpdate.prune();

    expect(blobCount(memory)).toBe(0);
    expect(memory.data.has('dataUpdate:index')).toBe(false);
  });

  it('can still delete files written by an update that failed before activating', async () => {
    const memory = memoryStorage();
    let failIndexWrite = true;
    const storage = {
      ...memory.storage,
      set: async (items: Record<string, unknown>) => {
        if (failIndexWrite && 'dataUpdate:index' in items) throw new Error('quota');
        await memory.storage.set(items);
      },
    };
    const { dataUpdate, advance } = setup({ [PRIMARY]: publish() }, { storage });

    expect((await dataUpdate.check({ gameVersion: 'poe1' }))['poe1/game']?.result).toBe('failed');
    failIndexWrite = false;
    await dataUpdate.reset();
    advance(25 * HOUR);
    await dataUpdate.prune();

    expect(blobCount(memory)).toBe(0);
  });

  it('does not check while Data Update is turned off', async () => {
    let enabled = true;
    const { dataUpdate, requests } = setup(
      { [PRIMARY]: publish() },
      { isEnabled: async () => enabled },
    );
    enabled = false;

    expect(await dataUpdate.check({ gameVersion: 'poe1', force: true })).toEqual({});
    expect(requests).toEqual([]);
  });

  it('retries on the next Trade page when no mirror answered', async () => {
    const site = new Map<string, Reply>([['/manifest.json', 'network-error']]);
    const { dataUpdate, advance } = setup({ [PRIMARY]: site, [FALLBACK]: site });
    await dataUpdate.check({ gameVersion: 'poe1' });

    for (const [path, body] of publish()) site.set(path, body);
    advance(HOUR);

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'updated' },
    });
  });

  it('ignores a batch whose builtAt is not a date', async () => {
    const { dataUpdate, requests } = setup({ [PRIMARY]: publish({ builtAt: 'yesterday' }) });

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({});
    expect(requests.filter((url) => url.includes('/blobs/'))).toEqual([]);
  });

  it('treats Bundled Data with a later patch as newer whatever the publish time', async () => {
    const { dataUpdate } = setup(
      { [PRIMARY]: publish() },
      {
        readBundledBatches: async () => ({
          'poe1/game': { builtAt: '2026-12-01T00:00:00.000Z', patch: '3.30.0.7' },
        }),
      },
    );

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'up-to-date' },
    });
  });

  it('does not ask for an extension update when the blocked publish is not newer', async () => {
    const { dataUpdate } = setup({
      [PRIMARY]: publish({ builtAt: '2026-11-30T00:00:00.000Z', minExtensionVersion: '1.16.0' }),
    });

    await dataUpdate.check({ gameVersion: 'poe1' });

    expect((await dataUpdate.status())[0].needsExtensionUpdate).toBeUndefined();
  });

  it('rejects a blob whose size differs from the manifest', async () => {
    const site = publish();
    const blobPath = [...site.keys()].find((path) => path.startsWith('/blobs/'))!;
    site.set(blobPath, `${site.get(blobPath)} `);
    const { dataUpdate } = setup({ [PRIMARY]: site });

    expect((await dataUpdate.check({ gameVersion: 'poe1' }))['poe1/game']).toEqual({
      result: 'failed',
      reason: expect.stringContaining('大小不符'),
    });
  });

  it('takes a blob from the other mirror when one serves an HTML page for it', async () => {
    const primary = publish();
    const blobPath = [...primary.keys()].find((path) => path.startsWith('/blobs/'))!;
    primary.set(blobPath, '<!doctype html><title>Just a moment...</title>');
    const { dataUpdate } = setup({ [PRIMARY]: primary, [FALLBACK]: publish() });

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'updated' },
    });
  });

  it('drops a Data Update once the installed Bundled Data is newer', async () => {
    let bundledBuiltAt = '2026-12-01T00:00:00.000Z';
    const { dataUpdate } = setup(
      { [PRIMARY]: publish() },
      { readBundledBatches: async () => ({ 'poe1/game': { builtAt: bundledBuiltAt } }) },
    );
    await dataUpdate.check({ gameVersion: 'poe1' });

    bundledBuiltAt = '2026-12-15T00:00:00.000Z';

    expect((await dataUpdate.status())[0]).toEqual({
      batch: 'poe1/game',
      source: 'bundled',
      builtAt: '2026-12-15T00:00:00.000Z',
    });
  });

  it('keeps replaced blobs for a grace period and removes them afterwards', async () => {
    const site = publish();
    const { dataUpdate, advance, memory } = setup({ [PRIMARY]: site });
    const blobKeys = () => blobCount(memory);
    const republish = (builtAt: string, label: string) => {
      for (const [path, body] of publish({ builtAt, files: gameFiles('3.30.0.6', label) })) {
        site.set(path, body);
      }
      advance(7 * HOUR);
    };
    await dataUpdate.check({ gameVersion: 'poe1' });
    const firstGeneration = blobKeys();

    republish('2026-12-12T00:00:00.000Z', 'C');
    await dataUpdate.check({ gameVersion: 'poe1' });
    republish('2026-12-13T00:00:00.000Z', 'D');
    await dataUpdate.check({ gameVersion: 'poe1' });

    // 每次只改兩個 stats.json：目前一代 5 個 + 前兩代各自獨有的 2 個（換下不到 24 小時）
    expect(firstGeneration).toBe(5);
    expect(blobKeys()).toBe(9);

    advance(25 * HOUR);
    await dataUpdate.check({ gameVersion: 'poe1' });
    expect(blobKeys()).toBe(5);
  });

  it('rejects a batch with a file outside its own game directory', async () => {
    const files = { ...gameFiles(), 'poe2/locales/en/items.json': { patch: '0.5', items: [] } };
    const { dataUpdate } = setup({ [PRIMARY]: publish({ files }) });

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': {
        result: 'failed',
        reason: expect.stringContaining('poe2/locales/en/items.json'),
      },
    });
  });

  it('runs concurrent checks one after another so the interval still applies', async () => {
    const { dataUpdate, requests } = setup({ [PRIMARY]: publish() });

    await Promise.all([
      dataUpdate.check({ gameVersion: 'poe1' }),
      dataUpdate.check({ gameVersion: 'poe1' }),
    ]);

    expect(requests.filter((url) => url.endsWith('/manifest.json'))).toHaveLength(1);
  });

  it('does not activate a publish whose files are inconsistent', async () => {
    const files = gameFiles();
    files['poe1/locales/zh-TW/stats.json'] = {
      schemaVersion: 2,
      patch: '3.29.0.1',
      locale: 'zh-TW',
      templates: ['A', 'B'],
    };
    const { dataUpdate } = setup({ [PRIMARY]: publish({ files }) });

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome['poe1/game']).toEqual({
      result: 'failed',
      reason: expect.stringContaining('stats.json (zh-TW) patch 3.29.0.1'),
    });
    expect((await dataUpdate.status())[0].source).toBe('bundled');
  });

  it('reuses byte-identical bundled files without downloading or duplicating them in storage', async () => {
    const bundled = gameFiles();
    const updated = gameFiles();
    updated['poe1/locales/zh-TW/items.json'] = { patch: '3.30.0.6', items: ['崇高石（新）'] };
    const { dataUpdate, requests, memory } = setup(
      { [PRIMARY]: publish({ files: updated }) },
      {
        readBundledFile: async (path) => {
          const entry = bundled[path];
          if (!entry) return null;
          return new TextEncoder().encode(JSON.stringify(entry)).buffer;
        },
      },
    );

    const outcome = await dataUpdate.check({ gameVersion: 'poe1' });

    expect(outcome).toEqual({ 'poe1/game': { result: 'updated' } });
    const changedHash = sha256(JSON.stringify(updated['poe1/locales/zh-TW/items.json']));
    expect(requests).toEqual([`${PRIMARY}/manifest.json`, `${PRIMARY}/blobs/${changedHash}.json`]);
    expect(blobCount(memory)).toBe(1);
    const index = memory.data.get('dataUpdate:index') as {
      batches: Record<string, { files: Record<string, string> }>;
    };
    expect(index.batches['poe1/game'].files).toEqual({
      'poe1/locales/zh-TW/items.json': changedHash,
    });
  });

  it('downloads blobs concurrently up to the configured limit', async () => {
    const site = publish();
    const mirrors = fakeMirrors({ [PRIMARY]: site });
    let inFlight = 0;
    let maxInFlight = 0;
    const delayedFetch: DataUpdateDeps['fetch'] = async (url) => {
      if (url.includes('/blobs/')) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 15));
        inFlight -= 1;
      }
      return mirrors.fetch(url);
    };
    const { dataUpdate } = setup(
      { [PRIMARY]: site },
      { fetch: delayedFetch, downloadConcurrency: 3 },
    );

    expect(await dataUpdate.check({ gameVersion: 'poe1' })).toEqual({
      'poe1/game': { result: 'updated' },
    });
    expect(maxInFlight).toBe(3);
  });

  it('fetches manifest.json only once when checking multiple game versions together', async () => {
    const poe1Files = gameFiles('3.30.0.6');
    const poe2Files = Object.fromEntries(
      Object.entries(gameFiles('0.5.5.10')).map(([path, value]) => [
        path.replace(/^poe1\//, 'poe2/'),
        value,
      ]),
    );
    const site = new Map<string, string>();
    const manifestFiles: Record<string, unknown> = {};
    for (const [batchId, group] of [
      ['poe1/game', poe1Files],
      ['poe2/game', poe2Files],
    ] as const) {
      for (const [path, value] of Object.entries(group)) {
        const text = JSON.stringify(value);
        const hash = sha256(text);
        manifestFiles[path] = { batch: batchId, sha256: hash, bytes: Buffer.byteLength(text) };
        site.set(`/blobs/${hash}.json`, text);
      }
    }
    site.set(
      '/manifest.json',
      JSON.stringify({
        manifestVersion: 1,
        generatedAt: '2026-12-10T00:00:00.000Z',
        batches: {
          'poe1/game': { builtAt: '2026-12-10T00:00:00.000Z', patch: '3.30.0.6', schemaVersion: 1 },
          'poe2/game': { builtAt: '2026-12-10T00:00:00.000Z', patch: '0.5.5.10', schemaVersion: 1 },
        },
        files: manifestFiles,
      }),
    );

    const { dataUpdate, requests } = setup(
      { [PRIMARY]: site },
      {
        enabledBatches: ['poe1/game', 'poe2/game'],
        readBundledBatches: async () => ({
          'poe1/game': { builtAt: '2026-12-01T00:00:00.000Z' },
          'poe2/game': { builtAt: '2026-12-01T00:00:00.000Z' },
        }),
      },
    );

    const outcomes = await dataUpdate.check({ gameVersions: ['poe1', 'poe2'], force: true });

    expect(outcomes).toEqual({
      'poe1/game': { result: 'updated' },
      'poe2/game': { result: 'updated' },
    });
    expect(requests.filter((url) => url.endsWith('/manifest.json'))).toHaveLength(1);
  });
});
