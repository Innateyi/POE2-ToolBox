import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUGMENT_IDS,
  DEFAULT_RUNE_SELECTION,
  normalizePoe2Item,
  resolveEquipmentSlot,
  type RawPoeItem,
} from '@/utils/poe2-item-normalizer';

function encodeIconArt(artPath: string): string {
  const payload = JSON.stringify([25, 14, { f: artPath, scale: 1, realm: 'poe2' }]);
  const b64 = btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `https://web.poecdn.com/gen/image/${b64}/abcdef/icon.png`;
}

describe('PoE 2 1.0 Rune Override engine (ADR-0027)', () => {
  describe('Runic Ward (independent from totalDefense)', () => {
    it('evaluates pure-Ward armour bases and enumerates optimal flat + % hybrid Ward plans', () => {
      // Runefather's Grasping Mail: 0 AR/EV/ES, 550 base Ward, 2 sockets, 20% quality, 50% inc Ward
      // Current Ward = 550 * 1.5 * 1.2 = 990
      const pureWardChest: RawPoeItem = {
        realm: 'poe2',
        baseType: "Runefather's Grasping Mail",
        typeLine: "Runefather's Grasping Mail",
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Runic Ward', type: 54, values: [['990', 1]] },
        ],
        explicitMods: [
          { description: '50% increased Runic Ward', hash: 'explicit.stat_830161081' },
        ],
        extended: { ward: 990 },
      };

      const res = normalizePoe2Item(pureWardChest, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'auto_ward' },
      });
      expect(res?.type).toBe('armour');
      if (res?.type !== 'armour') return;

      expect(res.isPureWard).toBe(true);
      expect(res.current.totalDefense).toBe(0);
      expect(res.current.ward).toBe(990);
      // Compare 2x +20% Ward: 550 * 1.9 * 1.2 = 1254
      // vs 1x +30 + 1x +20%: 580 * 1.7 * 1.2 = 1183
      // vs 2x +30: 610 * 1.5 * 1.2 = 1098
      expect(res.potential.ward).toBe(1254);
      expect(res.potential.totalDefense).toBe(0);
      expect(res.plan).toHaveLength(1);
      expect(res.plan[0]?.augmentId).toBe(AUGMENT_IDS.wardingReinforcement);
      expect(res.plan[0]?.count).toBe(2);
    });

    it('picks hybrid 1x flat Ward + 1x % Ward when it beats pure flat and pure % on a 2-socket chest', () => {
      // Base Ward = 150, explicit 0% inc Ward, 20% quality -> current = 150 * 1.2 = 180
      // 2x +30 flat: (150 + 60) * 1.0 * 1.2 = 252
      // 1x +30 + 1x +20%: (150 + 30) * 1.2 * 1.2 = 259.2 -> 259
      // 2x +20%: 150 * 1.4 * 1.2 = 252
      const hybridWardChest: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Runemastered Smuggler Coat',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Armour', type: 16, values: [['500', 0]] },
          { name: 'Runic Ward', type: 54, values: [['180', 0]] },
        ],
        extended: { ar: 500, ward: 180 },
      };

      const res = normalizePoe2Item(hybridWardChest, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'auto_ward' },
      });
      expect(res?.type).toBe('armour');
      if (res?.type !== 'armour') return;

      expect(res.isPureWard).toBe(false);
      // Ward stays independent from traditional totalDefense
      expect(res.potential.totalDefense).toBe(500);
      expect(res.potential.ward).toBe(259);
      expect(res.plan.map((p) => [p.augmentId, p.count])).toEqual([
        [AUGMENT_IDS.perfectWard, 1],
        [AUGMENT_IDS.wardingReinforcement, 1],
      ]);
    });
  });

  describe('Clean-base subtraction for 1.0 flat physical, chaos, and flat defence augments', () => {
    it('subtracts socketed flat physical damage (Legacy of The Blood Thorn) and flat chaos damage (Citaqualotl) cleanly', () => {
      // Base weapon avg phys = 100, +100% explicit phys, +20% quality, APS = 2.0
      // Socketed: 1x Legacy of The Blood Thorn (socket-bound, 10-17 -> avg 13.5) + 1x Citaqualotl Chaos (19-29 -> avg 24)
      // Current pdps = (100 + 13.5) * 2.0 * 1.2 * 2.0 = 544.8
      // Current chaos dps = 24 * 2.0 = 48
      // Current dps = 592.8
      const weapon: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Quarterstaff',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        socketedItems: [
          {
            baseType: 'Legacy of The Blood Thorn',
            explicitMods: ['Adds 10 to 17 Physical Damage'],
          },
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
          { description: 'Adds 10 to 17 Physical Damage', hash: 'rune.stat_1940865751' },
          { description: 'Adds 19 to 29 Chaos Damage', hash: 'rune.stat_2223678961' },
        ],
        extended: { dps: 592.8, pdps: 544.8, edps: 0 },
      };

      const cleanRes = normalizePoe2Item(weapon, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'none' },
      });
      expect(cleanRes?.type).toBe('weapon');
      if (cleanRes?.type !== 'weapon') return;

      // Clean subtracts all runeMods: pdps = 100 * 2.0 * 1.2 * 2.0 = 480; chaos subtracted so clean dps = 480
      expect(cleanRes.clean.pdps).toBe(480);
      expect(cleanRes.clean.dps).toBe(480);
      // Potential keeps socket-bound Legacy of The Blood Thorn (+13.5 flat phys -> 544.8) while stripping unbound Citaqualotl
      expect(cleanRes.potential.dps).toBe(544.8);
      expect(cleanRes.clean.dph).toBe(240);
      expect(cleanRes.clean.pdph).toBe(240);
    });

    it('subtracts Rune of Foundations flat AR/EV/ES and compares it in auto_def on Body Armour', () => {
      // Pure Armour chest: base AR = 200, +100% explicit AR, 20% quality -> clean AR = 480
      // Currently has 1x Rune of Foundations (+30 AR, +30 EV, +10 ES):
      // current AR = 230 * 2.0 * 1.2 = 552, current EV = 30 * 1.0 * 1.2 = 36, current ES = 10 * 1.0 * 1.2 = 12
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

      const res = normalizePoe2Item(chest, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'auto_def' },
      });
      expect(res?.type).toBe('armour');
      if (res?.type !== 'armour') return;

      expect(res.clean.armour).toBe(480);
      expect(res.clean.evasion).toBe(0);
      expect(res.clean.energyShield).toBe(0);

      // 2x Perfect Iron (+40%): AR = 200 * 2.4 * 1.2 = 576, EV = 0, ES = 0 -> total = 576
      // 1x Foundations + 1x Perfect Iron (+20%):
      //   AR = 230 * 2.2 * 1.2 = 607, EV = 30 * 1.2 * 1.2 = 43, ES = 10 * 1.2 * 1.2 = 14 -> total = 664
      expect(res.potential.totalDefense).toBe(664);
      expect(res.plan.map((p) => p.augmentId)).toEqual([
        AUGMENT_IDS.foundations,
        AUGMENT_IDS.perfectIron,
      ]);
    });
  });

  describe('1.0 lock rules, quality caps, amplification split, and slot detection', () => {
    it('prevents adding sockets/quality on Sanctified items while allowing unlocked socket overrides, and freezes Mirrored items completely', () => {
      const sanctified: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Dual Bow',
        sanctified: true,
        sockets: [{ group: 0, type: 'rune' }],
        properties: [{ name: 'Attacks per Second', type: 13, values: [['1.50', 0]] }],
        extended: { dps: 300, pdps: 300, edps: 0 },
      };
      const sancRes = normalizePoe2Item(sanctified);
      expect(sancRes?.type).toBe('weapon');
      if (sancRes?.type !== 'weapon') return;
      expect(sancRes.socketAnalysis.isSanctified).toBe(true);
      expect(sancRes.socketAnalysis.canAddSockets).toBe(false);
      expect(sancRes.socketAnalysis.targetSockets).toBe(1);
      expect(sancRes.socketAnalysis.overridableSockets).toBe(1);
      expect(sancRes.potential.pdps).toBe(360);

      const mirrored: RawPoeItem = { ...sanctified, sanctified: false, mirrored: true };
      const mirRes = normalizePoe2Item(mirrored);
      expect(mirRes?.type).toBe('weapon');
      if (mirRes?.type !== 'weapon') return;
      expect(mirRes.socketAnalysis.isMirrored).toBe(true);
      expect(mirRes.socketAnalysis.overridableSockets).toBe(0);
      expect(mirRes.potential.pdps).toBe(300);
    });

    it('respects fixed-socket and no-socket modifiers', () => {
      const threeSocketMace: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Warpick',
        sockets: [{ group: 0, type: 'rune' }],
        implicitMods: [{ description: 'Has 3 Sockets' }],
        properties: [{ name: 'Attacks per Second', type: 13, values: [['1.40', 0]] }],
        extended: { dps: 200, pdps: 200, edps: 0 },
      };
      const maceRes = normalizePoe2Item(threeSocketMace);
      expect(maceRes?.socketAnalysis.hasFixedSockets).toBe(true);
      expect(maceRes?.socketAnalysis.targetSockets).toBe(3);

      const noSocketGloves: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Gauntlets',
        sockets: [{ group: 0, type: 'jewel' }],
        runeMods: [
          { description: 'Destroys all augment sockets on the item to create a Jewel socket' },
        ],
        properties: [{ name: 'Armour', type: 16, values: [['200', 0]] }],
        extended: { ar: 200 },
      };
      const gloveRes = normalizePoe2Item(noSocketGloves);
      expect(gloveRes?.socketAnalysis.hasNoSockets).toBe(true);
      expect(gloveRes?.socketAnalysis.targetSockets).toBe(0);
      expect(gloveRes?.socketAnalysis.overridableSockets).toBe(0);
    });

    it('projects reachable 40% quality cap on modifiable items with Maximum Quality is 40%', () => {
      // Uncorrupted 1H mace with Legacy of Serle's Grit (SocketBound, Maximum Quality is 40%)
      // Currently 20% quality, pdps = 240 (1.2x), 1 socket occupied by Serle's Grit -> 0 overridable sockets
      // Scaling 20% -> 40% quality gives 240 * (1.4 / 1.2) = 280
      const mace: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert One Hand Mace',
        sockets: [{ group: 0, type: 'rune' }],
        socketedItems: [
          {
            baseType: "Legacy of Serle's Grit",
            runeMods: [
              { description: '[SocketBound|Socket-Bound]' },
              { description: 'Maximum Quality is 40%', hash: 'rune.stat_275498888' },
            ],
          },
        ],
        runeMods: [{ description: 'Maximum Quality is 40%', hash: 'rune.stat_275498888' }],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Attacks per Second', type: 13, values: [['1.50', 0]] },
        ],
        extended: { dps: 240, pdps: 240, edps: 0 },
      };

      const res = normalizePoe2Item(mace);
      expect(res?.type).toBe('weapon');
      if (res?.type !== 'weapon') return;
      expect(res.baselineQuality).toBe(20);
      expect(res.targetQuality).toBe(40);
      expect(res.socketAnalysis.lockedSockets).toBe(1);
      expect(res.socketAnalysis.lockedAugmentNames).toEqual(["Legacy of Serle's Grit"]);
      expect(res.potential.pdps).toBe(280);
    });

    it('separates Rune-only vs Soul-Core-only local effect amplification', () => {
      // Morior-style Soul-Core-only +100% effect does NOT amplify Perfect Iron Rune,
      // but DOES amplify Soul Core of Quipolatl (+5% APS -> +10% APS)!
      const weapon: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Quarterstaff',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [{ name: 'Attacks per Second', type: 13, values: [['1.50', 0]] }],
        explicitMods: [
          {
            description: '100% increased effect of Socketed Soul Cores',
            hash: 'explicit.stat_4065505214',
          },
        ],
        extended: { dps: 500, pdps: 0, edps: 500 },
      };

      const withAps = normalizePoe2Item(weapon, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'flat_lightning', tier: 'perfect', allowApsCore: true },
      });
      expect(withAps?.type).toBe('weapon');
      if (withAps?.type !== 'weapon') return;

      // 1x Quipolatl (5% * 2.0 = +10% APS -> 1.65 APS) + 1x Perfect Storm (20.5 * 1.0 * 1.65 = 33.825):
      // edps = 500 * 1.1 + 33.825 = 583.83 (beats 2x Storm = 500 + 41 * 1.5 = 561.5)
      expect(withAps.potential.aps).toBe(1.65);
      expect(withAps.potential.edps).toBe(583.83);
      expect(withAps.plan.map((p) => p.augmentId)).toEqual([
        AUGMENT_IDS.quipolatl,
        AUGMENT_IDS.perfectStorm,
      ]);
    });

    it('recognizes PoE 2 1.0 Scepters and Offhand/Talismans icon art paths regardless of localized baseType', () => {
      const twTalisman: RawPoeItem = {
        baseType: '變形魔符',
        icon: encodeIconArt('2DItems/Offhand/Talismans/Talisman01'),
      };
      expect(resolveEquipmentSlot(twTalisman)).toBe('two_hand_weapon');

      const twSceptre: RawPoeItem = {
        baseType: '徵兆權杖',
        icon: encodeIconArt('2DItems/Weapons/OneHandWeapons/Scepters/Basetypes/Scepter01'),
        sockets: [{ group: 0, type: 'rune' }],
        properties: [{ name: '精魂', type: 40, values: [['100', 0]] }],
      };
      const res = normalizePoe2Item(twSceptre, DEFAULT_RUNE_SELECTION, {
        rates: {
          primary: 'exalted',
          rates: { exalted: 1, etcher: 10, 'rabbit-idol': 5 },
        },
        listingPrice: { amount: 20, currency: 'exalted' },
      });
      expect(res?.type).toBe('sceptre');
      if (res?.type !== 'sceptre') return;
      expect(res.current.spirit).toBe(100);
      // PoE 2 權杖品質（奧術蝕刻師）僅影響賦予技能品質、不影響精魂：0% 與 20% 品質皆為 100 × 1.15 = 115，且不計品質通貨成本
      expect(res.clean.spirit).toBe(100);
      expect(res.potential.spirit).toBe(115);
      expect(res.targetQuality).toBe(0);
      expect(res.completionCost?.missingQualityOrbs).toBe(0);
      expect(res.completionCost?.totalPrimary).toBe(5);

      const twSceptre20Qual: RawPoeItem = {
        ...twSceptre,
        properties: [
          { name: '品質', type: 6, values: [['+20%', 1]] },
          { name: '精魂', type: 40, values: [['100', 0]] },
        ],
      };
      const res20 = normalizePoe2Item(twSceptre20Qual);
      expect(res20?.type).toBe('sceptre');
      if (res20?.type === 'sceptre') {
        expect(res20.clean.spirit).toBe(100);
        expect(res20.potential.spirit).toBe(115);
      }
    });
  });

  describe('Weapon Auto Optimal boundaries & orthogonal APS Core toggle', () => {
    it('excludes Chaos flat from auto_dps and compares Iron vs Storm with optional APS Core mix', () => {
      // Pure elemental weapon (0 pdps, 400 edps, APS 2.0, 2 sockets)
      const eleBow: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Dualstring Bow',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [{ name: 'Attacks per Second', type: 13, values: [['2.00', 0]] }],
        extended: { dps: 400, pdps: 0, edps: 400 },
      };

      const autoDps = normalizePoe2Item(eleBow, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', allowApsCore: false },
      });
      expect(autoDps?.type).toBe('weapon');
      if (autoDps?.type !== 'weapon') return;
      // Should pick 2x Perfect Storm (NOT Citaqualotl Chaos!)
      expect(autoDps.plan).toEqual([
        {
          augmentId: AUGMENT_IDS.perfectStorm,
          name: 'Perfect Storm Rune',
          augmentType: 'rune',
          count: 2,
        },
      ]);
      expect(autoDps.potential.edps).toBe(482);

      // With orthogonal allowApsCore enabled: 1x Quipolatl (+5% APS -> 2.1) + 1x Storm = 400*1.05 + 20.5*2.1 = 463.05
      // vs 2x Storm = 482 -> keeps 2x Storm because higher DPS!
      // Now try a higher base edps (1200) where 1x Quipolatl wins:
      const highEleBow: RawPoeItem = {
        ...eleBow,
        extended: { dps: 1200, pdps: 0, edps: 1200 },
      };
      const highAutoWithAps = normalizePoe2Item(highEleBow, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', allowApsCore: true },
      });
      expect(highAutoWithAps?.type).toBe('weapon');
      if (highAutoWithAps?.type !== 'weapon') return;
      // 1x Quipolatl + 1x Storm: 1200*1.05 + 20.5*2.1 = 1303.05 > 2x Storm (1282)
      expect(highAutoWithAps.potential.dps).toBe(1303.05);
      expect(highAutoWithAps.plan[0]?.augmentId).toBe(AUGMENT_IDS.quipolatl);

      // High physical weapon: Perfect Iron beats Perfect Storm in auto_dps
      const physAxe: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Vaal Axe',
        sockets: [{ group: 0, type: 'rune' }],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Attacks per Second', type: 13, values: [['1.20', 0]] },
        ],
        explicitMods: [
          { description: '100% increased Physical Damage', hash: 'explicit.stat_1509134228' },
        ],
        // base phys avg = 200 -> pdps = 200 * 2.0 * 1.2 * 1.2 = 576
        extended: { dps: 576, pdps: 576, edps: 0 },
      };
      const autoPhysWin = normalizePoe2Item(physAxe, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', allowApsCore: false },
      });
      expect(autoPhysWin?.type).toBe('weapon');
      if (autoPhysWin?.type !== 'weapon') return;
      // 2-hand axe defaults to 2 sockets -> 2x Perfect Iron: 576 * 2.4 / 2.0 = 691.2 > 2x Perfect Storm (+49.2 -> 625.2)
      expect(autoPhysWin.plan[0]?.augmentId).toBe(AUGMENT_IDS.perfectIron);
      expect(autoPhysWin.plan[0]?.count).toBe(2);
      expect(autoPhysWin.potential.pdps).toBe(691.2);
      expect(autoPhysWin.potential.pdph).toBe(576);
    });

    it('supports greater/normal tier budgets, allowChaosCore mix, and pure-Ward fallback in auto_def', () => {
      const eleBow: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Dualstring Bow',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Attacks per Second', type: 13, values: [['2.00', 0]] },
        ],
        extended: { dps: 400, pdps: 0, edps: 400 },
      };

      // auto_dps (greater) on pure elemental bow: 2x Greater Storm (15.5) * 2.0 APS = +62 eDPS -> 462
      const autoDpsGreater = normalizePoe2Item(eleBow, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', tier: 'greater' },
      });
      expect(autoDpsGreater?.type).toBe('weapon');
      if (autoDpsGreater?.type === 'weapon') {
        expect(autoDpsGreater.potential.edps).toBe(462);
        expect(autoDpsGreater.plan[0]?.augmentId).toBe(AUGMENT_IDS.greaterStorm);
      }

      // allowChaosCore on auto_dps: 1x Citaqualotl (24) + 1x Perfect Storm (20.5) = 44.5 * 2 = +89 > 2x Storm (+82)
      const autoWithChaos = normalizePoe2Item(eleBow, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', tier: 'perfect', allowChaosCore: true },
      });
      expect(autoWithChaos?.type).toBe('weapon');
      if (autoWithChaos?.type === 'weapon') {
        expect(autoWithChaos.potential.dps).toBe(489);
        expect(autoWithChaos.plan.map((p) => p.augmentId)).toEqual([
          AUGMENT_IDS.citaqualotlChaos,
          AUGMENT_IDS.perfectStorm,
        ]);
      }

      // auto_def on a pure-Ward chest automatically evaluates optimal Ward instead of returning 0 gain
      const pureWardChest: RawPoeItem = {
        realm: 'poe2',
        baseType: "Runefather's Grasping Mail",
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Runic Ward', type: 54, values: [['990', 1]] },
        ],
        explicitMods: [
          { description: '50% increased Runic Ward', hash: 'explicit.stat_830161081' },
        ],
        extended: { ward: 990 },
      };
      const autoDefWard = normalizePoe2Item(pureWardChest, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'auto_def', tier: 'perfect' },
      });
      expect(autoDefWard?.type).toBe('armour');
      if (autoDefWard?.type === 'armour') {
        expect(autoDefWard.potential.ward).toBe(1254);
        expect(autoDefWard.plan[0]?.augmentId).toBe(AUGMENT_IDS.wardingReinforcement);
      }

      // normal tier budget: 2x Storm Rune (1-20, avg 10.5) * 2.0 APS = +42 eDPS -> 442
      const autoDpsNormal = normalizePoe2Item(eleBow, {
        ...DEFAULT_RUNE_SELECTION,
        weaponRune: { type: 'auto_dps', tier: 'normal' },
      });
      expect(autoDpsNormal?.type).toBe('weapon');
      if (autoDpsNormal?.type === 'weapon') {
        expect(autoDpsNormal.potential.edps).toBe(442);
        expect(autoDpsNormal.plan[0]?.augmentId).toBe(AUGMENT_IDS.storm);
      }

      // normal tier armour: 2x Iron Rune (+32% def) on 500 AR -> 660
      const normalChest: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Vaal Cuirass',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'rune' },
        ],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Armour', type: 16, values: [['500', 0]] },
        ],
        extended: { ar: 500 },
      };
      const armourNormal = normalizePoe2Item(normalChest, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'def_percent', tier: 'normal' },
      });
      expect(armourNormal?.type).toBe('armour');
      if (armourNormal?.type === 'armour') {
        expect(armourNormal.potential.armour).toBe(660);
        expect(armourNormal.plan[0]?.augmentId).toBe(AUGMENT_IDS.iron);
      }
    });
  });

  describe('Shield Block & Sceptre Spirit overrides', () => {
    it('calculates Ox Idol block override and strips existing Ox Idol when overriding to defence runes', () => {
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

      const defOverride = normalizePoe2Item(shield, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'def_percent', tier: 'perfect' },
      });
      expect(defOverride?.type).toBe('armour');
      if (defOverride?.type !== 'armour') return;
      expect(defOverride.hasShieldBlock).toBe(true);
      expect(defOverride.clean.block).toBe(25);
      expect(defOverride.potential.block).toBe(25);
      expect(defOverride.potential.diffBlock).toBe(-4);
      expect(defOverride.potential.armour).toBe(480);

      const blockOverride = normalizePoe2Item(shield, {
        ...DEFAULT_RUNE_SELECTION,
        armourRune: { type: 'block_percent' },
      });
      expect(blockOverride?.type).toBe('armour');
      if (blockOverride?.type !== 'armour') return;
      expect(blockOverride.potential.block).toBe(29);
      expect(blockOverride.potential.diffBlock).toBe(0);
    });
  });

  describe('Bundled socketables.json alignment, jewel sockets & corrupted/sanctified restriction', () => {
    it('every AUGMENT_IDS constant exists in bundled public/json/poe2/socketables.json', () => {
      const raw = JSON.parse(
        readFileSync(resolve(process.cwd(), 'public/json/poe2/socketables.json'), 'utf8'),
      ) as { entries: Array<{ id: string }> };
      const catalogIds = new Set(raw.entries.map((e) => e.id));
      for (const [key, metadataId] of Object.entries(AUGMENT_IDS)) {
        expect(
          catalogIds.has(metadataId),
          `AUGMENT_IDS.${key} (${metadataId}) missing from socketables.json`,
        ).toBe(true);
      }
    });

    it('excludes jewel-socketed items from filledSockets on mixed rune + jewel socket equipment', () => {
      const mixedItem: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Dualstring Bow',
        sockets: [
          { group: 0, type: 'rune' },
          { group: 1, type: 'jewel' },
        ],
        socketedItems: [
          {
            socket: 1,
            baseType: 'Ruby',
            typeLine: 'Ruby',
            explicitMods: ['+10% to Fire Resistance'],
          },
        ],
        properties: [{ name: 'Attacks per Second', type: 13, values: [['1.5', 0]] }],
        extended: { dps: 300, pdps: 300, edps: 0 },
      };
      const res = normalizePoe2Item(mixedItem);
      expect(res?.socketsCount).toBe(1);
      expect(res?.filledSocketsCount).toBe(0);
    });

    it('respects canSocketInCorruptedSanctified: false when evaluating corrupted or sanctified items', () => {
      const restrictedCatalog = {
        schemaVersion: 1 as const,
        patch: '1.0.0.3.3',
        socketBoundNames: [],
        entries: [
          {
            id: AUGMENT_IDS.perfectIron,
            name: 'Perfect Iron Rune',
            augmentType: 'rune' as const,
            tier: 'perfect' as const,
            requiredLevel: 50,
            canSocketInCorruptedSanctified: false as const,
            targets: [
              {
                category: 'Martial Weapon',
                effects: [{ kind: 'phys_percent' as const, value: 20 }],
              },
            ],
          },
        ],
      };
      const corruptedBow: RawPoeItem = {
        realm: 'poe2',
        baseType: 'Expert Dualstring Bow',
        corrupted: true,
        sockets: [{ group: 0, type: 'rune' }],
        properties: [
          { name: 'Quality', type: 6, values: [['+20%', 1]] },
          { name: 'Attacks per Second', type: 13, values: [['1.5', 0]] },
        ],
        extended: { dps: 300, pdps: 300, edps: 0 },
      };
      const res = normalizePoe2Item(corruptedBow, DEFAULT_RUNE_SELECTION, {
        socketables: restrictedCatalog,
      });
      expect(res?.plan).toEqual([]);
    });
  });
});
