import { describe, expect, it } from 'vitest';
import {
  QUICK_OPEN_MAX_RESULTS,
  buildQuickOpenItems,
  filterQuickOpenItems,
  type QuickOpenSources,
} from '@/components/quick-open/quick-open-items';

const sources: QuickOpenSources = {
  templates: [
    { id: 't1', name: '生命 + 抗性' },
    { id: 't2', name: '暴擊武器' },
  ],
  actions: [
    { id: 'open-console', label: '開啟線上搜尋主控台' },
    { id: 'toggle-sidebar-pinning', label: '釘住側邊欄' },
  ],
};

describe('Quick Open items', () => {
  it('lists actions first, then templates in their saved order', () => {
    expect(buildQuickOpenItems(sources).map((item) => item.key)).toEqual([
      'action:open-console',
      'action:toggle-sidebar-pinning',
      'template:t1',
      'template:t2',
    ]);
  });

  it('shows everything before anything is typed', () => {
    const items = buildQuickOpenItems(sources);
    expect(filterQuickOpenItems(items, '  ')).toEqual(items);
  });

  it('matches actions and templates with Smart Search', () => {
    const items = buildQuickOpenItems(sources);
    expect(filterQuickOpenItems(items, '抗性').map((item) => item.key)).toEqual(['template:t1']);
    expect(filterQuickOpenItems(items, '釘住').map((item) => item.key)).toEqual([
      'action:toggle-sidebar-pinning',
    ]);
  });

  it('caps the number of results', () => {
    const many = buildQuickOpenItems({
      actions: [],
      templates: Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, name: `群組 ${i}` })),
    });
    expect(filterQuickOpenItems(many, '群組')).toHaveLength(QUICK_OPEN_MAX_RESULTS);
  });
});
