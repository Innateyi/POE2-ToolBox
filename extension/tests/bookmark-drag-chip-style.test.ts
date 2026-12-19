import { readFileSync } from 'node:fs';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import { FOLDER_DRAG_CHIP_MAX_WIDTH } from '@/components/sidebar/composables/folder-drag-chip';

function compileStyles(file: string): string {
  const { descriptor } = parse(readFileSync(file, 'utf8'));
  return descriptor.styles
    .map(
      (style) =>
        compileStyle({
          source: style.content,
          filename: file,
          id: 'data-v-test',
          scoped: style.scoped,
        }).code,
    )
    .join('\n');
}

describe('folder drag chip styles', () => {
  const compiled = compileStyles('components/sidebar/BookmarkPane.vue');

  it('shrinks the dragged folder to its header so it does not cover the insertion line', () => {
    expect(compiled).toMatch(
      /\.group-container\[data-dnd-dragging\] > :not\(\.group-header-row\)\s*\{\s*display: none !important;/,
    );
  });

  it('offsets the dragged folder by the shift variables and caps its width to the chip width', () => {
    const rule = compiled.match(
      /\.group-container\[data-dnd-dragging\]\s*\{[^}]*margin:[^}]*\}/,
    )?.[0];
    expect(rule).toBeDefined();
    expect(rule).toContain('var(--pxd-folder-drag-shift-y, 0px)');
    expect(rule).toContain('var(--pxd-folder-drag-shift-x, 0px)');
    expect(rule).toContain(`max-width: ${FOLDER_DRAG_CHIP_MAX_WIDTH}px !important`);
    expect(rule).toContain('height: auto !important');
  });
});

describe('offscreen folder card skipping', () => {
  const compiled = compileStyles('components/sidebar/BookmarkFolderNode.vue');

  it('skips offscreen cards only while dragging or armed so their real heights are remembered first', () => {
    // 平時不跳過：從未排版過的卡片只能用 120px 估計值，捲動高度和位置會失準
    const rules = [...compiled.matchAll(/([^{}]+)\{([^}]*content-visibility:[^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, selector] of rules) {
      expect(selector.replace(/\s+/g, ' ')).toContain(
        '.bookmark-pane:is(.is-dragging, .is-drag-armed) .group-container',
      );
    }
    expect(compiled).toMatch(
      /\.group-container\[data-v-test\]\s*\{\s*contain-intrinsic-size: auto 120px;/,
    );
  });
});
