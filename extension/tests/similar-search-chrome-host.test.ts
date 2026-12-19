// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  createChromeSimilarHost,
  readSimilarPreferences,
  similarPreferencesPatch,
} from '@/entrypoints/content/logic/similar-search-chrome-host';
import type { TradePageRole } from '@/utils/live-search-contract';
import type { Preferences } from '@/utils/preferences';
import { DEFAULT_PREFERENCES } from '@/utils/preferences-contract';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';
import { pageSimilarBatchVisibility } from '@/utils/similar-search-ids';
import { TradeResultCache } from '@/utils/trade-result-cache';

const RATES = { primary: 'chaos', rates: { divine: 150 } } as unknown as CurrencyRateSnapshot;

function hostFor(
  options: {
    version?: 'poe1' | 'poe2';
    pageRole?: TradePageRole;
    supportsPriceConversion?: boolean;
    loadRates?: (league: string) => Promise<CurrencyRateSnapshot | undefined>;
    preferences?: Partial<Preferences>;
  } = {},
) {
  const update = vi.fn();
  const loadRates = options.loadRates ?? vi.fn(async () => RATES);
  const { host, dispose } = createChromeSimilarHost({
    version: options.version ?? 'poe1',
    ...(options.pageRole ? { pageRole: options.pageRole } : {}),
    cache: new TradeResultCache(),
    preferences: { read: () => ({ ...DEFAULT_PREFERENCES, ...options.preferences }), update },
    getLeague: () => 'Standard',
    loadRates,
    isPriceConversionSupported: () => options.supportsPriceConversion ?? true,
  });
  return { host, dispose, update, loadRates };
}

describe('找相似偏好 ↔ 擴充偏好', () => {
  it('讀取時對應到工作階段的偏好欄位', () => {
    expect(
      readSimilarPreferences({
        ...DEFAULT_PREFERENCES,
        similarSearchTolerance: 70,
        similarSearchScope: 'base',
        similarSearchWeaponMode: 'none',
        similarSearchCompareDefences: false,
      }),
    ).toMatchObject({ tolerance: 70, scope: 'base', weaponMode: 'none', compareDefences: false });
  });

  it('寫回時只帶變動的欄位', () => {
    expect(similarPreferencesPatch({ tolerance: 90 })).toEqual({ similarSearchTolerance: 90 });
    expect(similarPreferencesPatch({ compareDefences: false })).toEqual({
      similarSearchCompareDefences: false,
    });
    expect(similarPreferencesPatch({})).toEqual({});
  });

  it('host 的偏好寫回經過擴充偏好的 update', () => {
    const { host, update } = hostFor();
    host.page.savePreferences?.({ scope: 'category' });
    expect(update).toHaveBeenCalledWith({ similarSearchScope: 'category' });
  });
});

describe('createChromeSimilarHost', () => {
  it('神聖石與基準通貨換算共用同一次匯率請求', async () => {
    const { host, loadRates } = hostFor();
    const [toDivine, toBase] = await Promise.all([
      host.assets.loadPriceInDivine?.('Standard'),
      host.assets.loadPriceInBase?.('Standard'),
    ]);
    expect(loadRates).toHaveBeenCalledTimes(1);
    expect(toDivine?.('chaos', 300)).toBe(2);
    expect(toBase?.('divine', 1)).toBe(150);
  });

  it('不支援價格換算的服務不抓匯率，也不提供換算', async () => {
    const { host, loadRates } = hostFor({ supportsPriceConversion: false });
    expect(await host.assets.loadPriceInDivine?.('Standard')).toBeUndefined();
    expect(await host.assets.loadPriceInBase?.('Standard')).toBeUndefined();
    expect(loadRates).not.toHaveBeenCalled();
  });

  it('只有 PoE 1 會以基底推算來源物品的武器數值', () => {
    expect(hostFor({ version: 'poe1' }).host.assets.prepareSource).toBeTypeOf('function');
    expect(hostFor({ version: 'poe2' }).host.assets.prepareSource).toBeUndefined();
  });

  it('線上搜尋主控台沒有販售狀態可讀', async () => {
    const { host } = hostFor({ pageRole: 'live-search-primary' });
    expect(await host.page.readStatus()).toBeUndefined();
  });

  it('合成批次的可見狀態接上結果看板讀取的頁面 adapter', () => {
    const { host, dispose } = hostFor();
    expect(host.store.visibility).toBe(pageSimilarBatchVisibility);
    dispose();
  });
});
