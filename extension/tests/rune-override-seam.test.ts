import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUGMENT_IDS,
  DEFAULT_UI_RUNE_SELECTION,
  FALLBACK_POE2_SOCKETABLES,
  evaluateRuneOverrideBatch,
  evaluateRuneOverrideItem,
  formatArmourRuneHelpText,
  formatRuneOverrideItemSummary,
  formatWeaponRuneHelpText,
  materializeRuneSelection,
  parsePersistedRuneSelection,
  serializeRuneSelection,
  type PoE2SocketableEffectKind,
  type PoE2SocketablesArtifact,
  type RawPoeItem,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { CurrencyRateSnapshot } from '@/utils/price-comparison';

const rates: CurrencyRateSnapshot = {
  primary: 'exalted',
  rates: { exalted: 1, divine: 100, artificers: 5, whetstone: 0.5, 'perfect-storm-rune': 10 },
};

const dagger: RawPoeItem = {
  realm: 'poe2',
  baseType: 'Expert Dagger',
  sockets: [{ group: 0, type: 'rune' }],
  properties: [
    { name: 'Quality', type: 6, values: [['+20%', 1]] },
    { name: 'Attacks per Second', type: 13, values: [['2.00', 0]] },
  ],
  extended: { dps: 200, pdps: 200, edps: 0 },
};

const helmet: RawPoeItem = {
  realm: 'poe2',
  baseType: 'Expert Iron Helmet',
  sockets: [{ group: 0, type: 'rune' }],
  properties: [
    { name: 'Quality', type: 6, values: [['+20%', 1]] },
    { name: 'Armour', type: 16, values: [['300', 1]] },
  ],
};

const hybridArmour: RawPoeItem = {
  realm: 'poe2',
  baseType: 'Expert Vaal Regalia',
  sockets: [{ group: 0, type: 'rune' }],
  properties: [
    { name: 'Quality', type: 6, values: [['+20%', 1]] },
    { name: 'Armour', type: 16, values: [['200', 1]] },
    { name: 'Energy Shield', type: 18, values: [['100', 1]] },
  ],
};

const wardChest: RawPoeItem = {
  realm: 'poe2',
  baseType: "Runefather's Grasping Mail",
  sockets: [{ group: 0, type: 'rune' }],
  properties: [
    { name: 'Quality', type: 6, values: [['+20%', 1]] },
    { name: 'Ward', type: 54, values: [['500', 1]] },
  ],
};

const shield: RawPoeItem = {
  realm: 'poe2',
  baseType: 'Expert Tower Shield',
  sockets: [{ group: 0, type: 'rune' }],
  properties: [
    { name: 'Quality', type: 6, values: [['+20%', 1]] },
    { name: 'Chance to Block', type: 15, values: [['25%', 0]] },
    { name: 'Armour', type: 16, values: [['400', 1]] },
  ],
};

const sceptre: RawPoeItem = {
  realm: 'poe2',
  baseType: 'Omen Sceptre',
  sockets: [{ group: 0, type: 'rune' }],
  properties: [{ name: 'Spirit', type: 0, values: [['100', 0]] }],
};

const lightning: RuneOverrideSelection = {
  ...DEFAULT_UI_RUNE_SELECTION,
  weaponRune: { type: 'flat_lightning', tier: 'perfect' },
};

/** 替換規格表中指定增幅與效果種類的數值或範圍 */
function withCatalogEffect(
  augmentId: string,
  kind: PoE2SocketableEffectKind,
  patch: { readonly value?: number; readonly range?: readonly [number, number] },
): PoE2SocketablesArtifact {
  return {
    ...FALLBACK_POE2_SOCKETABLES,
    entries: FALLBACK_POE2_SOCKETABLES.entries.map((entry) =>
      entry.id === augmentId
        ? {
            ...entry,
            targets: entry.targets.map((target) => ({
              ...target,
              effects: target.effects.map((effect) =>
                effect.kind === kind ? { kind: effect.kind, ...patch } : effect,
              ),
            })),
          }
        : entry,
    ),
  };
}

/** 只改完美暴風符文電傷數值的規格表（其餘與內建一致） */
const withStormRange = (range: readonly [number, number]) =>
  withCatalogEffect(AUGMENT_IDS.perfectStorm, 'flat_lightning', { range });

