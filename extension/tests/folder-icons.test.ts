import { describe, expect, it } from 'vitest';
import { createUiRuntimeTokenValues, LAYOUT_TOKENS } from '@/lib/tokens';
import {
  applyFolderAppearance,
  findAscendancyFolderIcon,
  getFolderClassIconGroups,
  getFolderImageIcons,
  isDefaultAscendancyBuildName,
  normalizeFolderColor,
  normalizeFolderIcon,
  resolveFolderIcon,
} from '@/utils/folder-icons';

describe('folder icons catalog & helpers', () => {
  it('filters class/ascendancy portraits by game version', () => {
    const poe1Classes = getFolderImageIcons('class', 'poe1');
    const poe2Classes = getFolderImageIcons('class', 'poe2');

    expect(poe1Classes.some((i) => i.id === 'poe1:asc:Slayer')).toBe(true);
    expect(poe1Classes.some((i) => i.id === 'poe2:asc:Invoker')).toBe(false);

    expect(poe2Classes.some((i) => i.id === 'poe2:asc:Invoker')).toBe(true);
    expect(poe2Classes.some((i) => i.id === 'poe1:asc:Slayer')).toBe(false);
  });

  it('groups every base class with its ascendancies without dropping any entry', () => {
    for (const version of ['poe1', 'poe2'] as const) {
      const flat = getFolderImageIcons('class', version);
      const groups = getFolderClassIconGroups(version);
      const groupedIds = groups.flatMap((group) => [
        group.baseClass.id,
        ...group.ascendancies.map((asc) => asc.id),
      ]);

      expect(groupedIds).toHaveLength(flat.length);
      expect(new Set(groupedIds)).toEqual(new Set(flat.map((entry) => entry.id)));
      expect(groups.every((group) => group.ascendancies.length > 0)).toBe(true);
    }

    const poe2ByBase = new Map(
      getFolderClassIconGroups('poe2').map((group) => [
        group.baseClass.id,
        group.ascendancies.map((asc) => asc.id),
      ]),
    );
    expect(poe2ByBase.get('poe2:class:Duelist')).toEqual([
      'poe2:asc:Master at Arms',
      'poe2:asc:Knight',
    ]);
    expect(poe2ByBase.get('poe2:class:Shadow')).toEqual([
      'poe2:asc:Assassin',
      'poe2:asc:Infiltrator',
    ]);
    expect(poe2ByBase.get('poe2:class:Witch')).toEqual([
      'poe2:asc:Infernalist',
      'poe2:asc:Blood Mage',
      'poe2:asc:Lich',
      'poe2:asc:Abyssal Lich',
    ]);
  });

  it('normalizes valid icons and colors while dropping TFT and unknown values', () => {
    expect(normalizeFolderIcon('TFT')).toBeUndefined();
    expect(normalizeFolderIcon('unknown:icon')).toBeUndefined();
    expect(normalizeFolderIcon('poe1:asc:Slayer')).toBe('poe1:asc:Slayer');
    expect(normalizeFolderIcon('item:divine')).toBe('item:divine');
    expect(normalizeFolderIcon('atlas:breach')).toBe('atlas:breach');
    expect(normalizeFolderIcon('lucide:star')).toBe('lucide:star');

    expect(normalizeFolderColor('amber')).toBe('amber');
    expect(normalizeFolderColor('invalid-color')).toBeUndefined();
  });

  it('resolves image and lucide icons with wide flag and version-specific currency art', () => {
    const wide = resolveFolderIcon('poe1:asc:Necromancer', 'poe1');
    expect(wide?.kind).toBe('image');
    if (wide?.kind === 'image') {
      expect(wide.wide).toBe(true);
      expect(wide.url).toContain('poe1-asc-necromancer.webp');
    }

    const poe1Divine = resolveFolderIcon('item:divine', 'poe1');
    const poe2Divine = resolveFolderIcon('item:divine', 'poe2');
    expect(poe1Divine?.kind).toBe('image');
    expect(poe2Divine?.kind).toBe('image');
    if (poe1Divine?.kind === 'image' && poe2Divine?.kind === 'image') {
      expect(poe1Divine.wide).toBe(false);
      expect(poe1Divine.url).toContain('/json/game-icons/poe1-divine.webp');
      expect(poe2Divine.url).toContain('/json/game-icons/poe2-divine.webp');
      expect(poe1Divine.url).not.toBe(poe2Divine.url);
    }

    const poe1Items = getFolderImageIcons('item', 'poe1');
    const poe2Items = getFolderImageIcons('item', 'poe2');
    expect(poe1Items.some((i) => i.id === 'item:scarab')).toBe(true);
    expect(poe2Items.some((i) => i.id === 'item:scarab')).toBe(false);
    expect(poe2Items.some((i) => i.id === 'item:waystone')).toBe(true);
    expect(poe2Items.some((i) => i.id === 'item:spirit')).toBe(true);
    expect(poe1Items.some((i) => i.id === 'item:spirit')).toBe(false);

    const lucide = resolveFolderIcon('lucide:zap');
    expect(lucide).toMatchObject({ kind: 'lucide', iconKey: 'zap' });
  });

  it('matches PoB ascendancy and falls back to base class per game version', () => {
    expect(findAscendancyFolderIcon('poe1', 'Slayer', 'Duelist')).toBe('poe1:asc:Slayer');
    expect(findAscendancyFolderIcon('poe1', 'None', 'Witch')).toBe('poe1:class:Witch');
    expect(findAscendancyFolderIcon('poe2', 'Smith of Kitava', 'Warrior')).toBe(
      'poe2:asc:Smith of Kitava',
    );
    expect(findAscendancyFolderIcon('poe2', 'Invoker', 'Monk')).toBe('poe2:asc:Invoker');
    expect(findAscendancyFolderIcon('poe2', 'Master at Arms', 'Duelist')).toBe(
      'poe2:asc:Master at Arms',
    );
    expect(findAscendancyFolderIcon('poe2', 'Knight', 'Duelist')).toBe('poe2:asc:Knight');
    expect(findAscendancyFolderIcon('poe2', 'Assassin', 'Shadow')).toBe('poe2:asc:Assassin');
    expect(findAscendancyFolderIcon('poe2', 'Infiltrator', 'Shadow')).toBe('poe2:asc:Infiltrator');
    expect(findAscendancyFolderIcon('poe2', undefined, 'Duelist')).toBe('poe2:class:Duelist');
    expect(findAscendancyFolderIcon('poe2', undefined, 'Shadow')).toBe('poe2:class:Shadow');
    expect(findAscendancyFolderIcon('poe2', undefined, 'Sorceress')).toBe('poe2:class:Sorceress');
  });

  it('recognizes default PoB build names across en, zh-TW, and zh-CN and applies folder appearance', () => {
    expect(
      isDefaultAscendancyBuildName('poe1', 'Chieftain Lv.97', 'Chieftain', 'Marauder', 97),
    ).toBe(true);
    expect(isDefaultAscendancyBuildName('poe1', '酋長 Lv.97', 'Chieftain', 'Marauder', 97)).toBe(
      true,
    );
    expect(isDefaultAscendancyBuildName('poe1', '酋长 Lv.97', 'Chieftain', 'Marauder', 97)).toBe(
      true,
    );
    expect(isDefaultAscendancyBuildName('poe1', 'My Custom RF', 'Chieftain', 'Marauder', 97)).toBe(
      false,
    );

    const target: { id: string; icon?: string; color?: string } = {
      id: 'g1',
      icon: 'item:divine',
      color: 'amber',
    };
    applyFolderAppearance(target, { icon: 'TFT', color: undefined });
    expect(target.icon).toBeUndefined();
    expect(target.color).toBeUndefined();
  });

  it('scales folder icon slot and picker geometry tokens with UI Scale while staying Density-invariant', () => {
    const s085 = createUiRuntimeTokenValues({ scale: 0.85, density: 1.0 });
    const s100 = createUiRuntimeTokenValues({ scale: 1.0, density: 1.0 });
    const s120 = createUiRuntimeTokenValues({ scale: 1.2, density: 1.0 });
    const sCompact = createUiRuntimeTokenValues({ scale: 1.0, density: 0.8 });

    expect(s100[LAYOUT_TOKENS.folderIconSlotWidthVar]).toBe('32px');
    expect(s100[LAYOUT_TOKENS.folderIconSlotHeightVar]).toBe('24px');
    expect(s100[LAYOUT_TOKENS.folderIconPickerPanelHeightVar]).toBe('264px');

    expect(s085[LAYOUT_TOKENS.folderIconSlotWidthVar]).toBe('27px');
    expect(s120[LAYOUT_TOKENS.folderIconSlotWidthVar]).toBe('38px');
    expect(s120[LAYOUT_TOKENS.folderIconPickerPanelHeightVar]).toBe('317px');

    expect(sCompact[LAYOUT_TOKENS.folderIconSlotWidthVar]).toBe(
      s100[LAYOUT_TOKENS.folderIconSlotWidthVar],
    );
    expect(sCompact[LAYOUT_TOKENS.folderIconPickerPanelHeightVar]).toBe(
      s100[LAYOUT_TOKENS.folderIconPickerPanelHeightVar],
    );
  });
});
