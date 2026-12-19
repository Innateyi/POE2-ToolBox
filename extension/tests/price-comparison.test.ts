import { describe, expect, it } from 'vitest';
import {
  compareListingPrice,
  convertPrice,
  convertPriceBoundToPrimary,
  createResultPriceComparisons,
  getPriceComparisonCurrency,
  getPriceFilterCurrencyOptions,
  parseCurrencyRateSnapshot,
  resolveDefaultPriceFilterCurrency,
  resolveReadableConvertedPrice,
} from '@/utils/price-comparison';

describe('price comparison', () => {
  it('compares a POE1 Chaos Orb listing worth at least one Divine Orb in Divine Orbs', () => {
    const snapshot = parseCurrencyRateSnapshot({
      core: { primary: 'chaos' },
      lines: [
        { id: 'chaos', primaryValue: 1 },
        { id: 'divine', primaryValue: 200 },
      ],
    });

    expect(compareListingPrice('poe1', snapshot, { amount: 200, currency: 'chaos' })).toEqual({
      amount: 1,
      currency: 'divine',
    });
  });

  it('compares a low-value POE1 non-core currency listing in Chaos Orbs', () => {
    const snapshot = parseCurrencyRateSnapshot({
      core: { primary: 'chaos' },
      lines: [
        { id: 'chaos', primaryValue: 1 },
        { id: 'divine', primaryValue: 200 },
        { id: 'alteration', primaryValue: 0.5 },
      ],
    });

    expect(compareListingPrice('poe1', snapshot, { amount: 10, currency: 'alteration' })).toEqual({
      amount: 5,
      currency: 'chaos',
    });
    expect(compareListingPrice('poe1', snapshot, { amount: 2, currency: 'divine' })).toBeNull();
  });

  it('uses 3-tier ladder (divine / chaos / exalted) for POE2 when 1 chaos >= 10 exalted', () => {
    const snapshot = parseCurrencyRateSnapshot({
      core: { primary: 'divine' },
      lines: [
        { id: 'chaos', primaryValue: 0.125 }, // 1 D = 8 C, 1 C = 50 Ex (>= 10)
        { id: 'divine', primaryValue: 1 },
        { id: 'exalted', primaryValue: 0.0025 },
        { id: 'alch', primaryValue: 0.005 }, // 2 Ex
      ],
    });

    // >= 1 divine -> divine
    expect(compareListingPrice('poe2', snapshot, { amount: 40, currency: 'chaos' })).toEqual({
      amount: 5,
      currency: 'divine',
    });
    expect(compareListingPrice('poe2', snapshot, { amount: 800, currency: 'exalted' })).toEqual({
      amount: 2,
      currency: 'divine',
    });
    expect(compareListingPrice('poe2', snapshot, { amount: 2, currency: 'divine' })).toBeNull();

    // >= 1 chaos and < 1 divine -> chaos
    expect(compareListingPrice('poe2', snapshot, { amount: 150, currency: 'exalted' })).toEqual({
      amount: 3,
      currency: 'chaos',
    });
    expect(compareListingPrice('poe2', snapshot, { amount: 3, currency: 'chaos' })).toBeNull();

    // < 1 chaos -> exalted
    expect(compareListingPrice('poe2', snapshot, { amount: 5, currency: 'alch' })).toEqual({
      amount: 10,
      currency: 'exalted',
    });
    expect(compareListingPrice('poe2', snapshot, { amount: 20, currency: 'exalted' })).toBeNull();
  });

  it('keeps Exalted as the sub-divine target in early-league POE2 when 1 chaos < 10 exalted', () => {
    const earlyLeague = parseCurrencyRateSnapshot({
      core: { primary: 'divine' },
      lines: [
        { id: 'divine', primaryValue: 1 },
        { id: 'chaos', primaryValue: 0.025 }, // 1 D = 40 C, 1 C = 2.5 Ex (< 10)
        { id: 'exalted', primaryValue: 0.01 }, // 1 D = 100 Ex
      ],
    });

    // >= 1 divine -> divine
    expect(compareListingPrice('poe2', earlyLeague, { amount: 150, currency: 'exalted' })).toEqual({
      amount: 1.5,
      currency: 'divine',
    });
    // < 1 divine chaos listing converts to exalted during early league
    expect(compareListingPrice('poe2', earlyLeague, { amount: 5, currency: 'chaos' })).toEqual({
      amount: 12.5,
      currency: 'exalted',
    });
    // < 1 divine exalted listing stays as-is
    expect(
      compareListingPrice('poe2', earlyLeague, { amount: 20, currency: 'exalted' }),
    ).toBeNull();
  });

  it('reads a normalized snapshot back from storage', () => {
    expect(
      parseCurrencyRateSnapshot({
        primary: 'chaos',
        rates: { chaos: 1, divine: 196.3, broken: 0 },
      }),
    ).toEqual({
      primary: 'chaos',
      rates: { chaos: 1, divine: 196.3 },
    });
  });

  it('keys comparisons by result id and ignores listings without a convertible price', () => {
    const snapshot = parseCurrencyRateSnapshot({
      core: { primary: 'chaos' },
      lines: [
        { id: 'chaos', primaryValue: 1 },
        { id: 'divine', primaryValue: 196.3 },
      ],
    });

    expect(
      createResultPriceComparisons('poe1', snapshot, [
        { id: 'second', listing: { price: { amount: 190, currency: 'chaos' } } },
        { id: 'first', listing: { price: { amount: 196.3, currency: 'chaos' } } },
        { id: 'missing', listing: {} },
      ]),
    ).toEqual({
      first: { amount: 1, currency: 'divine' },
    });
  });

  it('does not compare a non-finite listing amount', () => {
    const snapshot = parseCurrencyRateSnapshot({
      primary: 'chaos',
      rates: { chaos: 1, divine: 196.3 },
    });

    expect(
      compareListingPrice('poe1', snapshot, { amount: Number.NaN, currency: 'divine' }),
    ).toBeNull();
  });

  it('falls back to divine/chaos for PoE 2 listings when exalted rate is unavailable', () => {
    const lateLeagueSnapshot = parseCurrencyRateSnapshot({
      primary: 'divine',
      rates: { divine: 1, chaos: 0.25, 'greater-exalted-orb': 0.02 },
    });

    expect(
      compareListingPrice('poe2', lateLeagueSnapshot, { amount: 8, currency: 'chaos' }),
    ).toEqual({ amount: 2, currency: 'divine' });
    expect(
      compareListingPrice('poe2', lateLeagueSnapshot, { amount: 2, currency: 'chaos' }),
    ).toBeNull();
    expect(
      compareListingPrice('poe2', lateLeagueSnapshot, { amount: 1, currency: 'divine' }),
    ).toBeNull();
    expect(
      compareListingPrice('poe2', lateLeagueSnapshot, {
        amount: 25,
        currency: 'greater-exalted-orb',
      }),
    ).toEqual({ amount: 2, currency: 'chaos' });
  });

  it('converts prices to primary currency and rejects missing, unknown, inherited, or non-finite values', () => {
    const rates = { primary: 'chaos', rates: { chaos: 1, divine: 200 } };
    expect(convertPrice({ amount: 2, currency: 'divine' }, rates)).toBe(400);
    expect(convertPrice({ amount: 30, currency: 'chaos' }, rates)).toBe(30);
    expect(convertPrice({ amount: 2, currency: 'divine' }, undefined)).toBeUndefined();
    expect(convertPrice(undefined, rates)).toBeUndefined();
    expect(convertPrice({ amount: 2, currency: 'mirror' }, rates)).toBeUndefined();
    expect(convertPrice({ amount: 2, currency: 'constructor' }, rates)).toBeUndefined();
    expect(convertPrice({ amount: 2, currency: '__proto__' }, rates)).toBeUndefined();
    expect(convertPrice({ amount: 1e308, currency: 'divine' }, rates)).toBeUndefined();
  });

  it('returns version-specific official CDN icons for PoE 1 and PoE 2 currencies', () => {
    const poe1Divine = getPriceComparisonCurrency('divine', 'poe1');
    const poe2Divine = getPriceComparisonCurrency('divine', 'poe2');
    const poe1Chaos = getPriceComparisonCurrency('chaos', 'poe1');
    const poe2Chaos = getPriceComparisonCurrency('chaos', 'poe2');
    const poe1Exalted = getPriceComparisonCurrency('exalted', 'poe1');
    const poe2Exalted = getPriceComparisonCurrency('exalted', 'poe2');

    expect(poe1Divine.icon).not.toBe(poe2Divine.icon);
    expect(poe1Chaos.icon).not.toBe(poe2Chaos.icon);
    expect(poe1Exalted.icon).not.toBe(poe2Exalted.icon);
    expect(poe1Exalted.icon).toContain('33f2656aea/CurrencyAddModToRare.png');
    expect(poe2Divine.icon).toContain('2986e220b3/CurrencyModValues.png');
    expect(poe2Chaos.icon).toContain('c0ca392a78/CurrencyRerollRare.png');
    expect(poe2Exalted.icon).toContain('ad7c366789/CurrencyAddModToRare.png');
  });

  it('converts sub-1 PoE 2 divine amounts to exalted for readable summaries and totals', () => {
    const poe2Rates = {
      primary: 'divine',
      rates: { divine: 1, exalted: 0.0025, chaos: 0.1 },
    };
    const poe1Rates = {
      primary: 'chaos',
      rates: { chaos: 1, divine: 200 },
    };

    expect(resolveReadableConvertedPrice(0.000275, 'divine', poe2Rates, 'poe2')).toEqual({
      amount: 0.11,
      currency: 'exalted',
    });
    // Mid-league PoE 2 (1 chaos = 40 exalted >= 10): 0.5 divine >= 1 chaos -> 5 chaos
    expect(resolveReadableConvertedPrice(0.5, 'divine', poe2Rates, 'poe2')).toEqual({
      amount: 5,
      currency: 'chaos',
    });
    // Early-league PoE 2 (1 chaos = 2.5 exalted < 10): 0.5 divine -> 50 exalted
    expect(
      resolveReadableConvertedPrice(
        0.5,
        'divine',
        { primary: 'divine', rates: { divine: 1, chaos: 0.025, exalted: 0.01 } },
        'poe2',
      ),
    ).toEqual({
      amount: 50,
      currency: 'exalted',
    });
    expect(resolveReadableConvertedPrice(1.5, 'divine', poe2Rates, 'poe2')).toEqual({
      amount: 1.5,
      currency: 'divine',
    });
    expect(resolveReadableConvertedPrice(0, 'divine', poe2Rates, 'poe2')).toEqual({
      amount: 0,
      currency: 'divine',
    });
    expect(
      resolveReadableConvertedPrice(
        0.5,
        'divine',
        { primary: 'divine', rates: { divine: 1 } },
        'poe2',
      ),
    ).toEqual({
      amount: 0.5,
      currency: 'divine',
    });
    expect(resolveReadableConvertedPrice(0.5, 'chaos', poe1Rates, 'poe1')).toEqual({
      amount: 0.5,
      currency: 'chaos',
    });
    expect(resolveReadableConvertedPrice(1, 'divine', undefined, 'poe2')).toEqual({
      amount: 1,
      currency: 'divine',
    });
  });

  it('resolves selectable price filter currency options, smart median defaults, and primary bounds', () => {
    const poe1Rates = { primary: 'chaos', rates: { chaos: 1, divine: 200 } };
    const poe2MidRates = { primary: 'divine', rates: { divine: 1, chaos: 0.125, exalted: 0.0025 } };
    const poe2EarlyRates = { primary: 'divine', rates: { divine: 1, chaos: 0.025, exalted: 0.01 } };

    expect(getPriceFilterCurrencyOptions('poe1', poe1Rates)).toEqual(['chaos', 'divine']);
    expect(getPriceFilterCurrencyOptions('poe2', poe2MidRates)).toEqual([
      'exalted',
      'chaos',
      'divine',
    ]);
    expect(
      getPriceFilterCurrencyOptions('poe2', {
        primary: 'divine',
        rates: { divine: 1, chaos: 0.2 },
      }),
    ).toEqual(['chaos', 'divine']);

    expect(resolveDefaultPriceFilterCurrency('poe1', poe1Rates, 50)).toBe('chaos');
    expect(resolveDefaultPriceFilterCurrency('poe1', poe1Rates, 400)).toBe('divine');
    expect(resolveDefaultPriceFilterCurrency('poe2', poe2MidRates, 2)).toBe('divine');
    expect(resolveDefaultPriceFilterCurrency('poe2', poe2MidRates, 0.5)).toBe('chaos');
    expect(resolveDefaultPriceFilterCurrency('poe2', poe2MidRates, 0.05)).toBe('exalted');
    expect(resolveDefaultPriceFilterCurrency('poe2', poe2EarlyRates, 0.2)).toBe('exalted');

    expect(convertPriceBoundToPrimary(2, 'divine', poe1Rates)).toBe(400);
    expect(convertPriceBoundToPrimary(4, 'chaos', poe2MidRates)).toBe(0.5);
    expect(convertPriceBoundToPrimary(100, 'exalted', poe2MidRates)).toBe(0.25);
  });
});
