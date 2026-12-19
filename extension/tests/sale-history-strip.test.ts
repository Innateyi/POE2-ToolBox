// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSaleHistoryStrip,
  isTradeHistoryPath,
} from '@/entrypoints/content/logic/sale-history-strip';
import { subscribeTradeRouteChange } from '@/entrypoints/content/logic/sale-history-capture';
import type { SalePartition } from '@/utils/market-analytics/sale-record';
import type { SaleLedgerStatus } from '@/utils/market-analytics/sale-ledger-coordinator';

const PARTITION: SalePartition = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Mercenaries',
  account: 'seller#1234',
};

function statusOf(count: number, lastSyncAt?: number): SaleLedgerStatus {
  return { count, ...(lastSyncAt ? { lastSyncAt } : {}), autoSync: { allowed: true } };
}

function setup(
  overrides: {
    pathname?: string | (() => string);
    status?: SaleLedgerStatus;
    loadStatus?: () => Promise<SaleLedgerStatus>;
  } = {},
) {
  document.body.innerHTML = '<div id="trade"><div class="history">official</div></div>';
  let changeListener: () => void = () => {};
  let routeListener: () => void = () => {};
  const stopChange = vi.fn();
  const stopRouteChange = vi.fn();
  const deps = {
    doc: document,
    pathname: () =>
      typeof overrides.pathname === 'function'
        ? overrides.pathname()
        : (overrides.pathname ?? '/trade/history'),
    loadStatus: vi.fn(overrides.loadStatus ?? (async () => overrides.status ?? statusOf(42))),
    syncNow: vi.fn(async () => ({ ok: true as const, partition: PARTITION, inserted: 3 })),
    openPage: vi.fn(async () => true),
    onChange: (listener: () => void) => {
      changeListener = listener;
      return stopChange;
    },
    onRouteChange: (listener: () => void) => {
      routeListener = listener;
      return stopRouteChange;
    },
  };
  const strip = createSaleHistoryStrip(deps);
  const root = () => document.querySelector('[data-poexd-sale-strip]')?.shadowRoot ?? null;
  return {
    deps,
    strip,
    root,
    stopChange,
    stopRouteChange,
    emitChange: () => changeListener(),
    emitRouteChange: () => routeListener(),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('isTradeHistoryPath', () => {
  it.each([
    ['/trade/history', true],
    ['/trade2/history', true],
    ['/br/trade/history', true],
    ['/trade/history/Mercenaries', true],
    ['/trade/search/Mercenaries', false],
    ['/trade2/historyx', false],
  ])('%s → %s', (path, expected) => {
    expect(isTradeHistoryPath(path)).toBe(expected);
  });
});

describe('createSaleHistoryStrip', () => {
  it('shows the archived count for the partition on the history page', async () => {
    const { deps, strip, root } = setup();
    await strip.show(PARTITION);
    expect(deps.loadStatus).toHaveBeenCalledWith(PARTITION);
    expect(root()?.textContent).toContain('42');
  });

  it('sits below the official top trade__navigation', async () => {
    const { strip } = setup();
    document.body.innerHTML =
      '<div id="trade"><div class="trade__navigation">nav</div><div class="trade__main">main</div></div>';
    await strip.show(PARTITION);
    const host = document.querySelector('[data-poexd-sale-strip]');
    expect(host?.previousElementSibling?.className).toBe('trade__navigation');
  });

  it('stays hidden off the history page', async () => {
    const { deps, strip, root } = setup({ pathname: '/trade/search/Mercenaries' });
    await strip.show(PARTITION);
    expect(deps.loadStatus).not.toHaveBeenCalled();
    expect(root()).toBeNull();
  });

  it('syncs the shown league and reports the outcome', async () => {
    const { deps, strip, root } = setup();
    await strip.show(PARTITION);
    root()?.querySelector<HTMLButtonElement>('[data-sale-strip-sync]')?.click();
    await flush();
    expect(deps.syncNow).toHaveBeenCalledWith({
      gameVersion: 'poe1',
      realm: 'international',
      league: 'Mercenaries',
    });
    expect(root()?.textContent).toContain('3');
  });

  it('opens the analytics page', async () => {
    const { deps, strip, root } = setup();
    await strip.show(PARTITION);
    root()?.querySelector<HTMLButtonElement>('[data-sale-strip-open]')?.click();
    expect(deps.openPage).toHaveBeenCalledTimes(1);
  });

  it('refreshes the count when the ledger changes', async () => {
    const { deps, strip, root, emitChange } = setup();
    await strip.show(PARTITION);
    deps.loadStatus.mockResolvedValueOnce(statusOf(50));
    emitChange();
    await flush();
    expect(root()?.textContent).toContain('50');
  });

  it('removes itself and unsubscribes all listeners when destroyed', async () => {
    const { strip, root, stopChange, stopRouteChange } = setup();
    await strip.show(PARTITION);
    strip.destroy();
    expect(root()).toBeNull();
    expect(stopChange).toHaveBeenCalledTimes(1);
    expect(stopRouteChange).toHaveBeenCalledTimes(1);
  });

  it('unmounts immediately on route change away from history and remounts when returning', async () => {
    let currentPath = '/trade/history';
    const { strip, root, emitRouteChange } = setup({ pathname: () => currentPath });
    await strip.show(PARTITION);
    expect(root()?.textContent).toContain('42');

    currentPath = '/trade/settings';
    emitRouteChange();
    expect(root()).toBeNull();

    currentPath = '/trade/history';
    emitRouteChange();
    await flush();
    expect(root()?.textContent).toContain('42');

    strip.destroy();
  });

  it('does not mount after an in-flight status load if the user already left history', async () => {
    let currentPath = '/trade/history';
    let resolveStatus!: (value: SaleLedgerStatus) => void;
    const { strip, root, emitRouteChange } = setup({
      pathname: () => currentPath,
      loadStatus: () =>
        new Promise<SaleLedgerStatus>((resolve) => {
          resolveStatus = resolve;
        }),
    });

    const pending = strip.show(PARTITION);
    currentPath = '/trade/search/poe2';
    emitRouteChange();
    resolveStatus(statusOf(42));
    await pending;

    expect(root()).toBeNull();
    strip.destroy();
  });
});

describe('subscribeTradeRouteChange', () => {
  it('deduplicates concurrent navigation events for the same pathname and cleans up', () => {
    let historyCb: () => void = () => {};
    let popstateCb: () => void = () => {};
    let navCb: () => void = () => {};
    const stopHistory = vi.fn();
    const removePopstate = vi.fn();
    const removeNav = vi.fn();
    const setIntervalSpy = vi.fn();
    const loc = { pathname: '/trade/history' };
    const listener = vi.fn();

    const stop = subscribeTradeRouteChange(listener, {
      win: {
        location: loc,
        addEventListener: (_t, fn) => {
          popstateCb = fn;
        },
        removeEventListener: removePopstate,
        setInterval: setIntervalSpy,
        clearInterval: vi.fn(),
        navigation: {
          addEventListener: (_t, fn) => {
            navCb = fn;
          },
          removeEventListener: removeNav,
        },
      },
      listenHistoryChanged: (fn) => {
        historyCb = fn;
        return stopHistory;
      },
    });

    expect(setIntervalSpy).not.toHaveBeenCalled();

    // 同一次切頁同時觸發 currententrychange + poexd-history-changed + popstate，只應通知一次
    loc.pathname = '/trade/search/poe2';
    navCb();
    historyCb();
    popstateCb();
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(stopHistory).toHaveBeenCalledTimes(1);
    expect(removePopstate).toHaveBeenCalledTimes(1);
    expect(removeNav).toHaveBeenCalledTimes(1);
  });

  it('falls back to polling when window.navigation is unavailable and clears the timer on stop', () => {
    let pollCb: () => void = () => {};
    const fakeTimer = 123 as unknown as ReturnType<typeof setInterval>;
    const clearIntervalSpy = vi.fn();
    const loc = { pathname: '/trade/history' };
    const listener = vi.fn();

    const stop = subscribeTradeRouteChange(listener, {
      win: {
        location: loc,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setInterval: (fn) => {
          pollCb = fn;
          return fakeTimer;
        },
        clearInterval: clearIntervalSpy,
      },
      listenHistoryChanged: () => () => {},
    });

    pollCb();
    expect(listener).not.toHaveBeenCalled();

    loc.pathname = '/trade/settings';
    pollCb();
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(clearIntervalSpy).toHaveBeenCalledWith(fakeTimer);
  });
});
