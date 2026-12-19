import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadExtensionJson, resetExtensionJsonCacheForTests } from '@/utils/extension-json-cache';

function stubFetch(handler: (url: string) => unknown | Promise<unknown>) {
  const fetchMock = vi.fn(async (url: string) => {
    const body = await handler(url);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('loadExtensionJson', () => {
  it('shares one request between concurrent callers', async () => {
    const fetchMock = stubFetch(() => ({ items: ['a'] }));

    const [left, right] = await Promise.all([
      loadExtensionJson('json/poe1/locales/en/items.json'),
      loadExtensionJson('json/poe1/locales/en/items.json'),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(left).toBe(right);
  });

  it('reuses parsed data while it is still held', async () => {
    const fetchMock = stubFetch(() => ({ items: ['a'] }));

    const first = await loadExtensionJson('json/a.json');
    const second = await loadExtensionJson('json/a.json');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it('resolves the asset through chrome.runtime.getURL', async () => {
    const fetchMock = stubFetch(() => ({}));
    vi.stubGlobal('chrome', {
      runtime: { getURL: (path: string) => `chrome-extension://id${path}` },
    });

    await loadExtensionJson('json/b.json');

    expect(fetchMock).toHaveBeenCalledWith('chrome-extension://id/json/b.json');
  });

  it('deep-freezes shared data so no caller can mutate it for the others', async () => {
    stubFetch(() => ({ stats: { id: ['text'] } }));

    const data = (await loadExtensionJson('json/c.json')) as { stats: { id: string[] } };

    expect(Object.isFrozen(data)).toBe(true);
    expect(Object.isFrozen(data.stats)).toBe(true);
    expect(Object.isFrozen(data.stats.id)).toBe(true);
    expect(() => data.stats.id.push('x')).toThrow(TypeError);
  });

  it('rejects on HTTP errors and retries on the next call', async () => {
    let ok = false;
    const fetchMock = stubFetch(() => (ok ? { ok: true } : new Response(null, { status: 404 })));

    await expect(loadExtensionJson('json/d.json')).rejects.toThrow('json/d.json: HTTP 404');
    ok = true;
    await expect(loadExtensionJson('json/d.json')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('loadExtensionJson with a Data Update', () => {
  const HASH_A = 'a'.repeat(64);
  const HASH_B = 'b'.repeat(64);

  function stubStorage(initial: Record<string, unknown>) {
    const data: Record<string, unknown> = { ...initial };
    const get = vi.fn(async (keys: string[]) =>
      Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]])),
    );
    vi.stubGlobal('chrome', {
      runtime: { getURL: (path: string) => `chrome-extension://id${path}` },
      storage: { local: { get } },
    });
    return { data, get };
  }

  const indexWith = (files: Record<string, string>) => ({
    version: 1,
    batches: {
      'poe1/game': {
        builtAt: '2026-12-10T00:00:00.000Z',
        schemaVersion: 1,
        mirror: 'https://primary.example',
        files,
      },
    },
  });

  afterEach(() => resetExtensionJsonCacheForTests());

  it('reads a file of an active batch from the Data Update instead of the package', async () => {
    const fetchMock = stubFetch(() => ({ items: ['bundled'] }));
    stubStorage({
      'dataUpdate:index': indexWith({ 'poe1/locales/zh-TW/items.json': HASH_A }),
      [`dataUpdate:blob:${HASH_A}`]: JSON.stringify({ items: ['開創者的崇高石'] }),
    });

    const data = await loadExtensionJson('json/poe1/locales/zh-TW/items.json');

    expect(data).toEqual({ items: ['開創者的崇高石'] });
    expect(Object.isFrozen(data)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the package for paths outside every active batch', async () => {
    const fetchMock = stubFetch(() => ({ filters: 'bundled' }));
    stubStorage({
      'dataUpdate:index': indexWith({ 'poe1/locales/zh-TW/items.json': HASH_A }),
      [`dataUpdate:blob:${HASH_A}`]: '{}',
    });

    await expect(loadExtensionJson('json/poe1/locales/zh-TW/trade-filters.json')).resolves.toEqual({
      filters: 'bundled',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the package when the stored file is missing or corrupt', async () => {
    stubFetch(() => ({ items: ['bundled'] }));
    stubStorage({
      'dataUpdate:index': indexWith({
        'poe1/locales/en/items.json': HASH_A,
        'poe1/locales/zh-TW/items.json': HASH_B,
      }),
      [`dataUpdate:blob:${HASH_B}`]: '{not json',
    });

    await expect(loadExtensionJson('json/poe1/locales/en/items.json')).resolves.toEqual({
      items: ['bundled'],
    });
    await expect(loadExtensionJson('json/poe1/locales/zh-TW/items.json')).resolves.toEqual({
      items: ['bundled'],
    });
  });

  it('keeps using the index it first read for the rest of the page', async () => {
    stubFetch(() => ({ items: ['bundled'] }));
    const storage = stubStorage({ 'dataUpdate:index': indexWith({}) });
    await loadExtensionJson('json/poe1/locales/en/items.json');

    storage.data['dataUpdate:index'] = indexWith({ 'poe1/locales/zh-TW/items.json': HASH_A });
    storage.data[`dataUpdate:blob:${HASH_A}`] = JSON.stringify({ items: ['新'] });

    await expect(loadExtensionJson('json/poe1/locales/zh-TW/items.json')).resolves.toEqual({
      items: ['bundled'],
    });
  });

  it('reads the package when the extension has no storage access', async () => {
    const fetchMock = stubFetch(() => ({ items: ['bundled'] }));
    vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => path } });

    await expect(loadExtensionJson('json/poe1/locales/en/items.json')).resolves.toEqual({
      items: ['bundled'],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