describe('Rune Override sealed module (issue #110)', () => {
  it('resolves augment values from the catalog it is given, not from the selection', () => {
    const bundled = evaluateRuneOverrideItem(dagger, lightning, { rates });
    const doubled = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      socketables: withStormRange([2, 80]),
    });
    expect(bundled?.stats.type).toBe('weapon');
    // 完美暴風 1–40（均 20.5）× 2.00 APS = +41 電 DPS；2–80（均 41）= +82
    expect(bundled?.metrics.potential_edps).toBe(41);
    expect(doubled?.metrics.potential_edps).toBe(82);
  });

  it('changes the help text when the catalog changes', () => {
    expect(formatWeaponRuneHelpText('perfect', withStormRange([2, 80]))).toContain('2–80');
    expect(formatWeaponRuneHelpText('perfect')).toContain('1–40');
  });

  it('computes cp_ratio from the effective cost (listing plus completion cost)', () => {
    const evaluation = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: 30, currency: 'exalted' },
    });
    // 241 DPS / (30 掛單 + 10 完美暴風符文)
    expect(evaluation?.stats.completionCost?.effectivePrimary).toBe(40);
    expect(evaluation?.cpRatio).toBeCloseTo(241 / 40, 6);
  });

  it('changes armour, ward, block, sceptre, and completion cost when the catalog changes', () => {
    const armourBundled = evaluateRuneOverrideItem(helmet, DEFAULT_UI_RUNE_SELECTION, { rates });
    const armourBoosted = evaluateRuneOverrideItem(helmet, DEFAULT_UI_RUNE_SELECTION, {
      rates,
      socketables: withCatalogEffect(AUGMENT_IDS.perfectIron, 'def_percent', { value: 40 }),
    });
    expect(armourBoosted!.metrics.potential_def!).toBeGreaterThan(
      armourBundled!.metrics.potential_def!,
    );
    expect(
      formatArmourRuneHelpText(
        'perfect',
        withCatalogEffect(AUGMENT_IDS.perfectIron, 'def_percent', { value: 40 }),
      ),
    ).toContain('+40%');

    const wardSel: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: { type: 'flat_ward', tier: 'perfect' },
    };
    const wardBundled = evaluateRuneOverrideItem(wardChest, wardSel, { rates });
    const wardBoosted = evaluateRuneOverrideItem(wardChest, wardSel, {
      rates,
      socketables: withCatalogEffect(AUGMENT_IDS.perfectWard, 'flat_ward', { value: 90 }),
    });
    expect(wardBoosted!.metrics.potential_ward!).toBeGreaterThan(
      wardBundled!.metrics.potential_ward!,
    );

    const blockSel: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: { type: 'block_percent', tier: 'perfect' },
    };
    const blockBundled = evaluateRuneOverrideItem(shield, blockSel, { rates });
    const blockBoosted = evaluateRuneOverrideItem(shield, blockSel, {
      rates,
      socketables: withCatalogEffect(AUGMENT_IDS.oxIdol, 'block_percent', { value: 25 }),
    });
    expect(blockBoosted!.metrics.potential_block!).toBeGreaterThan(
      blockBundled!.metrics.potential_block!,
    );

    const sceptreSel: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      sceptreRune: { type: 'spirit_percent' },
    };
    const sceptreBundled = evaluateRuneOverrideItem(sceptre, sceptreSel, { rates });
    const sceptreBoosted = evaluateRuneOverrideItem(sceptre, sceptreSel, {
      rates,
      socketables: withCatalogEffect(AUGMENT_IDS.rabbitIdol, 'spirit_percent', { value: 30 }),
    });
    expect(sceptreBoosted!.metrics.potential_spirit!).toBeGreaterThan(
      sceptreBundled!.metrics.potential_spirit!,
    );

    // 規格表移除某個效果種類時，tooltip 應退回內建規格而非輸出空白
    const strippedCatalog: PoE2SocketablesArtifact = {
      ...FALLBACK_POE2_SOCKETABLES,
      entries: FALLBACK_POE2_SOCKETABLES.entries.map((entry) =>
        entry.id === AUGMENT_IDS.perfectStorm ? { ...entry, targets: [] } : entry,
      ),
    };
    expect(formatWeaponRuneHelpText('perfect', strippedCatalog)).toContain('1–40');

    // 規格表改名時，補裝計畫中的增幅名稱隨之更新
    const renamedCatalog: PoE2SocketablesArtifact = {
      ...FALLBACK_POE2_SOCKETABLES,
      entries: FALLBACK_POE2_SOCKETABLES.entries.map((entry) =>
        entry.id === AUGMENT_IDS.perfectStorm ? { ...entry, name: 'Custom Storm Rune' } : entry,
      ),
    };
    const withRenamed = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      socketables: renamedCatalog,
      listingPrice: { amount: 30, currency: 'exalted' },
    });
    expect(
      withRenamed?.stats.completionCost?.items.some((i) => i.name === 'Custom Storm Rune'),
    ).toBe(true);
  });

  it('computes consistent cp_ratio across armour, defenseFocus, ward, block, and sceptre', () => {
    const price = { amount: 20, currency: 'exalted' };
    const armourEval = evaluateRuneOverrideItem(helmet, DEFAULT_UI_RUNE_SELECTION, {
      rates,
      listingPrice: price,
    });
    expect(armourEval?.cpRatio).toBeCloseTo(
      armourEval!.metrics.potential_def! / armourEval!.stats.completionCost!.effectivePrimary!,
      6,
    );

    const esFocusSel: RuneOverrideSelection = {
      ...DEFAULT_UI_RUNE_SELECTION,
      armourRune: { type: 'def_percent', tier: 'perfect', defenseFocus: ['es'] },
    };
    const focusEval = evaluateRuneOverrideItem(hybridArmour, esFocusSel, {
      rates,
      listingPrice: price,
    });
    expect(focusEval?.cpRatio).toBeCloseTo(
      focusEval!.metrics.potential_es! / focusEval!.stats.completionCost!.effectivePrimary!,
      6,
    );

    const wardEval = evaluateRuneOverrideItem(
      wardChest,
      { ...DEFAULT_UI_RUNE_SELECTION, armourRune: { type: 'flat_ward', tier: 'perfect' } },
      { rates, listingPrice: price },
    );
    expect(wardEval?.cpRatio).toBeCloseTo(
      wardEval!.metrics.potential_ward! / wardEval!.stats.completionCost!.effectivePrimary!,
      6,
    );

    const blockEval = evaluateRuneOverrideItem(
      shield,
      { ...DEFAULT_UI_RUNE_SELECTION, armourRune: { type: 'block_percent', tier: 'perfect' } },
      { rates, listingPrice: price },
    );
    expect(blockEval?.cpRatio).toBeCloseTo(
      blockEval!.metrics.potential_block! / blockEval!.stats.completionCost!.effectivePrimary!,
      6,
    );

    const sceptreEval = evaluateRuneOverrideItem(
      sceptre,
      { ...DEFAULT_UI_RUNE_SELECTION, sceptreRune: { type: 'spirit_percent' } },
      { rates, listingPrice: price },
    );
    expect(sceptreEval?.cpRatio).toBeCloseTo(
      sceptreEval!.metrics.potential_spirit! / sceptreEval!.stats.completionCost!.effectivePrimary!,
      6,
    );
  });

  it('leaves cp_ratio undefined when the item has no usable price or non-positive metric', () => {
    const unpriced = evaluateRuneOverrideItem(dagger, lightning, { rates });
    const noRates = evaluateRuneOverrideItem(dagger, lightning, {
      listingPrice: { amount: 30, currency: 'exalted' },
    });
    const unknownCurrency = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: 30, currency: 'mirror-shard' },
    });
    const emptyCurrency = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: 30, currency: '' },
    });
    const zeroPrice = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: 0, currency: 'exalted' },
    });
    const negativePrice = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: -5, currency: 'exalted' },
    });
    const nanPrice = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: Number.NaN, currency: 'exalted' },
    });
    const infPrice = evaluateRuneOverrideItem(dagger, lightning, {
      rates,
      listingPrice: { amount: Number.POSITIVE_INFINITY, currency: 'exalted' },
    });
    const zeroEsFocus = evaluateRuneOverrideItem(
      helmet,
      {
        ...DEFAULT_UI_RUNE_SELECTION,
        armourRune: { type: 'def_percent', tier: 'perfect', defenseFocus: ['es'] },
      },
      { rates, listingPrice: { amount: 30, currency: 'exalted' } },
    );

    expect(unpriced?.cpRatio).toBeUndefined();
    expect(noRates?.cpRatio).toBeUndefined();
    expect(unknownCurrency?.cpRatio).toBeUndefined();
    expect(emptyCurrency?.cpRatio).toBeUndefined();
    expect(emptyCurrency?.stats.completionCost?.effectivePrimary).toBeUndefined();
    expect(zeroPrice?.cpRatio).toBeUndefined();
    expect(zeroPrice?.stats.completionCost?.effectivePrimary).toBeUndefined();
    expect(negativePrice?.cpRatio).toBeUndefined();
    expect(nanPrice?.cpRatio).toBeUndefined();
    expect(nanPrice?.stats.completionCost?.listedPrimary).toBeUndefined();
    expect(infPrice?.cpRatio).toBeUndefined();
    expect(zeroEsFocus?.cpRatio).toBeUndefined();
  });

  it('takes a listing in the primary currency at face value even when the rate table omits it', () => {
    const evaluation = evaluateRuneOverrideItem(dagger, lightning, {
      rates: { primary: 'divine', rates: { exalted: 0.01 } },
      listingPrice: { amount: 2, currency: 'divine' },
    });
    expect(evaluation?.cpRatio).toBeCloseTo(241 / 2, 6);
  });

  it('evaluates a batch with per-entry metrics and presence', () => {
    const batch = evaluateRuneOverrideBatch(
      [
        { id: 'w', item: dagger, listingPrice: { amount: 30, currency: 'exalted' } },
        { id: 'h', item: helmet },
        { id: 'x', item: { realm: 'poe2', baseType: 'Ruby' } },
      ],
      DEFAULT_UI_RUNE_SELECTION,
      { rates },
    );
    expect([...batch.byId.keys()]).toEqual(['w', 'h']);
    expect(batch.presence).toMatchObject({
      total: 2,
      hasWeapons: true,
      hasArmours: true,
      hasSceptres: false,
      hasWard: false,
      hasShieldBlock: false,
    });
    expect([...batch.presence.presentDefenses]).toEqual(['armour']);
    expect(batch.byId.get('h')?.metrics.potential_def).toBeGreaterThan(300);
    expect(batch.byId.get('h')?.metrics.potential_dps).toBeUndefined();
    expect(batch.byId.get('h')?.cpRatio).toBeUndefined();
  });

  it('formats an override summary straight from the item and its price', () => {
    const summary = formatRuneOverrideItemSummary(dagger, lightning, {
      rates,
      listingPrice: { amount: 30, currency: 'exalted' },
    });
    expect(summary?.valueText).toBe('241');
    expect(summary?.planText).toContain('Perfect Storm Rune');
  });

  it('migrates legacy persisted keys into a symbolic selection and round-trips it', () => {
    const migrated = materializeRuneSelection(
      parsePersistedRuneSelection({
        weaponKey: 'auto_phys',
        weaponAllowChaosCore: true,
        armourKey: 'auto_block',
        sceptreKey: 'spirit_15',
      }),
    );
    expect(migrated.weaponRune).toEqual({
      type: 'phys_percent',
      tier: 'perfect',
      allowApsCore: false,
      allowChaosCore: false,
    });
    expect(migrated.armourRune).toEqual({ type: 'block_percent', tier: 'perfect' });
    expect(migrated.sceptreRune).toEqual({ type: 'spirit_percent' });
    expect(
      materializeRuneSelection(parsePersistedRuneSelection(serializeRuneSelection(migrated))),
    ).toEqual(migrated);
    expect(parsePersistedRuneSelection({ weaponKey: 'not-a-key' })).toBeNull();
  });

  it('keeps every Rune Override internal behind the public entry', () => {
    const root = join(__dirname, '..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|vue)$/.test(name)) {
          const rel = relative(root, full).replaceAll('\\', '/');
          if (
            rel.startsWith('utils/poe2-normalizer/') ||
            rel === 'utils/poe2-item-normalizer.ts' ||
            rel === 'tests/rune-override-seam.test.ts'
          ) {
            continue;
          }
          if (readFileSync(full, 'utf8').includes('utils/poe2-normalizer/')) offenders.push(rel);
        }
      }
    };
    for (const dir of ['entrypoints', 'components', 'utils', 'composables', 'tests']) {
      try {
        walk(join(root, dir));
      } catch {
        // 目錄不存在時略過
      }
    }
    expect(offenders).toEqual([]);
  });
});
