import { describe, expect, it } from 'vitest';
import {
  FILTER_SHORTCUT_MAX_RANGE_VALUES,
  checkShortcutConflict,
  createFilterShortcutForField,
  expandNumericRange,
  filterShortcutKey,
  formatCompactNumber,
  formatShortcutBadge,
  getDefaultFilterShortcuts,
  isValidFilterShortcutList,
  normalizeFilterShortcutList,
  resolveFilterShortcutStickyEdge,
  type FilterShortcutDefinition,
} from '@/utils/filter-shortcuts';

describe('Filter Shortcut Values model', () => {
  describe('expandNumericRange', () => {
    it('expands integer ranges inclusively', () => {
      const res = expandNumericRange({ from: 75, to: 82, step: 1 });
      expect(res).toEqual({ ok: true, values: [75, 76, 77, 78, 79, 80, 81, 82] });
    });

    it('expands decimal ranges without floating-point artifacts', () => {
      const res = expandNumericRange({ from: 1.5, to: 2.0, step: 0.1 });
      expect(res).toEqual({ ok: true, values: [1.5, 1.6, 1.7, 1.8, 1.9, 2] });
    });

    it('rejects non-positive steps and inverted bounds', () => {
      expect(expandNumericRange({ from: 1, to: 10, step: 0 })).toEqual({
        ok: false,
        code: 'non-positive-step',
      });
      expect(expandNumericRange({ from: 1, to: 10, step: -1 })).toEqual({
        ok: false,
        code: 'non-positive-step',
      });
      expect(expandNumericRange({ from: 10, to: 5, step: 1 })).toEqual({
        ok: false,
        code: 'invalid-bounds',
      });
    });

    it('accepts exactly 60 values and rejects 61 or more', () => {
      const ok60 = expandNumericRange({
        from: 1,
        to: FILTER_SHORTCUT_MAX_RANGE_VALUES,
        step: 1,
      });
      expect(ok60.ok).toBe(true);
      if (ok60.ok) expect(ok60.values).toHaveLength(60);

      const fail61 = expandNumericRange({
        from: 1,
        to: FILTER_SHORTCUT_MAX_RANGE_VALUES + 1,
        step: 1,
      });
      expect(fail61).toEqual({
        ok: false,
        code: 'too-many-values',
        count: 61,
        max: 60,
      });
    });
  });

  describe('checkShortcutConflict', () => {
    const base: FilterShortcutDefinition[] = [
      { group: 'misc_filters', field: 'ilvl', defaultMin: 80 },
      { group: 'misc_filters', field: 'corrupted' },
    ];

    it('rejects duplicate group+field regardless of field kind', () => {
      expect(checkShortcutConflict(base, { group: 'misc_filters', field: 'ilvl' })).toBe(
        'duplicate-field',
      );
      expect(checkShortcutConflict(base, { group: 'misc_filters', field: 'corrupted' })).toBe(
        'duplicate-field',
      );
    });

    it('allows distinct fields and ignores the shortcut being edited at ignoreIndex', () => {
      expect(checkShortcutConflict(base, { group: 'misc_filters', field: 'quality' })).toBeNull();
      expect(checkShortcutConflict(base, { group: 'misc_filters', field: 'ilvl' }, 0)).toBeNull();
    });
  });

  describe('badge formatting', () => {
    it('formats unified numeric min/max pairs and compact abbreviations', () => {
      expect(formatCompactNumber(80)).toBe('80');
      expect(formatCompactNumber(1200)).toBe('1.2k');
      expect(formatCompactNumber(2000)).toBe('2k');
      expect(formatCompactNumber(1_500_000)).toBe('1.5M');

      expect(formatShortcutBadge({ kind: 'numeric', value: { min: 80 } })).toBe('80+');
      expect(formatShortcutBadge({ kind: 'numeric', value: { max: 90 } })).toBe('≤90');
      expect(formatShortcutBadge({ kind: 'numeric', value: { min: 20, max: 20 } })).toBe('20');
      expect(formatShortcutBadge({ kind: 'numeric', value: { min: 75, max: 82 } })).toBe('75–82');
      expect(formatShortcutBadge({ kind: 'numeric', value: { min: 1200 } })).toBe('1.2k+');
    });

    it('formats boolean and option badges with truncation for long option labels', () => {
      expect(
        formatShortcutBadge({
          kind: 'boolean',
          value: 'true',
          yesLabel: '是',
          noLabel: '否',
        }),
      ).toBe('是');
      expect(
        formatShortcutBadge({
          kind: 'option',
          value: 'unique',
          optionLabel: '傳奇',
        }),
      ).toBe('傳奇');
      expect(
        formatShortcutBadge({
          kind: 'option',
          value: 'long_cat',
          optionLabel: 'One-Handed Sword',
        }),
      ).toBe('One-Hande…');
    });
  });

  describe('built-in defaults, validation, and legacy normalization', () => {
    it('provides distinct built-in sets for PoE 1 and PoE 2 with unified keys', () => {
      const poe1 = getDefaultFilterShortcuts('poe1');
      const poe2 = getDefaultFilterShortcuts('poe2');

      expect(poe1.map(filterShortcutKey)).toEqual([
        'type_filters.rarity',
        'misc_filters.ilvl',
        'misc_filters.quality',
        'socket_filters.links',
        'misc_filters.corrupted',
        'misc_filters.fractured_item',
        'misc_filters.identified',
        'misc_filters.crafted',
      ]);
      expect(poe2.map(filterShortcutKey)).toEqual([
        'type_filters.rarity',
        'type_filters.ilvl',
        'type_filters.quality',
        'misc_filters.corrupted',
        'misc_filters.fractured_item',
        'misc_filters.identified',
        'misc_filters.desecrated',
        'misc_filters.crafted',
      ]);
      expect(poe1.find((s) => s.field === 'rarity')?.defaultOption).toBe('nonunique');
      expect(poe2.find((s) => s.field === 'rarity')?.defaultOption).toBe('nonunique');
      expect(poe2.find((s) => s.field === 'desecrated')?.defaultOption).toBe('false');
      expect(poe1.find((s) => s.field === 'corrupted')?.defaultOption).toBe('false');
      expect(isValidFilterShortcutList(poe1)).toBe(true);
      expect(isValidFilterShortcutList(poe2)).toBe(true);
    });

    it('rejects malformed lists, inverted default presets, and duplicate fields', () => {
      expect(isValidFilterShortcutList('not-an-array')).toBe(false);
      expect(isValidFilterShortcutList([{ group: '', field: 'ilvl' }])).toBe(false);
      expect(
        isValidFilterShortcutList([
          { group: 'misc_filters', field: 'ilvl', defaultMin: 90, defaultMax: 70 },
        ]),
      ).toBe(false);
      expect(
        isValidFilterShortcutList([
          { group: 'misc_filters', field: 'ilvl' },
          { group: 'misc_filters', field: 'ilvl' },
        ]),
      ).toBe(false);
      expect(
        isValidFilterShortcutList([
          {
            group: 'misc_filters',
            field: 'ilvl',
            values: { from: 1, to: 100, step: 1 },
          },
        ]),
      ).toBe(false);
    });

    it('normalizes legacy duplicate entries down to one per field', () => {
      const normalized = normalizeFilterShortcutList([
        { group: 'misc_filters', field: 'ilvl', defaultMin: 80 },
        { group: 'misc_filters', field: 'ilvl', defaultMax: 84 },
        { group: 'misc_filters', field: 'corrupted' },
      ]);
      expect(normalized).toEqual([
        { group: 'misc_filters', field: 'ilvl', defaultMin: 80 },
        { group: 'misc_filters', field: 'corrupted' },
      ]);
    });

    it('provides socket range presets for rune_sockets and total_augment_sockets', () => {
      for (const field of ['rune_sockets', 'total_augment_sockets']) {
        expect(
          createFilterShortcutForField({
            group: 'equipment_filters',
            field,
            kind: 'numeric',
          }),
        ).toEqual({
          group: 'equipment_filters',
          field,
          values: { from: 1, to: 3, step: 1 },
          defaultMin: 2,
        });
      }
    });
  });

  describe('sticky edge', () => {
    it('pins the bar to the edge it is docked at only when sticky is on', () => {
      expect(resolveFilterShortcutStickyEdge('top', true)).toBe('top');
      expect(resolveFilterShortcutStickyEdge('bottom', true)).toBe('bottom');
      expect(resolveFilterShortcutStickyEdge('top', false)).toBeNull();
      expect(resolveFilterShortcutStickyEdge('bottom', false)).toBeNull();
    });
  });
});
