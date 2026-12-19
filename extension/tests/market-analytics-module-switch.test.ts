import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick } from 'vue';
import { useMarketAnalyticsModuleSwitch } from '@/components/market-analytics/useMarketAnalyticsModuleSwitch';
import { createChromeTradeTabRelay } from '@/utils/market-analytics/background';
import { isMarketAnalyticsModuleEnabled } from '@/utils/market-analytics/module-switch';
import {
  createInMemoryPreferencesStorage,
  createPreferencesModule,
  type PreferencesLoadOutcome,
} from '@/utils/preferences';
import type { PoeVersion } from '@/utils/trade-context';

function createLoader(stored: Record<string, unknown> = {}) {
  const storage = createInMemoryPreferencesStorage(stored);
  const modules = new Map<PoeVersion, Promise<PreferencesLoadOutcome>>();
  const load = (version: PoeVersion) => {
    let pending = modules.get(version);
    if (!pending) {
      pending = createPreferencesModule(version, storage);
      modules.set(version, pending);
    }
    return pending;
  };
  const update = async (version: PoeVersion, enabled: boolean) => {
    const outcome = await load(version);
    if (!outcome.ok) throw new Error('preferences failed to load');
    await outcome.value.update({ sidebarModuleMarketAnalytics: enabled });
  };
  return { load, update };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isMarketAnalyticsModuleEnabled', () => {
  it('reads the per-version switch', async () => {
    const { load } = createLoader({ sidebarModuleMarketAnalytics_poe2: false });
    await expect(isMarketAnalyticsModuleEnabled('poe1', load)).resolves.toBe(true);
    await expect(isMarketAnalyticsModuleEnabled('poe2', load)).resolves.toBe(false);
  });

  it('treats unreadable preferences as on', async () => {
    const failing = vi.fn(async () => {
      throw new Error('storage unavailable');
    });
    await expect(isMarketAnalyticsModuleEnabled('poe1', failing)).resolves.toBe(true);
    const notOk = vi.fn(async (): Promise<PreferencesLoadOutcome> => ({
      ok: false,
      error: { code: 'unavailable', message: 'nope' },
    }));
    await expect(isMarketAnalyticsModuleEnabled('poe1', notOk)).resolves.toBe(true);
  });
});

describe('createChromeTradeTabRelay', () => {
  it('skips trade tabs whose game version has the module off without asking them', async () => {
    vi.stubGlobal('chrome', {
      tabs: {
        query: vi.fn(async () => [
          { id: 1, url: 'https://www.pathofexile.com/trade/search/Standard' },
          { id: 2, url: 'https://www.pathofexile.com/trade2/search/poe2/Standard' },
          { id: 3, url: 'https://www.pathofexile.com/trade2/history' },
        ]),
      },
    });
    const sendMessage = vi.fn(async (_type: string, _data: unknown, tabId: number) =>
      tabId === 1
        ? { gameVersion: 'poe1', league: 'Standard', account: 'me#1' }
        : { gameVersion: 'poe2', league: 'Standard', account: 'me#1' },
    );
    const isModuleEnabled = vi.fn(async (version: PoeVersion) => version === 'poe1');
    const relay = createChromeTradeTabRelay({ sendMessage } as any, isModuleEnabled);

    const tabs = await relay.listTabs();

    expect(tabs.map((tab) => tab.tabId)).toEqual([1]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith('marketAnalytics:describeTab', undefined, 1);
    // 同一次列舉每個版本只讀一次設定
    expect(isModuleEnabled).toHaveBeenCalledTimes(2);
  });
});

describe('useMarketAnalyticsModuleSwitch', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    await nextTick();
  };

  it('is on while either game version has the module on and follows changes', async () => {
    const { load, update } = createLoader({ sidebarModuleMarketAnalytics_poe1: false });
    const scope = effectScope();
    const { enabled } = scope.run(() => useMarketAnalyticsModuleSwitch(load))!;
    expect(enabled.value).toBeNull();

    await vi.waitFor(() => expect(enabled.value).toBe(true));
    await update('poe2', false);
    await vi.waitFor(() => expect(enabled.value).toBe(false));
    await update('poe1', true);
    await vi.waitFor(() => expect(enabled.value).toBe(true));

    scope.stop();
    await update('poe1', false);
    await settle();
    expect(enabled.value).toBe(true);
  });

  it('treats a version whose preferences cannot be read as on', async () => {
    const { load } = createLoader({ sidebarModuleMarketAnalytics_poe1: false });
    const flaky = (version: PoeVersion) =>
      version === 'poe2' ? Promise.reject(new Error('storage unavailable')) : load(version);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const scope = effectScope();
    const { enabled } = scope.run(() => useMarketAnalyticsModuleSwitch(flaky))!;

    await vi.waitFor(() => expect(enabled.value).toBe(true));
    scope.stop();
  });
});
