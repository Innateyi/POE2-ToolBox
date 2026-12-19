import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataUpdate } from '@/utils/data-update';

const handlers = new Map<string, (message: { data: unknown }) => unknown>();

vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: {
    onMessage: (type: string, handler: (message: { data: unknown }) => unknown) => {
      handlers.set(type, handler);
      return () => handlers.delete(type);
    },
  },
}));

const { registerDataUpdateBackgroundHandlers } = await import('@/utils/data-update-background');

type ChangeListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

function stubChrome() {
  const data = new Map<string, unknown>();
  const listeners: ChangeListener[] = [];
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (keys: string[]) =>
          Object.fromEntries(
            keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)]),
          ),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) data.set(key, value);
        },
      },
      onChanged: { addListener: (listener: ChangeListener) => listeners.push(listener) },
    },
  });
  return {
    data,
    change: (key: string, newValue: unknown) => {
      for (const listener of listeners) listener({ [key]: { newValue } }, 'local');
    },
  };
}

function fakeDataUpdate() {
  return {
    check: vi.fn(async () => ({})),
    status: vi.fn(async () => [{ batch: 'poe1/game' as const, source: 'bundled' as const }]),
    reset: vi.fn(async () => undefined),
    prune: vi.fn(async () => undefined),
  } satisfies DataUpdate;
}

const send = async (type: string, data?: unknown) => handlers.get(type)!({ data });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Data Update background wiring', () => {
  beforeEach(() => {
    handlers.clear();
  });

  it('only prunes on service worker start, without checking', async () => {
    stubChrome();
    const dataUpdate = fakeDataUpdate();

    registerDataUpdateBackgroundHandlers(dataUpdate);
    await settle();

    expect(dataUpdate.prune).toHaveBeenCalledOnce();
    expect(dataUpdate.check).not.toHaveBeenCalled();
  });

  it('checks the game version of an opened Trade page and remembers it for "check now"', async () => {
    stubChrome();
    const dataUpdate = fakeDataUpdate();
    dataUpdate.check.mockResolvedValue({ 'poe2/game': { result: 'up-to-date' } });
    registerDataUpdateBackgroundHandlers(dataUpdate);

    await send('dataUpdate:tradePageOpened', { gameVersion: 'poe2' });
    await settle();
    expect(dataUpdate.check).toHaveBeenCalledWith({ gameVersion: 'poe2' });

    const report = await send('dataUpdate:checkNow');
    expect(dataUpdate.check).toHaveBeenLastCalledWith({ gameVersion: 'poe2', force: true });
    expect(report).toEqual({
      enabled: true,
      batches: [{ batch: 'poe1/game', source: 'bundled' }],
      outcomes: { 'poe2/game': { result: 'up-to-date' } },
    });
  });

  it('checks the requested game version on "check now" even before tradePageOpened ran', async () => {
    stubChrome();
    const dataUpdate = fakeDataUpdate();
    dataUpdate.check.mockResolvedValue({ 'poe1/game': { result: 'updated' } });
    registerDataUpdateBackgroundHandlers(dataUpdate);

    const report = await send('dataUpdate:checkNow', { gameVersion: 'poe1' });
    expect(dataUpdate.check).toHaveBeenCalledWith({ gameVersion: 'poe1', force: true });
    expect(report).toEqual({
      enabled: true,
      batches: [{ batch: 'poe1/game', source: 'bundled' }],
      outcomes: { 'poe1/game': { result: 'updated' } },
    });
  });

  it('checks all remembered game versions in a single check call on "check now"', async () => {
    stubChrome();
    const dataUpdate = fakeDataUpdate();
    dataUpdate.check.mockResolvedValue({
      'poe1/game': { result: 'up-to-date' },
      'poe2/game': { result: 'updated' },
    });
    registerDataUpdateBackgroundHandlers(dataUpdate);

    await send('dataUpdate:tradePageOpened', { gameVersion: 'poe1' });
    await settle();
    await send('dataUpdate:tradePageOpened', { gameVersion: 'poe2' });
    await settle();
    dataUpdate.check.mockClear();

    const report = await send('dataUpdate:checkNow');
    expect(dataUpdate.check).toHaveBeenCalledOnce();
    expect(dataUpdate.check).toHaveBeenCalledWith({
      gameVersions: ['poe1', 'poe2'],
      force: true,
    });
    expect(report).toMatchObject({
      outcomes: {
        'poe1/game': { result: 'up-to-date' },
        'poe2/game': { result: 'updated' },
      },
    });
  });

  it('ignores a Trade page message without a known game version', async () => {
    stubChrome();
    const dataUpdate = fakeDataUpdate();
    registerDataUpdateBackgroundHandlers(dataUpdate);

    await send('dataUpdate:tradePageOpened', { gameVersion: 'poe3' });
    await settle();

    expect(dataUpdate.check).not.toHaveBeenCalled();
  });

  it('returns to Bundled Data when the preference is turned off', async () => {
    const chromeStub = stubChrome();
    const dataUpdate = fakeDataUpdate();
    registerDataUpdateBackgroundHandlers(dataUpdate);

    chromeStub.data.set('enableDataUpdate', false);
    chromeStub.change('enableDataUpdate', false);
    await settle();

    expect(dataUpdate.reset).toHaveBeenCalledOnce();
    expect(await send('dataUpdate:status')).toMatchObject({ enabled: false });
  });
});
