import { describe, expect, it } from 'vitest';
import { getFolderNestIndent } from '@/components/sidebar/bookmark-folder-depth';

describe('bookmark folder depth presentation', () => {
  it('leaves top-level folders unindented', () => {
    expect(getFolderNestIndent(0)).toBeUndefined();
    expect(getFolderNestIndent(-1)).toBeUndefined();
  });

  it('indents one fixed step per level without a cap', () => {
    expect(getFolderNestIndent(1)).toBe('var(--pxd-space-lg)');
    expect(getFolderNestIndent(2)).toBe('calc(var(--pxd-space-lg) * 2)');
    expect(getFolderNestIndent(3)).toBe('calc(var(--pxd-space-lg) * 3)');
    expect(getFolderNestIndent(8)).toBe('calc(var(--pxd-space-lg) * 8)');
  });
});
