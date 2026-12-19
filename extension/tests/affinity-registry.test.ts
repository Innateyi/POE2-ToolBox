import { afterEach, describe, it, expect } from 'vitest';
import {
  getAffinityProfile,
  poe1AffinityProfile,
  poe2AffinityProfile,
  commonAffinityProfile,
  resolveTierPrimaryAffinity,
  formatAffinityModGroupId,
  parseAffinityModGroupId,
  hasMultiplePrimaryAffinitiesForStat,
  resolveScopedModGroupId,
  getAffinityDisplayName,
  getAffinityPriority,
  getAffinityNavTier,
} from '@/utils/affinity-registry';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';

describe('Affinity Registry & Version Profiles', () => {
  afterEach(() => {
    resetI18nStateForTests('zh-TW');
  });
  it('returns distinct profiles for poe1 and poe2', () => {
    const p1 = getAffinityProfile('poe1');
    const p2 = getAffinityProfile('poe2');

    expect(p1.version).toBe('poe1');
    expect(p2.version).toBe('poe2');
    expect(p1).not.toBe(p2);
  });

  describe('PoE 1 Affinity Profile', () => {
    it('correctly maps crafted. to master and veiled only', () => {
      expect(poe1AffinityProfile.resolveTargetAffinities('crafted.stat_1234')).toEqual([
        'master',
        'veiled',
      ]);
    });

    it('correctly maps veiled. and implicit. in poe1', () => {
      expect(poe1AffinityProfile.resolveTargetAffinities('veiled.stat_1234')).toEqual(['veiled']);
      expect(poe1AffinityProfile.resolveTargetAffinities('implicit.stat_1234')).toEqual([
        'normal',
        'corrupted',
        'synthesis',
        'searing',
        'eater',
      ]);
    });

    it('contains poe1 specific special affinities and categories', () => {
      expect(poe1AffinityProfile.specialExplicitAffinities.has('bestiary')).toBe(true);
      expect(poe1AffinityProfile.specialExplicitAffinities.has('infamous')).toBe(true);
      expect(poe1AffinityProfile.specialExplicitAffinities.has('allflame')).toBe(true);
      expect(poe1AffinityProfile.categoryNames.allflame).toBe('不滅之火');
      expect(poe1AffinityProfile.categoryPriorities.allflame).toBeGreaterThan(
        poe1AffinityProfile.categoryPriorities.normal,
      );
      expect(poe1AffinityProfile.specialExplicitAffinities.has('bonded')).toBe(false);

      expect(poe1AffinityProfile.categoryNames.master).toBe('工藝');
      expect(poe1AffinityProfile.categoryNames.veiled).toBe('隱匿');
      expect(poe1AffinityProfile.categoryNames.bonded).toBeUndefined();
    });
  });

  describe('PoE 2 Affinity Profile', () => {
    it('correctly maps crafted. to essence, perfect_essence, crafted, and liquid', () => {
      expect(poe2AffinityProfile.resolveTargetAffinities('crafted.stat_1234')).toEqual([
        'essence',
        'perfect_essence',
        'crafted',
        'liquid',
      ]);
    });

    it('correctly maps rune. and desecrated. in poe2', () => {
      expect(poe2AffinityProfile.resolveTargetAffinities('rune.stat_1234')).toEqual([
        'socketable',
        'bonded',
      ]);
      expect(poe2AffinityProfile.resolveTargetAffinities('desecrated.stat_1234')).toEqual([
        'desecrated',
      ]);
    });

    it('contains poe2 specific special affinities and categories', () => {
      expect(poe2AffinityProfile.specialExplicitAffinities.has('bonded')).toBe(true);
      expect(poe2AffinityProfile.specialExplicitAffinities.has('desecrated')).toBe(true);
      expect(poe2AffinityProfile.specialExplicitAffinities.has('bloodforged')).toBe(true);
      expect(poe2AffinityProfile.specialExplicitAffinities.has('bestiary')).toBe(false);

      expect(poe2AffinityProfile.categoryNames.bonded).toBe('命定詞綴');
      expect(poe2AffinityProfile.categoryNames.bloodforged).toBe('血鍛');
      expect(poe2AffinityProfile.categoryNames.liquid).toBe('液態情感');
      expect(poe2AffinityProfile.categoryNames.sanctum).toBe('聖域');
      expect(poe2AffinityProfile.categoryNames.orb_of_sacrifice).toBe('奉獻寶珠');
      expect(poe2AffinityProfile.categoryPriorities.bloodforged).toBeGreaterThan(
        poe2AffinityProfile.categoryPriorities.desecrated,
      );
      expect(poe2AffinityProfile.categoryPriorities.bloodforged).toBeLessThan(
        poe2AffinityProfile.categoryPriorities.corrupted,
      );
      expect(poe2AffinityProfile.categoryPriorities.orb_of_sacrifice).toBeGreaterThan(
        poe2AffinityProfile.categoryPriorities.corrupted,
      );
      expect(poe2AffinityProfile.categoryNames.master).toBeUndefined();
      expect(poe2AffinityProfile.resolveTargetAffinities('sanctum.stat_1234')).toEqual(['sanctum']);
      expect(poe2AffinityProfile.resolveTargetAffinities('enchant.stat_1234')).toEqual([
        'corrupted',
        'orb_of_sacrifice',
        'enchant',
      ]);
    });
  });

  describe('Common Affinity Profile (Fallback)', () => {
    it('maps prefixes across both games into safe fallback union', () => {
      expect(commonAffinityProfile.resolveTargetAffinities('crafted.stat_1234')).toEqual([
        'master',
        'veiled',
        'essence',
        'perfect_essence',
        'crafted',
        'liquid',
      ]);
      expect(commonAffinityProfile.resolveTargetAffinities('rune.stat_1234')).toEqual([
        'socketable',
        'bonded',
      ]);
      expect(commonAffinityProfile.resolveTargetAffinities('veiled.stat_1234')).toEqual(['veiled']);
    });

    it('combines special explicit affinities from both games', () => {
      expect(commonAffinityProfile.specialExplicitAffinities.has('bestiary')).toBe(true);
      expect(commonAffinityProfile.specialExplicitAffinities.has('bonded')).toBe(true);
      expect(commonAffinityProfile.specialExplicitAffinities.has('bloodforged')).toBe(true);
    });

    it('resolves affinity categoryNames across zh-TW, zh-CN, and en in the active Display Locale', () => {
      setActiveDisplayLocale('zh-TW');
      expect(getAffinityProfile('poe1').categoryNames.master).toBe('工藝');
      expect(getAffinityProfile('poe1').categoryNames.shaper).toBe('塑界者');
      expect(getAffinityProfile('poe2').categoryNames.bonded).toBe('命定詞綴');
      expect(getAffinityProfile('poe2').categoryNames.bloodforged).toBe('血鍛');
      expect(getAffinityProfile('poe2').categoryNames.liquid).toBe('液態情感');

      setActiveDisplayLocale('zh-CN');
      expect(getAffinityProfile('poe1').categoryNames.master).toBe('工艺');
      expect(getAffinityProfile('poe1').categoryNames.veiled).toBe('隐匿');
      expect(getAffinityProfile('poe2').categoryNames.bonded).toBe('命定词缀');
      expect(getAffinityProfile('poe2').categoryNames.bloodforged).toBe('血锻');
      expect(getAffinityProfile('poe2').categoryNames.liquid).toBe('液态情感');
      expect(getAffinityProfile('poe2').categoryNames.orb_of_sacrifice).toBe('献祭宝珠');

      setActiveDisplayLocale('en');
      expect(getAffinityProfile('poe1').categoryNames.master).toBe('Crafted');
      expect(getAffinityProfile('poe1').categoryNames.veiled).toBe('Veiled');
      expect(getAffinityProfile('poe1').categoryNames.shaper).toBe('Shaper');
      expect(getAffinityProfile('poe2').categoryNames.bonded).toBe('Bonded');
      expect(getAffinityProfile('poe2').categoryNames.bloodforged).toBe('Bloodforged');
      expect(getAffinityProfile('poe2').categoryNames.liquid).toBe('Distilled');
      expect(getAffinityProfile('poe2').categoryNames.orb_of_sacrifice).toBe('Orb of Sacrifice');
    });
  });

  describe('Affinity Primary & Mod-Group Helpers', () => {
    it('normalizes mixed normal affinities and sanctum tags consistently', () => {
      expect(resolveTierPrimaryAffinity(undefined)).toBe('normal');
      expect(resolveTierPrimaryAffinity(['essence', 'normal'])).toBe('normal');
      expect(resolveTierPrimaryAffinity(['soul', 'normal'])).toBe('normal');
      expect(resolveTierPrimaryAffinity(['sanctum', 'normal'])).toBe('sanctum');
      expect(resolveTierPrimaryAffinity(['sanctum', 'corrupted'])).toBe('corrupted');
      expect(resolveTierPrimaryAffinity(['redeemer'])).toBe('redeemer');
    });

    it('formats and parses affinity-scoped modGroup IDs cleanly', () => {
      const formatted = formatAffinityModGroupId('elder', '增加 #% 敏捷');
      expect(formatted).toBe('elder::增加 #% 敏捷');
      expect(parseAffinityModGroupId(formatted)).toEqual({
        affinity: 'elder',
        template: '增加 #% 敏捷',
      });
      expect(parseAffinityModGroupId('增加 #% 敏捷')).toEqual({
        affinity: null,
        template: '增加 #% 敏捷',
      });
    });

    it('resolves scoped modGroup IDs only when a stat spans multiple primary affinities', () => {
      const typeGroups = [
        { officialId: 'explicit.stat_1', tiers: [{ affinities: ['essence', 'normal'] }] },
        { officialId: 'explicit.stat_1', tiers: [{ affinities: ['elder'] }] },
        { officialId: 'explicit.stat_2', tiers: [{ affinities: ['normal'] }] },
        { officialId: 'explicit.stat_2', tiers: [{ affinities: ['essence', 'normal'] }] },
      ];

      expect(hasMultiplePrimaryAffinitiesForStat(['explicit.stat_1'], typeGroups)).toBe(true);
      expect(hasMultiplePrimaryAffinitiesForStat(['explicit.stat_2'], typeGroups)).toBe(false);

      expect(
        resolveScopedModGroupId({
          baseModGroup: '+# 智慧',
          affinities: ['essence', 'normal'],
          statIds: ['explicit.stat_1'],
          typeGroups,
        }),
      ).toBe('normal::+# 智慧');

      expect(
        resolveScopedModGroupId({
          baseModGroup: '+# 最大生命',
          affinities: ['essence', 'normal'],
          statIds: ['explicit.stat_2'],
          typeGroups,
        }),
      ).toBe('+# 最大生命');
    });

    it('looks up affinity display names and priorities with and without version', () => {
      expect(getAffinityDisplayName('redeemer', 'poe1')).toBe('救贖者');
      expect(getAffinityDisplayName('redeemer')).toBe('救贖者');
      expect(getAffinityDisplayName('bonded')).toBe('命定詞綴');
      expect(getAffinityPriority('elder', 'poe1')).toBeLessThan(
        getAffinityPriority('redeemer', 'poe1'),
      );
      expect(getAffinityPriority('unknown_aff')).toBe(999);
    });

    it('groups affinities into sidebar navigation tiers including orb_of_sacrifice', () => {
      expect(getAffinityNavTier('normal')).toBe(0);
      expect(getAffinityNavTier('cluster')).toBe(0);
      expect(getAffinityNavTier('shaper')).toBe(1);
      expect(getAffinityNavTier('essence')).toBe(2);
      expect(getAffinityNavTier('desecrated')).toBe(2);
      expect(getAffinityNavTier('bloodforged')).toBe(2);
      expect(getAffinityNavTier('corrupted')).toBe(3);
      expect(getAffinityNavTier('orb_of_sacrifice')).toBe(3);
      expect(getAffinityNavTier('enchant')).toBe(3);
    });
  });
});
