import { describe, expect, it } from 'vitest';
import { ResultBoardFilterStore } from '@/utils/result-board/board-filter-store';
import {
  projectBoardView,
  resolveBoardPriceFilterModel,
} from '@/utils/result-board/board-projection';
import type { BoardEntry } from '@/utils/result-board/board-entry';

function entry(id: string, amount: number, currency: string): BoardEntry {
  return {
    id,
    name: `Item ${id}`,
    typeLine: 'Ring',
    rarity: 'rare',
    frameType: 2,
    price: { amount, currency },
    instantBuyout: true,
    seller: { account: `seller-${id}`, online: true },
    mods: [],
    rawMods: [],
    implicitMods: [],
    explicitMods: [],
    craftedMods: [],
    fracturedMods: [],
    enchantMods: [],
    scourgeMods: [],
    crucibleMods: [],
    mutatedMods: [],
    desecratedMods: [],
    runeMods: [],
    socketedItems: [],
  } as unknown as BoardEntry;
}

describe('Result Board selectable price filter currency', () => {
  const poe1Rates = { primary: 'chaos', rates: { chaos: 1, divine: 200 } };
  const poe2MidRates = { primary: 'divine', rates: { divine: 1, chaos: 0.125, exalted: 0.0025 } };

  it('filters PoE 1 entries using divine bounds when priceCurrency is divine', () => {
    const entries = [
      entry('cheap', 100, 'chaos'), // 0.5 D
      entry('mid', 300, 'chaos'), // 1.5 D
      entry('exact', 2, 'divine'), // 2 D
      entry('expensive', 5, 'divine'), // 5 D
    ];

    const proj = projectBoardView({
      entries,
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'official',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      priceMin: 1,
      priceMax: 3,
      priceCurrency: 'divine',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      rates: poe1Rates,
      resolveStatLabel: (hash) => hash,
    });

    expect(proj.filteredEntries.map((e) => e.id)).toEqual(['mid', 'exact']);
  });

  it('filters PoE 2 entries using chaos or exalted bounds seamlessly', () => {
    const entries = [
      entry('ex20', 20, 'exalted'), // 0.05 D = 0.4 C
      entry('c2', 2, 'chaos'), // 0.25 D = 100 Ex
      entry('c5', 5, 'chaos'), // 0.625 D = 250 Ex
      entry('d2', 2, 'divine'), // 2 D = 16 C
    ];

    const byChaos = projectBoardView({
      entries,
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'official',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      priceMin: 1,
      priceMax: 6,
      priceCurrency: 'chaos',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      rates: poe2MidRates,
      resolveStatLabel: (hash) => hash,
    });
    expect(byChaos.filteredEntries.map((e) => e.id)).toEqual(['c2', 'c5']);

    const byExalted = projectBoardView({
      entries,
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'official',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      priceMin: 10,
      priceMax: 150,
      priceCurrency: 'exalted',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      rates: poe2MidRates,
      resolveStatLabel: (hash) => hash,
    });
    expect(byExalted.filteredEntries.map((e) => e.id)).toEqual(['ex20', 'c2']);
  });

  it('auto-selects currency from result median and respects manual override', () => {
    const highEntries = [entry('a', 2, 'divine'), entry('b', 4, 'divine')];
    const midEntries = [entry('a', 3, 'chaos'), entry('b', 5, 'chaos')];
    const lowEntries = [entry('a', 10, 'exalted'), entry('b', 20, 'exalted')];

    const resolve = (entries: BoardEntry[], selectedCurrency: string | null = null) =>
      resolveBoardPriceFilterModel({
        version: 'poe2',
        rates: poe2MidRates,
        entries,
        selectedCurrency,
        resolveCurrencyDisplay: (code) => (code ? { name: code, icon: `${code}.png` } : undefined),
      });

    expect(resolve(highEntries).currencyCode).toBe('divine');
    expect(resolve(midEntries).currencyCode).toBe('chaos');
    expect(resolve(lowEntries).currencyCode).toBe('exalted');
    expect(resolve(lowEntries, 'divine').currencyCode).toBe('divine');
    expect(resolve(midEntries).options.map((o) => o.code)).toEqual(['exalted', 'chaos', 'divine']);
  });

  it('defaults to a fixed Conversion Currency while keeping manual overrides', () => {
    const resolve = (selectedCurrency: string | null) =>
      resolveBoardPriceFilterModel({
        version: 'poe1',
        rates: poe1Rates,
        entries: [entry('a', 30, 'chaos'), entry('b', 50, 'chaos')],
        selectedCurrency,
        resolveCurrencyDisplay: (code) => (code ? { name: code, icon: `${code}.png` } : undefined),
        conversionCurrency: 'divine',
      });

    expect(resolve(null).currencyCode).toBe('divine');
    expect(resolve('chaos').currencyCode).toBe('chaos');
  });

  it('locks priceCurrency on bound input and resets it on clear or new search', () => {
    const store = new ResultBoardFilterStore();
    expect(store.getState().priceCurrency).toBeNull();

    // Typing a bound locks the smart-default currency so loading more results won't shift the unit
    store.setPriceMinText('2', 'sidebar', 'chaos');
    expect(store.getState().priceCurrency).toBe('chaos');

    // Manual currency switch updates immediately
    store.setPriceCurrency('divine');
    expect(store.getState().priceCurrency).toBe('divine');

    // Clearing price range unlocks currency back to smart auto-selection
    store.clearPriceRange('sidebar');
    expect(store.getState().priceCurrency).toBeNull();

    // Manual selection without bounds resets on new search
    store.setPriceCurrency('divine');
    store.resetForNewSearch();
    expect(store.getState().priceCurrency).toBeNull();
  });
});
