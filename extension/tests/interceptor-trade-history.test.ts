// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainWorldBridge } from '@/entrypoints/main-world/bridge-bootstrap';
import {
  installFetchInterceptor,
  installXhrInterceptor,
} from '@/entrypoints/main-world/network-observer';
import { resetTradeRequestIdleForTests } from '@/entrypoints/main-world/trade-request-idle';
import { parseTradeHistoryObserved } from '@/utils/event-contracts';

const HISTORY_BODY = { result: [{ item_id: 'a'.repeat(64), time: '2026-12-10T10:00:00Z' }] };
const HEADERS: Record<string, string> = {
  'x-rate-limit-account': '5:60:60,10:600:120,15:10800:3600',
  'x-rate-limit-account-state': '1:60:0,1:600:0,3:10800:0',
};

function fakeResponse(status = 200, body: unknown = HISTORY_BODY) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(HEADERS),
    clone: () => ({ json: async () => body }),
  };
}

describe('network-observer Trade history capture', () => {
  let events: Array<{ type: string; payload?: string }>;
  let bridge: MainWorldBridge;

  beforeEach(() => {
    resetTradeRequestIdleForTests();
    events = [];
    bridge = {
      dispatchEvent: (type: string, payload?: string) => events.push({ type, payload }),
      addListener: vi.fn(),
    } as unknown as MainWorldBridge;
  });

  afterEach(() => vi.unstubAllGlobals());

  const observed = () =>
    events
      .filter((event) => event.type === 'poexd-trade-history-observed')
      .map((event) => parseTradeHistoryObserved(event.payload));

  it.each([
    ['poe1', 'https://www.pathofexile.com/api/trade/history/Keepers'],
    ['poe2', 'https://www.pathofexile.com/api/trade2/history/Dawn%20of%20the%20Hunt'],
    // 官方 PoE2 history 頁實際送出的網址多一段 realm（與搜尋路由相同）
    ['poe2', 'https://www.pathofexile.com/api/trade2/history/poe2/Dawn%20of%20the%20Hunt'],
  ])('passively captures %s history responses with rate-limit headers', async (version, url) => {
    const response = fakeResponse();
    const win = { fetch: vi.fn().mockResolvedValue(response) } as unknown as Window;
    installFetchInterceptor(bridge, win);

    expect(await win.fetch(url)).toBe(response);

    expect(observed()).toEqual([
      {
        gameVersion: version,
        league: version === 'poe1' ? 'Keepers' : 'Dawn of the Hunt',
        status: 200,
        data: HISTORY_BODY,
        headers: {
          account: HEADERS['x-rate-limit-account'],
          accountState: HEADERS['x-rate-limit-account-state'],
          retryAfter: null,
        },
      },
    ]);
  });

  it('reports a 429 history response so the coordinator can back off', async () => {
    const win = {
      fetch: vi.fn().mockResolvedValue(fakeResponse(429, { error: { code: 3 } })),
    } as unknown as Window;
    installFetchInterceptor(bridge, win);

    await win.fetch('https://www.pathofexile.com/api/trade/history/Keepers');

    expect(observed()).toEqual([expect.objectContaining({ status: 429 })]);
  });

  it('does not treat search, fetch or other API calls as history', async () => {
    const win = {
      fetch: vi
        .fn()
        .mockResolvedValue({ ...fakeResponse(), clone: () => ({ json: async () => ({}) }) }),
    } as unknown as Window;
    installFetchInterceptor(bridge, win);

    await win.fetch('https://www.pathofexile.com/api/trade/data/stats');
    await win.fetch('https://www.pathofexile.com/api/trade/fetch/abc?query=x');
    await win.fetch('https://www.pathofexile.com/trade/history');

    expect(observed()).toEqual([]);
  });

  it('captures history loaded through XMLHttpRequest', async () => {
    class FakeXhr extends EventTarget {
      status = 200;
      readyState = 4;
      responseType = '';
      responseText = JSON.stringify(HISTORY_BODY);
      open() {}
      send() {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
      getResponseHeader(name: string) {
        return HEADERS[name.toLowerCase()] ?? null;
      }
    }
    const win = { XMLHttpRequest: FakeXhr } as unknown as Window;
    installXhrInterceptor(bridge, win);

    const xhr = new (win as any).XMLHttpRequest();
    xhr.open('GET', '/api/trade/history/Keepers');
    xhr.send();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(observed()).toEqual([
      expect.objectContaining({ gameVersion: 'poe1', league: 'Keepers', data: HISTORY_BODY }),
    ]);
  });
});
