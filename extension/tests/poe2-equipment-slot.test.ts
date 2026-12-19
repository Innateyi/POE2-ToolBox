import { describe, expect, it } from 'vitest';
import { isShieldOrBuckler, resolveEquipmentSlot } from '@/utils/poe2-item-normalizer';

describe('resolveEquipmentSlot (PoE 2 1.0 fallback)', () => {
  it('classifies TrapTool weapons as two_hand_weapon via category or baseType without icon', () => {
    expect(resolveEquipmentSlot({ category: { weapons: ['trap'] } })).toBe('two_hand_weapon');
    expect(resolveEquipmentSlot({ baseType: 'Basket Trap' })).toBe('two_hand_weapon');
  });

  it('classifies Targe, Tower Shield, and Crest Shield via category or baseType without icon', () => {
    expect(resolveEquipmentSlot({ category: { armour: ['targe'] } })).toBe('offhand');
    expect(resolveEquipmentSlot({ category: { armour: ['towershield'] } })).toBe('offhand');
    expect(resolveEquipmentSlot({ category: { armour: ['crestshield'] } })).toBe('offhand');
    expect(resolveEquipmentSlot({ baseType: 'Hardwood Targe' })).toBe('offhand');
    expect(isShieldOrBuckler({ category: { armour: ['targe'] } })).toBe(true);
    expect(isShieldOrBuckler({ category: { armour: ['Targe'] } })).toBe(true);
    expect(isShieldOrBuckler({ category: { armour: ['towershield'] } })).toBe(true);
    expect(isShieldOrBuckler({ category: { armour: ['crestshield'] } })).toBe(true);
  });

  it('does not misclassify items whose baseType or magic affixes contain trap or targe substrings', () => {
    expect(resolveEquipmentSlot({ baseType: 'Trapper Hood' })).toBe('helmet');
    expect(resolveEquipmentSlot({ baseType: 'Runeforged Trapper Hood' })).toBe('helmet');
    expect(resolveEquipmentSlot({ typeLine: 'Wondertrap' })).not.toBe('two_hand_weapon');
    expect(
      resolveEquipmentSlot({ baseType: 'Iron Ring', typeLine: 'Iron Ring of Targeting' }),
    ).toBe('accessory');
    expect(resolveEquipmentSlot({ typeLine: 'Linen Gloves of Targeting' })).toBe('gloves');
    expect(resolveEquipmentSlot({ typeLine: 'Trapping Iron Ring' })).toBe('accessory');
  });
});
