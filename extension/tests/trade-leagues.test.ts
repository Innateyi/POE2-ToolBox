import { describe, expect, it, vi } from 'vitest';
import { fetchTradeLeagues } from '@/utils/trade-leagues';
import { setActiveDisplayLocale, resetI18nStateForTests } from '@/utils/i18n';

describe('Trade league discovery', () => {
  it('loads only PC leagues from the current PoE1 market endpoint', async () => {
    const http = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        result: [
          { id: 'Allflame', text: 'Allflame', realm: 'pc' },
          { id: 'Allflame', text: 'Allflame', realm: 'xbox' },
          { id: 'Standard', text: 'Standard', realm: 'pc' },
        ],
      }),
    }));

    await expect(fetchTradeLeagues('poe1', http)).resolves.toEqual([
      { id: 'Allflame', text: 'Allflame' },
      { id: 'Standard', text: 'Standard' },
    ]);
    expect(http).toHaveBeenCalledWith('/api/trade/data/leagues', { credentials: 'same-origin' });
  });

  it('loads the PoE2 realm from the PoE2 market endpoint', async () => {
    const http = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        result: [
          { id: 'Runes of Aldur', text: 'Runes of Aldur', realm: 'poe2' },
          { id: 'Standard', text: 'Standard', realm: 'pc' },
        ],
      }),
    }));

    await expect(fetchTradeLeagues('poe2', http)).resolves.toEqual([
      { id: 'Runes of Aldur', text: 'Runes of Aldur' },
    ]);
    expect(http).toHaveBeenCalledWith('/api/trade2/data/leagues', { credentials: 'same-origin' });
  });

  it('uses /internal-api/content/trade on pathofexile2.com and its subdomains to avoid DPoP 401', async () => {
    const http = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        context: {
          realm: 'poe2',
          leagues: [
            { id: 'Conquerors of Wraeclast', text: 'Conquerors of Wraeclast', realm: 'poe2' },
            { id: 'Standard', text: 'Standard', realm: 'poe2' },
            { id: 'Standard', text: 'Standard', realm: 'pc' },
          ],
        },
      }),
    }));

    for (const hostname of ['pathofexile2.com', 'www.pathofexile2.com']) {
      await expect(fetchTradeLeagues('poe2', http, { hostname })).resolves.toEqual([
        { id: 'Conquerors of Wraeclast', text: 'Conquerors of Wraeclast' },
        { id: 'Standard', text: 'Standard' },
      ]);
    }
    expect(http).toHaveBeenCalledTimes(2);
    expect(http).toHaveBeenNthCalledWith(1, '/internal-api/content/trade', {
      credentials: 'same-origin',
    });
    expect(http).toHaveBeenNthCalledWith(2, '/internal-api/content/trade', {
      credentials: 'same-origin',
    });
  });

  it('falls back to /internal-api/content/trade when a PoE2 /data/leagues endpoint returns 401', async () => {
    const http = vi.fn(async (url: string) => {
      if (url === '/api/trade/data/leagues') {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: { code: 8, message: 'Unauthorized' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          context: {
            leagues: [
              { id: 'Conquerors of Wraeclast', text: 'Conquerors of Wraeclast', realm: 'poe2' },
            ],
          },
        }),
      };
    });

    await expect(
      fetchTradeLeagues('poe2', http, { hostname: 'poe2.kakaogames.com' }),
    ).resolves.toEqual([{ id: 'Conquerors of Wraeclast', text: 'Conquerors of Wraeclast' }]);
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      '/api/trade/data/leagues',
      '/internal-api/content/trade',
    ]);
  });

  it('rejects cleanly when the league endpoint hangs past timeoutMs', async () => {
    const hangingHttp = vi.fn(() => new Promise<Response>(() => {}));

    await expect(fetchTradeLeagues('poe1', hangingHttp, 25)).rejects.toThrow('市集聯盟讀取逾時');
  });

  it('aborts native fetch signal and localizes timeout error when response.json() hangs', async () => {
    let capturedSignal: AbortSignal | undefined;
    const stalledJsonFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal as AbortSignal | undefined;
      return {
        ok: true,
        status: 200,
        json: () => new Promise<unknown>(() => {}),
      } as unknown as Response;
    });

    vi.stubGlobal('fetch', stalledJsonFetch);
    setActiveDisplayLocale('en');
    try {
      await expect(fetchTradeLeagues('poe1', undefined, 25)).rejects.toThrow(
        'Timed out while loading leagues',
      );
      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      resetI18nStateForTests();
    }
  });
});
