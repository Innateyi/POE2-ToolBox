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

describe('offscreen folder card skipping (anti-Blink-crash policy)', () => {
  const compiled = compileStyles('components/sidebar/BookmarkFolderNode.vue');

  it('forbids content-visibility: auto and contain-intrinsic-* to prevent Chromium compositor OOM/crashes', () => {
    // POE2 All-In-One anti-crash gate: zero content-visibility: auto and zero contain-intrinsic-* in active CSS rules
    const activeCss = compiled.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(activeCss).not.toMatch(/content-visibility\s*:\s*auto/i);
    expect(activeCss).not.toMatch(/contain-intrinsic-/i);
  });
});
