// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ensureResultEnhancementStyle,
  removeAllResultEnhancementStyles,
  removeResultEnhancementStyle,
} from '@/entrypoints/content/logic/result-enhancement-styles';

describe('result mod affix hover popover styles', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeAllResultEnhancementStyles(document);
  });

  it('injects click-through rules for .lc.l / .lc.r and floats .lc.r above hovered .item-mod', () => {
    ensureResultEnhancementStyle('mod-affix-popover', document);

    const styleEl = document.getElementById('poexd-result-mod-affix-popover-style');
    expect(styleEl).not.toBeNull();
    const css = styleEl?.textContent ?? '';

    expect(css).toContain('.results .item-mod > .lc.l,');
    expect(css).toContain('.results .item-mod > .lc.r {');
    expect(css).toContain('pointer-events: none !important;');
    expect(css).toContain('.results .item-mod:hover > .lc.r:has(.d:not(:empty))');
    expect(css).toContain('bottom: calc(100% + 3px) !important;');
    expect(css).toContain('top: auto !important;');
    expect(css).toContain('left: auto !important;');
    expect(css).toContain('right: 6px !important;');
    expect(css).toContain('max-width: calc(100% - 12px) !important;');

    removeResultEnhancementStyle('mod-affix-popover', document);
    expect(document.getElementById('poexd-result-mod-affix-popover-style')).toBeNull();
  });

  it('does not push .lc.r horizontally into mod text in immersion mode when quick filter is enabled', () => {
    ensureResultEnhancementStyle('mod-quick-filter', document);

    const css = document.getElementById('poexd-result-mod-quick-filter-style')?.textContent ?? '';
    expect(css).toContain('.results.compact .poexd-result-mod-host:hover > .lc.l');
    expect(css).not.toContain('.results:not(.compact) .poexd-result-mod-host:hover > .lc.r');
  });
});
