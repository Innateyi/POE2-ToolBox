import { describe, expect, it } from 'vitest';
import {
  RELEASE_HIGHLIGHTS,
  getReleaseHighlights,
  toReleaseSeries,
  type ReleaseHighlight,
} from '@/utils/release-highlights';

const FIXTURE: readonly ReleaseHighlight[] = [
  {
    id: 'a',
    release: '1.12',
    section: 'appearance',
    labelKey: 'onboarding.update.highlight.theme',
  },
  { id: 'b', release: '1.13', section: 'modules', labelKey: 'onboarding.update.highlight.modules' },
];

describe('release highlights', () => {
  it('parses the major.minor release series from version strings', () => {
    expect(toReleaseSeries('1.12.0')).toBe('1.12');
    expect(toReleaseSeries('v1.12.3')).toBe('1.12');
    expect(toReleaseSeries('1.12')).toBe('1.12');
    expect(toReleaseSeries('01.012.0')).toBe('1.12');
    expect(toReleaseSeries('')).toBeNull();
    expect(toReleaseSeries(undefined)).toBeNull();
    expect(toReleaseSeries('next')).toBeNull();
  });

  it('returns highlights of the current series, including patch versions', () => {
    expect(getReleaseHighlights('v1.12.0', FIXTURE, '1.11.0').map((h) => h.id)).toEqual(['a']);
    expect(getReleaseHighlights('1.12.4', FIXTURE, '1.12.3').map((h) => h.id)).toEqual(['a']);
    expect(getReleaseHighlights('1.13.0', FIXTURE, '1.12.1').map((h) => h.id)).toEqual(['b']);
    expect(getReleaseHighlights('1.14.0', FIXTURE, '1.13.0')).toEqual([]);
    expect(getReleaseHighlights(undefined, FIXTURE, '1.12.0')).toEqual([]);
  });

  it('includes every series after the version the user upgraded from', () => {
    const multi: readonly ReleaseHighlight[] = [
      ...FIXTURE,
      {
        id: 'c',
        release: '1.11',
        section: 'localization',
        labelKey: 'onboarding.update.highlight.theme',
      },
      {
        id: 'd',
        release: '1.14',
        section: 'modules',
        labelKey: 'onboarding.update.highlight.modules',
      },
    ];
    // 1.11 直接升到 1.13：補上 1.12 的項目，不含已看過的 1.11 與未來的 1.14
    expect(getReleaseHighlights('1.13.0', multi, '1.11.2').map((h) => h.id)).toEqual(['a', 'b']);
    // 1.12 升到 1.13：只顯示 1.13
    expect(getReleaseHighlights('1.13.0', multi, '1.12.1').map((h) => h.id)).toEqual(['b']);
    // 同系列小版更新：仍顯示該系列
    expect(getReleaseHighlights('1.13.1', multi, '1.13.0').map((h) => h.id)).toEqual(['b']);
  });

  it('shows every series up to the current one when the upgrade source is unknown', () => {
    expect(getReleaseHighlights('1.13.0', FIXTURE, undefined).map((h) => h.id)).toEqual(['a', 'b']);
    expect(getReleaseHighlights('1.12.0', FIXTURE, 'garbage').map((h) => h.id)).toEqual(['a']);
  });

  it('declares every shipped highlight with a valid release series', () => {
    for (const highlight of RELEASE_HIGHLIGHTS) {
      expect(highlight.release).toMatch(/^\d+\.\d+$/);
    }
  });

  it('surfaces the 1.15 entries when upgrading from 1.14', () => {
    expect(
      getReleaseHighlights('1.15.0', RELEASE_HIGHLIGHTS, '1.14.0').map((h) => ({
        id: h.id,
        section: 'section' in h ? h.section : undefined,
      })),
    ).toEqual([
      { id: 'similar-search', section: 'resultDisplay' },
      { id: 'two-column-layout', section: 'pageLayout' },
      { id: 'highlight-style', section: 'resultDisplay' },
    ]);
  });

  it('surfaces the 1.17 entries when upgrading from 1.16: settings rows plus opening Market Analytics', () => {
    expect(
      getReleaseHighlights('1.17.0', RELEASE_HIGHLIGHTS, '1.16.0').map((h) =>
        'action' in h
          ? { id: h.id, action: h.action }
          : { id: h.id, section: h.section, rowId: h.rowId },
      ),
    ).toEqual([
      { id: 'filter-shortcuts', section: 'searchHotkeys', rowId: 'enable-filter-shortcuts' },
      { id: 'smart-search', section: 'searchHotkeys', rowId: 'enable-smart-search' },
      { id: 'market-analytics', action: 'open-market-analytics' },
    ]);
  });

  it('surfaces the 1.18 rune override entry only on PoE 2 when upgrading from 1.17', () => {
    const summarize = (list: readonly ReleaseHighlight[]) =>
      list.map((h) =>
        'action' in h
          ? { id: h.id, action: h.action }
          : { id: h.id, section: h.section, rowId: h.rowId },
      );

    expect(summarize(getReleaseHighlights('1.18.0', RELEASE_HIGHLIGHTS, '1.17.1', 'poe2'))).toEqual(
      [{ id: 'rune-override', section: 'resultDisplay', rowId: 'enable-item-normalizer' }],
    );

    expect(getReleaseHighlights('1.18.0', RELEASE_HIGHLIGHTS, '1.17.1', 'poe1')).toEqual([]);
  });
});
