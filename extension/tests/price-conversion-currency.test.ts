import { describe, expect, it } from 'vitest';
import {
  compareListingPrice,
  getConversionCurrencyOptions,
  listMainCurrencyPrices,
  parseCurrencyRateSnapshot,
  resolveDefaultPriceFilterCurrency,
  resolveReadableConvertedPrice,
} from '@/utils/price-comparison';

const poe1Rates = parseCurrencyRateSnapshot({
  core: { primary: 'chaos' },
  lines: [
    { id: 'chaos', primaryValue: 1 },
    { id: 'divine', primaryValue: 200 },
    { id: 'alteration', primaryValue: 0.5 },
  ],
});

// 1 D = 8 C, 1 C = 50 Ex：混沌本位
const poe2Rates = parseCurrencyRateSnapshot({
  core: { primary: 'divine' },
  lines: [
    { id: 'chaos', primaryValue: 0.125 },
    { id: 'divine', primaryValue: 1 },
    { id: 'exalted', primaryValue: 0.0025 },
    { id: 'alch', primaryValue: 0.005 },
  ],
});

describe('Conversion Currency', () => {
  it('offers auto plus the main currencies of each game version', () => {
    expect(getConversionCurrencyOptions('poe1')).toEqual(['auto', 'chaos', 'divine']);
    expect(getConversionCurrencyOptions('poe2')).toEqual(['auto', 'exalted', 'chaos', 'divine']);
  });

  it('converts sub-divine Divine Orb listings in auto mode like any other currency', () => {
    expect(
      compareListingPrice('poe1', poe1Rates, {
        amount: 0.5,
        currency: 'divine',
      }),
    ).toEqual({
      amount: 100,
      currency: 'chaos',
    });
    expect(
      compareListingPrice('poe2', poe2Rates, {
        amount: 0.5,
        currency: 'divine',
      }),
    ).toEqual({
      amount: 4,
      currency: 'chaos',
    });
    expect(compareListingPrice('poe1', poe1Rates, { amount: 2, currency: 'divine' })).toBeNull();
  });

  it('shows every listing in a fixed currency regardless of its value', () => {
    expect(
      compareListingPrice('poe1', poe1Rates, { amount: 50, currency: 'chaos' }, 'divine'),
    ).toEqual({ amount: 0.25, currency: 'divine' });
    expect(
      compareListingPrice('poe1', poe1Rates, { amount: 3, currency: 'divine' }, 'chaos'),
    ).toEqual({ amount: 600, currency: 'chaos' });
    expect(
      compareListingPrice('poe2', poe2Rates, { amount: 2, currency: 'divine' }, 'exalted'),
    ).toEqual({ amount: 800, currency: 'exalted' });
  });

  it('omits the Converted Price when the listing is already in the fixed currency', () => {
    expect(
      compareListingPrice('poe1', poe1Rates, { amount: 500, currency: 'chaos' }, 'chaos'),
    ).toBeNull();
  });

  it('falls back to auto when the fixed currency is unavailable', () => {
    const withoutExalted = parseCurrencyRateSnapshot({
      core: { primary: 'divine' },
      lines: [
        { id: 'chaos', primaryValue: 0.125 },
        { id: 'divine', primaryValue: 1 },
      ],
    });
    expect(
      compareListingPrice('poe2', withoutExalted, { amount: 16, currency: 'chaos' }, 'exalted'),
    ).toEqual({ amount: 2, currency: 'divine' });
    // PoE 1 沒有崇高石換算單位，視為自動
    expect(
      compareListingPrice('poe1', poe1Rates, { amount: 10, currency: 'alteration' }, 'exalted'),
    ).toEqual({ amount: 5, currency: 'chaos' });
  });

  it('shows Result Board totals in the fixed currency, including PoE 1', () => {
    expect(resolveReadableConvertedPrice(300, 'chaos', poe1Rates, 'poe1', 'divine')).toEqual({
      amount: 1.5,
      currency: 'divine',
    });
    expect(resolveReadableConvertedPrice(0.5, 'divine', poe2Rates, 'poe2', 'exalted')).toEqual({
      amount: 200,
      currency: 'exalted',
    });
    expect(resolveReadableConvertedPrice(300, 'chaos', poe1Rates, 'poe1')).toEqual({
      amount: 300,
      currency: 'chaos',
    });
  });

  it('defaults the price range currency to the fixed currency', () => {
    expect(resolveDefaultPriceFilterCurrency('poe1', poe1Rates, 50, 'divine')).toBe('divine');
    expect(resolveDefaultPriceFilterCurrency('poe2', poe2Rates, 5, 'exalted')).toBe('exalted');
    expect(resolveDefaultPriceFilterCurrency('poe1', poe1Rates, 50, 'auto')).toBe('chaos');
  });

  it('lists the price in every other main currency for the hover breakdown', () => {
    expect(
      listMainCurrencyPrices('poe2', poe2Rates, {
        amount: 3,
        currency: 'chaos',
      }),
    ).toEqual([
      { amount: 150, currency: 'exalted' },
      { amount: 0.375, currency: 'divine' },
    ]);
    expect(
      listMainCurrencyPrices('poe1', poe1Rates, {
        amount: 10,
        currency: 'alteration',
      }),
    ).toEqual([
      { amount: 5, currency: 'chaos' },
      { amount: 0.025, currency: 'divine' },
    ]);
    expect(
      listMainCurrencyPrices('poe1', undefined, {
        amount: 1,
        currency: 'chaos',
      }),
    ).toEqual([]);
  });
});
