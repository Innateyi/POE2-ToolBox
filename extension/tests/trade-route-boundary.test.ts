// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTradePagePath, watchTradeRouteBoundary } from '@/utils/trade-route-boundary';

describe('isTradePagePath', () => {
  it('recognises trade routes on both domains and nothing else', () => {
    for (const path of [
      '/trade',
      '/trade/search/poe2/Standard',
      '/trade2',
      '/trade2/exchange/poe2',
    ]) {
      expect(isTradePagePath(path)).toBe(true);
    }
    for (const path of [
      '/',
      '/home',
      '/forum/view-thread/1',
      '/tradehouse',
      '/news/trade',
      '//trade',
      '//trade2/search',
    ]) {
      expect(isTradePagePath(path)).toBe(false);
    }
  });
});

describe('watchTradeRouteBoundary', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    history.replaceState(null, '', '/home');
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('reloads once when an in-site navigation enters the trade from another page', () => {
    const reload = vi.fn();
    const stop = watchTradeRouteBoundary({ insideTrade: false, reload });

    history.pushState(null, '', '/news');
    vi.advanceTimersByTime(1000);
    expect(reload).not.toHaveBeenCalled();

    history.pushState(null, '', '/trade');
    vi.advanceTimersByTime(1000);
    history.pushState(null, '', '/trade/search/poe2');
    vi.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('reloads on the trade page as soon as the official router leaves the trade', () => {
    history.replaceState(null, '', '/trade/search/poe2');
    const reload = vi.fn();
    let notify = () => {};
    watchTradeRouteBoundary({
      insideTrade: true,
      reload,
      subscribe: (onChange) => {
        notify = onChange;
        return () => {};
      },
    });

    history.pushState(null, '', '/trade/exchange/poe2');
    notify();
    expect(reload).not.toHaveBeenCalled();

    history.pushState(null, '', '/home');
    notify();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reacts to back/forward navigation and stops watching when asked', () => {
    history.replaceState(null, '', '/trade');
    const reload = vi.fn();
    const stop = watchTradeRouteBoundary({ insideTrade: true, reload });

    stop();
    history.replaceState(null, '', '/home');
    window.dispatchEvent(new PopStateEvent('popstate'));
    vi.advanceTimersByTime(1000);
    expect(reload).not.toHaveBeenCalled();

    history.replaceState(null, '', '/trade');
    const reloadAgain = vi.fn();
    const stopAgain = watchTradeRouteBoundary({ insideTrade: true, reload: reloadAgain });
    history.replaceState(null, '', '/home');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(reloadAgain).toHaveBeenCalledTimes(1);
    stopAgain();
  });

  it('never reloads when the initial pathname disagrees with insideTrade', () => {
    history.replaceState(null, '', '/tradehouse');
    const reloadFromTrade = vi.fn();
    let notify = () => {};
    const stopTrade = watchTradeRouteBoundary({
      insideTrade: true,
      reload: reloadFromTrade,
      subscribe: (onChange) => {
        notify = onChange;
        return () => {};
      },
    });
    notify();
    window.dispatchEvent(new PopStateEvent('popstate'));
    vi.advanceTimersByTime(1000);
    expect(reloadFromTrade).not.toHaveBeenCalled();
    stopTrade();

    history.replaceState(null, '', '/Trade');
    const reloadFromEntry = vi.fn();
    const stopEntry = watchTradeRouteBoundary({ insideTrade: false, reload: reloadFromEntry });
    vi.advanceTimersByTime(1000);
    expect(reloadFromEntry).not.toHaveBeenCalled();
    stopEntry();
  });

  it('stops propagation on cross-boundary anchor clicks so the browser navigates natively', () => {
    const reload = vi.fn();
    const stop = watchTradeRouteBoundary({ insideTrade: false, reload });

    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/trade');
    const label = document.createElement('span');
    label.textContent = 'Trade';
    anchor.appendChild(label);
    document.body.appendChild(anchor);

    const routerHandler = vi.fn((event: MouseEvent) => event.preventDefault());
    anchor.addEventListener('click', routerHandler);

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    label.dispatchEvent(clickEvent);

    expect(routerHandler).not.toHaveBeenCalled();
    expect(clickEvent.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    stop();
    label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(routerHandler).toHaveBeenCalledTimes(1);
  });

  it('stops propagation when leaving trade via an anchor link', () => {
    history.replaceState(null, '', '/trade/search/poe2');
    const stop = watchTradeRouteBoundary({ insideTrade: true, reload: vi.fn() });

    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/home');
    document.body.appendChild(anchor);
    const routerHandler = vi.fn((event: MouseEvent) => event.preventDefault());
    anchor.addEventListener('click', routerHandler);

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(clickEvent);

    expect(routerHandler).not.toHaveBeenCalled();
    expect(clickEvent.defaultPrevented).toBe(false);
    stop();
  });

  it('ignores same-side, modified, new-tab, download, hash, and cross-origin anchor clicks', () => {
    const stop = watchTradeRouteBoundary({ insideTrade: false, reload: vi.fn() });

    const cases: Array<{
      href: string;
      attrs?: Record<string, string>;
      init?: MouseEventInit;
    }> = [
      { href: '/news' },
      { href: '/trade', init: { ctrlKey: true } },
      { href: '/trade', init: { metaKey: true } },
      { href: '/trade', init: { shiftKey: true } },
      { href: '/trade', init: { altKey: true } },
      { href: '/trade', init: { button: 1 } },
      { href: '/trade', attrs: { target: '_blank' } },
      { href: '/trade', attrs: { download: '' } },
      { href: '#trade' },
      { href: 'https://example.com/trade' },
    ];

    for (const testCase of cases) {
      const anchor = document.createElement('a');
      anchor.setAttribute('href', testCase.href);
      for (const [key, value] of Object.entries(testCase.attrs ?? {})) {
        anchor.setAttribute(key, value);
      }
      document.body.appendChild(anchor);
      const handler = vi.fn((event: MouseEvent) => event.preventDefault());
      anchor.addEventListener('click', handler);

      anchor.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          ...testCase.init,
        }),
      );
      expect(handler).toHaveBeenCalledTimes(1);
    }

    stop();
  });

  it('lets later document capture guards (such as Live Search console protection) cancel navigation', () => {
    history.replaceState(null, '', '/trade/search/poe2');
    const stop = watchTradeRouteBoundary({ insideTrade: true, reload: vi.fn() });

    const consoleGuard = vi.fn((event: MouseEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      event.stopPropagation();
    });
    document.addEventListener('click', consoleGuard, true);

    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/home');
    document.body.appendChild(anchor);
    const routerHandler = vi.fn();
    anchor.addEventListener('click', routerHandler);

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(clickEvent);

    expect(consoleGuard).toHaveBeenCalledTimes(1);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(routerHandler).not.toHaveBeenCalled();

    document.removeEventListener('click', consoleGuard, true);
    stop();
  });

  it('uses Navigation API currententrychange when available and calls stop() before default reload()', () => {
    const callOrder: string[] = [];
    const navListeners: Array<() => void> = [];
    const addNavListener = vi.fn((_type: 'currententrychange', listener: () => void) => {
      navListeners.push(listener);
    });
    const removeNavListener = vi.fn();
    const setIntervalSpy = vi.fn();
    const location = {
      pathname: '/home',
      href: 'https://pathofexile2.com/home',
      origin: 'https://pathofexile2.com',
      reload: vi.fn(() => callOrder.push('reload')),
    };
    const fakeWin = {
      location,
      document,
      stop: vi.fn(() => callOrder.push('stop')),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setInterval: setIntervalSpy,
      clearInterval: vi.fn(),
      navigation: {
        addEventListener: addNavListener,
        removeEventListener: removeNavListener,
      },
    } as unknown as Window & {
      navigation: {
        addEventListener(type: 'currententrychange', listener: () => void): void;
        removeEventListener(type: 'currententrychange', listener: () => void): void;
      };
    };

    const stop = watchTradeRouteBoundary({ insideTrade: false, win: fakeWin });

    expect(addNavListener).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).not.toHaveBeenCalled();

    location.pathname = '/news';
    location.href = 'https://pathofexile2.com/news';
    navListeners[0]?.();
    expect(callOrder).toEqual([]);

    location.pathname = '/trade';
    location.href = 'https://pathofexile2.com/trade';
    navListeners[0]?.();
    expect(callOrder).toEqual(['stop', 'reload']);
    expect(removeNavListener).toHaveBeenCalledTimes(1);

    stop();
  });

  it('reloads when switching between different locale prefixes inside trade, but ignores /trade <-> /en/trade and non-trade locale switches', () => {
    history.replaceState(null, '', '/trade/search/poe2');
    const reload = vi.fn();
    let notify = () => {};
    const stop = watchTradeRouteBoundary({
      insideTrade: true,
      reload,
      subscribe: (onChange) => {
        notify = onChange;
        return () => {};
      },
    });

    // /trade 與 /en/trade 同屬英文區，不需重載
    history.pushState(null, '', '/en/trade/search/poe2');
    notify();
    expect(reload).not.toHaveBeenCalled();

    // 切到 /br/trade 需重載讓市集漢化與頁面語系重新初始化
    history.pushState(null, '', '/br/trade/search/poe2');
    notify();
    expect(reload).toHaveBeenCalledTimes(1);
    stop();

    // 非市集頁內切換語系（/home -> /br/home）不應觸發重載
    history.replaceState(null, '', '/home');
    const nonTradeReload = vi.fn();
    const stopNonTrade = watchTradeRouteBoundary({ insideTrade: false, reload: nonTradeReload });
    history.pushState(null, '', '/br/home');
    vi.advanceTimersByTime(1000);
    expect(nonTradeReload).not.toHaveBeenCalled();
    stopNonTrade();
  });
});
