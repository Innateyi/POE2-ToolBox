import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModsTiersArtifact } from '@/utils/affix-lexicon';
import { typeMapPoe2 } from '@/components/sidebar/typeMaps';

const artifact = JSON.parse(
  readFileSync(resolve(__dirname, '../public/json/poe2/mods-tiers.json'), 'utf8'),
) as ModsTiersArtifact;

function countTiersFor(type: string): number {
  return artifact.tiers.filter((tier) => artifact.typeTable[tier.typeIdx]?.includes(type)).length;
}

describe('shipped PoE 2 mod categories', () => {
  it.each([
    'waystone',
    'waystone-t1',
    'waystone-t2',
    'waystone-t3',
    'tablet',
    'breach-tablet',
    'expedition-tablet',
    'delirium-tablet',
    'ritual-tablet',
    'irradiated-tablet',
    'abyss-tablet',
    'overseer-tablet',
    'temple-tablet',
    'relic',
    'urn-relic',
    'seal-relic',
    'amphora-relic',
    'tapestry-relic',
    'vase-relic',
    'coffer-relic',
    'incense-relic',
    'diamond',
    'coin',
  ])('ships affixes for %s', (type) => {
    expect(countTiersFor(type)).toBeGreaterThan(0);
  });

  it('assigns crafted.* trade stat IDs to every liquid emotion tier', () => {
    const liquidTiers = artifact.tiers.filter((tier) => tier.affinities?.includes('liquid'));
    expect(liquidTiers.length).toBeGreaterThan(0);
    for (const tier of liquidTiers) {
      const ids = tier.ids ?? (tier.id ? [tier.id] : []);
      expect(ids.length, `${tier.modId} should have trade stat IDs`).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id, `${tier.modId} should use crafted. prefix`).toMatch(/^crafted\./);
      }
    }
  });

  it('assigns desecrated.* trade stat IDs to waystone abyss mods and ships focus/flask/corrupted-jewel pools', () => {
    const mapAbyssTiers = artifact.tiers.filter((tier) => tier.modId.startsWith('MapAbyss'));
    expect(mapAbyssTiers.length).toBeGreaterThan(0);
    for (const tier of mapAbyssTiers) {
      expect(tier.affinities).toContain('desecrated');
      const ids = tier.ids ?? (tier.id ? [tier.id] : []);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id, `${tier.modId} should use desecrated. prefix`).toMatch(/^desecrated\./);
      }
    }

    expect(
      artifact.tiers.some(
        (tier) =>
          tier.modId.startsWith('FlaskChargesAddedIncreasePercent') &&
          artifact.typeTable[tier.typeIdx]?.includes('life-flask') &&
          artifact.typeTable[tier.typeIdx]?.includes('charm'),
      ),
    ).toBe(true);

    expect(
      artifact.tiers.some(
        (tier) =>
          tier.modId.startsWith('LocalIncreasedEnergyShield') &&
          tier.affinities?.includes('normal') &&
          artifact.typeTable[tier.typeIdx]?.includes('focus'),
      ),
    ).toBe(true);

    expect(
      artifact.tiers.some(
        (tier) =>
          tier.modId.startsWith('CorruptionJewel') &&
          artifact.typeTable[tier.typeIdx]?.includes('ruby'),
      ),
    ).toBe(true);

    // 輕盾（buckler）與盾牌（shield）隔離：純閃避詞綴存在於輕盾、不滲漏進盾牌
    expect(
      artifact.tiers.some(
        (tier) =>
          tier.modId.startsWith('LocalIncreasedEvasionRating') &&
          artifact.typeTable[tier.typeIdx]?.includes('buckler'),
      ),
    ).toBe(true);
    expect(
      artifact.tiers.some((tier) => {
        const types = artifact.typeTable[tier.typeIdx] ?? [];
        return (
          tier.modId.startsWith('LocalIncreasedEvasionRating') &&
          types.includes('shield') &&
          !types.includes('shields_str_dex')
        );
      }),
    ).toBe(false);
  });

  it('only ships categories the sidebar knows how to label', () => {
    const shipped = new Set(artifact.typeTable.flat());
    const unknown = [...shipped].filter((type) => !(type in typeMapPoe2));
    expect(unknown).toEqual([]);
  });
});
