import { beforeEach, describe, expect, it } from 'vitest';
import { formatDivine } from '@/components/market-analytics/format';
import { resetI18nStateForTests } from '@/utils/i18n';

beforeEach(() => resetI18nStateForTests('en'));

describe('formatDivine', () => {
  it('keeps tiny non-zero amounts visible instead of rounding them to zero', () => {
    expect(formatDivine(0.001)).toContain('<0.01');
    expect(formatDivine(-0.004)).toContain('-<0.01');
    expect(formatDivine(0)).not.toContain('<');
  });

  it('uses fewer decimals for larger amounts, including negative deltas', () => {
    expect(formatDivine(1.234)).toContain('1.23');
    expect(formatDivine(-150.4)).toContain('-150');
    expect(formatDivine(-150.4)).not.toContain('.4');
  });
});
