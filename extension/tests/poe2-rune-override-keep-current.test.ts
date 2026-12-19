import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUNE_SELECTION,
  normalizePoe2Item,
  type RawPoeItem,
} from '@/utils/poe2-item-normalizer';

// 已複製裝備完全凍結、以及模式不適用時都應保留現有符文，而不是把它們當成被拔除（ADR-0027）
describe('PoE 2 Rune Override keeps existing runes when nothing can change', () => {
  const weapon: RawPoeItem = {
    realm: 'poe2',
    baseType: 'Expert Quarterstaff',
    sockets: [
      { group: 0, type: 'rune' },
      { group: 1, type: 'rune' },
    ],
    socketedItems: [
      { baseType: 'Perfect Iron Rune' },
      { baseType: "Citaqualotl's Soul Core of Foulness" },
    ],
    properties: [
      { name: 'Quality', type: 6, values: [['+20%', 1]] },
      { name: 'Attacks per Second', type: 13, values: [['2.00', 0]] },
    ],
    explicitMods: [
      { description: '100% increased Physical Damage', hash: 'explicit.stat_1509134228' },
    ],
    runeMods: [
      { description: '20% increased Physical Damage', hash: 'rune.stat_1509134228' },
      { description: 'Adds 19 to 29 Chaos Damage', hash: 'rune.stat_2223678961' },
    ],
    extended: { dps: 576, pdps: 528, edps: 0 },
  };

  const chest: RawPoeItem = {
    realm: 'poe2',
    baseType: 'Exquisite Plate',
    sockets: [
      { group: 0, type: 'rune' },
      { group: 1, type: 'rune' },
    ],
    socketedItems: [{ baseType: 'Rune of Foundations' }],
    properties: [
      { name: 'Quality', type: 6, values: [['+20%', 1]] },
      { name: 'Armour', type: 16, values: [['552', 1]] },
      { name: 'Evasion Rating', type: 17, values: [['36', 1]] },
      { name: 'Energy Shield', type: 18, values: [['12', 1]] },
    ],
    explicitMods: [{ description: '100% increased Armour', hash: 'explicit.stat_1062208444' }],
    runeMods: [
      { description: '+30 to Armour', hash: 'rune.stat_3484657501' },
      { description: '+30 to Evasion Rating', hash: 'rune.stat_53045048' },
      { description: '+10 to maximum Energy Shield', hash: 'rune.stat_4052037485' },
    ],
    extended: { ar: 552, ev: 36, es: 12 },
  };

  it('keeps unbound runes on a Mirrored weapon instead of treating them as removed', () => {
    const res = normalizePoe2Item({ ...weapon, mirrored: true }, DEFAULT_RUNE_SELECTION);
    expect(res?.type).toBe('weapon');
    if (res?.type !== 'weapon') return;

    expect(res.socketAnalysis.overridableSockets).toBe(0);
    expect(res.potential.pdps).toBeCloseTo(res.current.pdps, 1);
    expect(res.potential.dps).toBeCloseTo(res.current.dps, 1);
    expect(res.current.dps).toBeCloseTo(576, 1);
    expect(res.plan).toEqual([]);
    // 淨底子仍扣除全部符文，供比較用
    expect(res.clean.dps).toBe(480);
  });

  it('keeps unbound runes on a Mirrored armour piece instead of treating them as removed', () => {
    const res = normalizePoe2Item(
      { ...chest, mirrored: true },
      { ...DEFAULT_RUNE_SELECTION, armourRune: { type: 'auto_def' } },
    );
    expect(res?.type).toBe('armour');
    if (res?.type !== 'armour') return;

    expect(res.socketAnalysis.overridableSockets).toBe(0);
    expect(res.potential.armour).toBe(res.current.armour);
    expect(res.potential.evasion).toBe(res.current.evasion);
    expect(res.potential.energyShield).toBe(res.current.energyShield);
    expect(res.plan).toEqual([]);
    expect(res.clean.armour).toBe(480);
  });

  it('keeps the socketed Ox Idol when a mode cannot apply to a shield (Foundations is body armour only)', () => {
    const shield: RawPoeItem = {
      realm: 'poe2',
      baseType: 'Expert Tower Shield',
      sockets: [{ group: 0, type: 'rune' }],
      socketedItems: [{ baseType: 'Ox Idol' }],
      properties: [
        { name: 'Quality', type: 6, values: [['+20%', 1]] },
        { name: 'Chance to Block', type: 15, values: [['29%', 1]] },
        { name: 'Armour', type: 16, values: [['400', 0]] },
      ],
      runeMods: [{ description: '15% increased Block chance', hash: 'rune.stat_2481353198' }],
      extended: { ar: 400 },
    };

    const res = normalizePoe2Item(shield, {
      ...DEFAULT_RUNE_SELECTION,
      armourRune: { type: 'flat_def' },
    });
    expect(res?.type).toBe('armour');
    if (res?.type !== 'armour') return;

    expect(res.plan).toEqual([]);
    expect(res.potential.block).toBe(29);
    expect(res.potential.diffBlock).toBe(0);
    expect(res.potential.armour).toBe(400);
    // 選「純淨底」時才扣除未鎖定的符文
    const cleanRes = normalizePoe2Item(shield, {
      ...DEFAULT_RUNE_SELECTION,
      armourRune: { type: 'none' },
    });
    expect(cleanRes?.type).toBe('armour');
    if (cleanRes?.type !== 'armour') return;
    expect(cleanRes.potential.block).toBe(25);
  });
});
