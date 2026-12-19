import { describe, expect, it, vi } from 'vitest';
import { createEconomyAdapters, mergeSupplementalCurrencyRates } from '@/utils/economy';
import {
  DEFAULT_RUNE_SELECTION,
  normalizePoe2Item,
  type RawPoeItem,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';

describe('PoE 2 Rune Override completion cost, effective cost & international CDN augment overlay (ADR-0027)', () => {
  const rates: CurrencyRateSnapshot = {
    primary: 'exalted',
    rates: {
      exalted: 1,
      divine: 100,
      artificers: 5,
      whetstone: 0.5,
      'perfect-iron-rune': 30,
    },
  };

  it('calculates missing sockets, quality, and augments without double-charging already-socketed matching runes', () => {
    // 2-socket bow: 1 socket already has Perfect Iron Rune, 1 socket missing (0/2 -> 1/2 -> wait: 1/2 means 1 missing socket + 1 missing rune!)
    const bow1Socket: RawPoeItem = {
      realm: 'poe2',
      baseType: 'Expert Dualstring Bow',
      rarity: 'Rare',
      sockets: [{ group: 0, type: 'rune' }],
      socketedItems: [{ baseType: 'Perfect Iron Rune' }],
      properties: [
        { name: 'Quality', type: 6, values: [['+10%', 1]] },
        { name: 'Attacks per Second', type: 13, values: [['1.50', 0]] },
      ],
      runeMods: [{ description: '20% increased Physical Damage', hash: 'rune.stat_1509134228' }],
      extended: { dps: 600, pdps: 600, edps: 0 },
    };

    const res = normalizePoe2Item(bow1Socket, DEFAULT_RUNE_SELECTION, {
      rates,
      listingPrice: { amount: 50, currency: 'exalted' },
    });
    expect(res?.type).toBe('weapon');
    if (res?.type !== 'weapon') return;

    // Missing: 1 Artificer's Orb (5) + 10 Whetstones (10 * 0.5 = 5) + 1 Perfect Iron Rune (30) = 40 Exalted
    // Effective Cost = 50 + 40 = 90 Exalted
    expect(res.completionCost?.missingSockets).toBe(1);
    expect(res.completionCost?.missingQualityOrbs).toBe(10);
    expect(res.completionCost?.totalPrimary).toBe(40);
    expect(res.completionCost?.listedPrimary).toBe(50);
    expect(res.completionCost?.effectivePrimary).toBe(90);
    expect(res.completionCost?.unpricedItems).toEqual([]);
  });

  it('records unpriced augments honestly without guessing when Currency Exchange has no price', () => {
    const weapon: RawPoeItem = {
      realm: 'poe2',
      baseType: 'Expert Dagger',
      sockets: [{ group: 0, type: 'rune' }],
      properties: [
        { name: 'Quality', type: 6, values: [['+20%', 1]] },
        { name: 'Attacks per Second', type: 13, values: [['1.80', 0]] },
      ],
      extended: { dps: 200, pdps: 200, edps: 0 },
    };
    const cfg: RuneOverrideSelection = {
      ...DEFAULT_RUNE_SELECTION,
      weaponRune: { type: 'flat_lightning', tier: 'perfect' },
    };
    const res = normalizePoe2Item(weapon, cfg, {
      rates,
      listingPrice: { amount: 20, currency: 'exalted' },
    });
    expect(res?.completionCost?.totalPrimary).toBe(0);
    expect(res?.completionCost?.unpricedItems).toEqual(['Perfect Storm Rune']);
    expect(res?.completionCost?.effectivePrimary).toBe(20);
  });

  it('merges official Currency Exchange CDN augment rates into International PoE 2 snapshots via shared anchor', async () => {
    const merged = mergeSupplementalCurrencyRates(
      { primary: 'divine', rates: { divine: 1, exalted: 0.01, chaos: 0.05 } },
      {
        primary: 'divine',
        rates: {
          divine: 1,
          exalted: 0.012, // should NOT overwrite base
          'perfect-iron-rune': 0.25,
          artificers: 0.04,
        },
      },
    );
    expect(merged.rates.exalted).toBe(0.01);
    expect(merged.rates['perfect-iron-rune']).toBe(0.25);
    expect(merged.rates.artificers).toBe(0.04);

    const http = vi.fn(async (url: string) => {
      if (url.includes('poe.ninja')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            core: { primary: 'divine' },
            lines: [
              { id: 'divine', primaryValue: 1 },
              { id: 'exalted', primaryValue: 0.01 },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          markets: [
            {
              league: 'Standard',
              market_pair: [
                'Metadata/Items/Currency/CurrencyModValues',
                'Metadata/Items/SoulCores/RuneEnhancePerfect',
              ],
              volume_traded: {
                'Metadata/Items/Currency/CurrencyModValues': 10,
                'Metadata/Items/SoulCores/RuneEnhancePerfect': 40,
              },
            },
            {
              league: 'Standard',
              market_pair: [
                'Metadata/Items/Currency/CurrencyModValues',
                'Metadata/Items/Currency/CurrencyRerollRare',
              ],
              volume_traded: {
                'Metadata/Items/Currency/CurrencyModValues': 10,
                'Metadata/Items/Currency/CurrencyRerollRare': 200,
              },
            },
            {
              league: 'Standard',
              market_pair: [
                'Metadata/Items/Currency/CurrencyModValues',
                'Metadata/Items/Currency/CurrencyAddModToRare',
              ],
              volume_traded: {
                'Metadata/Items/Currency/CurrencyModValues': 10,
                'Metadata/Items/Currency/CurrencyAddModToRare': 1000,
              },
            },
          ],
        }),
      };
    });

    const adapters = createEconomyAdapters(http, {
      includePoe2ExchangeOverlay: true,
      now: () => 1_700_000_000_000,
      loadIdMap: async () => ({
        'Metadata/Items/Currency/CurrencyModValues': 'divine',
        'Metadata/Items/Currency/CurrencyRerollRare': 'chaos',
        'Metadata/Items/Currency/CurrencyAddModToRare': 'exalted',
        'Metadata/Items/SoulCores/RuneEnhancePerfect': 'perfect-iron-rune',
      }),
    });
    const snapshot = await adapters.poe2.fetch('Standard');
    expect(snapshot.primary).toBe('divine');
    expect(snapshot.rates.exalted).toBe(0.01);
    expect(snapshot.rates['perfect-iron-rune']).toBeCloseTo(0.25, 4);
  });
});
