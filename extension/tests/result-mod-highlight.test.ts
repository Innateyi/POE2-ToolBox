// @vitest-environment happy-dom
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';
import { describe, expect, it, afterEach } from 'vitest';
import {
  ResultModHighlighterAdapter,
  extractEnabledStatIds,
} from '@/entrypoints/content/logic/result-mod-highlighter';
import {
  RESULT_MOD_HIGHLIGHT_COLORS,
  RESULT_MOD_HIGHLIGHT_STYLES,
} from '@/utils/preferences-contract';
import {
  RESULT_MOD_HIGHLIGHT_COLOR_ATTR,
  RESULT_MOD_HIGHLIGHT_PALETTES,
  RESULT_MOD_HIGHLIGHT_STYLE_ATTR,
  buildResultModHighlightCss,
  getResultModHighlightPreviewStyle,
} from '@/utils/result-mod-highlight';

describe('result-mod-highlight customization', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR);
    document.documentElement.removeAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR);
  });

  it('builds oklch-only CSS rules covering every highlight style and color preset including defaults', () => {
    const css = buildResultModHighlightCss();
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).toContain('.poexd-filter-mod-highlight');
    for (const style of RESULT_MOD_HIGHLIGHT_STYLES) {
      expect(css).toContain(`[${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="${style}"]`);
    }
    for (const color of RESULT_MOD_HIGHLIGHT_COLORS) {
      expect(css).toContain(`[${RESULT_MOD_HIGHLIGHT_COLOR_ATTR}="${color}"]`);
    }
    // 無外框樣式（bar／fill）以負左外距抵銷左內距，使詞綴文字左緣與其他詞綴對齊；沉浸模式維持零負外距避免破框
    expect(css).toContain('padding: 1px 0 1px 8px;\n        margin: 1px 0 1px -8px;');
    expect(css).toContain('padding: 1px 0 1px 6px;\n        margin: 1px 0 1px -6px;');
    expect(css).toContain(
      `[${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="bar"] ${TRADE_ROOT_SELECTOR} .results:not(.compact) .poexd-filter-mod-highlight`,
    );
  });

  it('never uses the border shorthand on the trade page so official border-image banners survive', () => {
    // 官方褻瀆詞綴的墨綠橫幅是 border-image；border 簡寫會把它重設成 none
    const css = buildResultModHighlightCss();
    expect(css).not.toMatch(/(^|[\s;{])border\s*:/);
    expect(css).not.toMatch(/border-image/);
    expect(css).toContain('border-style: solid;');
  });

  it('keeps highlights visible above the official banner on desecrated lines without framing bar/fill', () => {
    const css = buildResultModHighlightCss();
    // 有外框的樣式（glow／subtle）以 outline 疊在橫幅上
    for (const style of ['glow', 'subtle']) {
      expect(css).toContain(
        `[${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="${style}"] .item-mod--desecrated.poexd-filter-mod-highlight`,
      );
    }
    expect(css).toMatch(/outline: 1px solid var\(--poexd-mod-hl-border\);\s*outline-offset: -1px;/);
    // bar／fill 原本就沒有外框，不加 outline；bar 的左側線條改由疊在橫幅上方的 ::before 繪製
    expect(css).not.toMatch(/="(bar|fill)"\][^{]*desecrated[^{]*\{[^}]*outline/);
    expect(css).toMatch(
      new RegExp(
        `\\[${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="bar"\\] \\.item-mod--desecrated\\.poexd-filter-mod-highlight::before\\s*\\{[^}]*background: var\\(--poexd-mod-hl-bar\\);`,
      ),
    );
  });

  it('produces matching preview inline styles for all style and color combinations', () => {
    for (const style of RESULT_MOD_HIGHLIGHT_STYLES) {
      for (const color of RESULT_MOD_HIGHLIGHT_COLORS) {
        const preview = getResultModHighlightPreviewStyle(style, color);
        const palette = RESULT_MOD_HIGHLIGHT_PALETTES[color];
        if (style === 'glow') {
          expect(preview.backgroundColor).toBe(palette.bg);
          expect(preview.boxShadow).toContain(palette.glow);
        } else if (style === 'subtle') {
          expect(preview.backgroundColor).toBe(palette.bgSubtle);
          expect(preview.boxShadow).toBe('none');
        } else if (style === 'bar') {
          expect(preview.backgroundColor).toBe(palette.bgSubtle);
          expect(preview.boxShadow).toContain(palette.bar);
        } else {
          expect(preview.backgroundColor).toBe(palette.bg);
          expect(preview.boxShadow).toBe('none');
          expect(preview.border).toBe('none');
        }
      }
    }
  });

  it('excludes disabled groups/filters, NOT groups, and negative-weight filters from highlight stat IDs', () => {
    const ids = extractEnabledStatIds({
      stats: [
        {
          type: 'and',
          filters: [{ id: 'explicit.stat_life' }, { id: 'explicit.stat_disabled', disabled: true }],
        },
        {
          type: 'not',
          filters: [{ id: 'explicit.stat_excluded_by_not' }],
        },
        {
          type: 'weight',
          filters: [
            { id: 'explicit.stat_weight_pos', value: { weight: 2 } },
            { id: 'explicit.stat_weight_pos_str', value: { weight: '2' } },
            { id: 'explicit.stat_weight_default', value: {} },
            { id: 'explicit.stat_weight_empty_str', value: { weight: '' } },
            { id: 'explicit.stat_weight_neg', value: { weight: -1 } },
            { id: 'explicit.stat_weight_neg_str', value: { weight: '-2' } },
          ],
        },
        {
          type: 'weight2',
          filters: [
            { id: 'explicit.stat_weight2_pos', value: { weight: 1.5 } },
            { id: 'explicit.stat_weight2_neg', value: { weight: -0.5 } },
          ],
        },
        {
          type: 'count',
          disabled: true,
          filters: [{ id: 'explicit.stat_disabled_group' }],
        },
      ],
    });

    expect(ids).toEqual(
      new Set([
        'explicit.stat_life',
        'explicit.stat_weight_pos',
        'explicit.stat_weight_pos_str',
        'explicit.stat_weight_default',
        'explicit.stat_weight_empty_str',
        'explicit.stat_weight2_pos',
      ]),
    );
  });

  it('highlights only the matched line when a granted skill sits directly in the item body', () => {
    // poe-next：技能列是物品內容的直接子元素，沒有自己的外層 DIV；詞綴列仍包在 .item-mod 裡
    document.body.innerHTML = `
      <div class="results"><div class="row"><div class="item-popup__content">
        <div class="item-property item-popup__property"><span>Sceptre</span></div>
        <hr class="item-popup__separator">
        <span data-field="stat.skill.summon_skeleton_warrior" class="s lc item-popup__property--skill"><span>Grants Skill</span></span>
        <hr class="item-popup__separator">
        <div class="item-mod item-mod--explicit"><span data-field="stat.explicit.stat_3984865854" class="s lc"><span>33% increased Spirit</span></span></div>
        <div class="item-mod item-mod--explicit"><span data-field="stat.explicit.stat_101878827" class="s lc"><span>52% increased Presence Area of Effect</span></span></div>
      </div></div></div>`;
    const adapter = new ResultModHighlighterAdapter(document);
    adapter.setEnabled(true);
    adapter.handleSearchQuery('id', {
      stats: [
        {
          type: 'and',
          filters: [{ id: 'skill.summon_skeleton_warrior' }, { id: 'explicit.stat_101878827' }],
        },
      ],
    });

    const highlighted = [...document.querySelectorAll('.poexd-filter-mod-highlight')];
    expect(highlighted.map((element) => element.textContent?.trim())).toEqual([
      'Grants Skill',
      '52% increased Presence Area of Effect',
    ]);
    expect(document.querySelector('.item-popup__content')!.classList).not.toContain(
      'poexd-filter-mod-highlight',
    );

    // 篩選拿掉技能後，技能列的高亮也要移除
    adapter.handleSearchQuery('id', {
      stats: [{ type: 'and', filters: [{ id: 'explicit.stat_101878827' }] }],
    });
    expect(
      [...document.querySelectorAll('.poexd-filter-mod-highlight')].map((element) =>
        element.textContent?.trim(),
      ),
    ).toEqual(['52% increased Presence Area of Effect']);
    adapter.cleanup();
  });

  it('highlights desecrated and fractured result lines matched by an explicit filter', () => {
    // 官方 explicit 篩選也會命中褻瀆／破裂詞綴，但結果列的 data-field 標的是 stat.desecrated.／stat.fractured.
    document.body.innerHTML = `
      <div class="results"><div class="row"><div class="item-popup__content">
        <div class="item-mod item-mod--desecrated"><span data-field="stat.desecrated.stat_2505884597" class="s lc"><span>Desecrated hit</span></span></div>
        <div class="item-mod item-mod--fractured"><span data-field="stat.fractured.stat_3398787959" class="s lc"><span>Fractured hit</span></span></div>
        <div class="item-mod item-mod--desecrated"><span data-field="stat.desecrated.stat_737908626" class="s lc"><span>Unrelated</span></span></div>
        <div class="item-mod item-mod--implicit"><span data-field="stat.implicit.stat_2505884597" class="s lc"><span>Implicit same stat</span></span></div>
      </div></div></div>`;
    const adapter = new ResultModHighlighterAdapter(document);
    adapter.setEnabled(true);
    adapter.handleSearchQuery('id', {
      stats: [
        {
          type: 'and',
          filters: [{ id: 'explicit.stat_2505884597' }, { id: 'explicit.stat_3398787959' }],
        },
      ],
    });

    expect(
      [...document.querySelectorAll('.poexd-filter-mod-highlight')].map((element) =>
        element.textContent?.trim(),
      ),
    ).toEqual(['Desecrated hit', 'Fractured hit']);
    adapter.cleanup();
  });

  it('syncs and cleans up root appearance attributes via ResultModHighlighterAdapter', () => {
    const adapter = new ResultModHighlighterAdapter(document);
    adapter.setAppearance('bar', 'emerald');
    expect(document.documentElement.getAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR)).toBe('bar');
    expect(document.documentElement.getAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR)).toBe('emerald');

    adapter.setAppearance('subtle', 'gold');
    expect(document.documentElement.getAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR)).toBe('subtle');
    expect(document.documentElement.getAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR)).toBe('gold');

    adapter.cleanup();
    expect(document.documentElement.hasAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR)).toBe(false);
    expect(document.documentElement.hasAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR)).toBe(false);
  });
});
