// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { useQuickOpen, type QuickOpenPorts } from '@/components/quick-open/useQuickOpen';
import type { StatGroupTemplate } from '@/utils/stat-group-template-store';

const template: StatGroupTemplate = {
  id: 't1',
  name: '生命抗性',
  statGroups: [],
  createdAt: 0,
  updatedAt: 0,
};

function setup(overrides: Partial<QuickOpenPorts> = {}) {
  const ports: QuickOpenPorts = {
    readTemplates: vi.fn(() => [template]),
    hasSearchForm: vi.fn(() => true),
    applyTemplate: vi.fn(),
    runAction: vi.fn(),
    ...overrides,
  };
  const quickOpen = useQuickOpen({
    ports,
    actions: [
      { id: 'open-settings', label: '開啟設定' },
      { id: 'open-console', label: '開啟線上搜尋主控台' },
    ],
  });
  return { ports, quickOpen };
}

describe('useQuickOpen', () => {
  it('rereads templates on open and lists actions before templates', () => {
    const { ports, quickOpen } = setup();
    quickOpen.open();
    expect(quickOpen.isOpen.value).toBe(true);
    expect(ports.readTemplates).toHaveBeenCalledTimes(1);
    expect(quickOpen.visibleItems.value.map((item) => item.key)).toEqual([
      'action:open-settings',
      'action:open-console',
      'template:t1',
    ]);
  });

  it('moves the selection with wrap-around and resets it when the query changes', async () => {
    const { quickOpen } = setup();
    quickOpen.open();
    quickOpen.moveActive(-1);
    expect(quickOpen.activeItem.value?.key).toBe('template:t1');
    quickOpen.moveActive(1);
    expect(quickOpen.activeItem.value?.key).toBe('action:open-settings');
    quickOpen.moveActive(1);
    quickOpen.query.value = '主控台';
    await nextTick();
    expect(quickOpen.activeIndex.value).toBe(0);
  });

  it('runs the selected action and closes', async () => {
    const { ports, quickOpen } = setup();
    quickOpen.open();
    quickOpen.query.value = '主控台';
    await nextTick();
    quickOpen.run(quickOpen.activeItem.value);
    expect(ports.runAction).toHaveBeenCalledWith('open-console');
    expect(quickOpen.isOpen.value).toBe(false);
  });

  it('applies a template only where an official search form exists', async () => {
    const withForm = setup();
    withForm.quickOpen.open();
    withForm.quickOpen.query.value = '抗性';
    await nextTick();
    withForm.quickOpen.run(withForm.quickOpen.activeItem.value);
    expect(withForm.ports.applyTemplate).toHaveBeenCalledWith(template);

    const withoutForm = setup({ hasSearchForm: vi.fn(() => false) });
    withoutForm.quickOpen.open();
    withoutForm.quickOpen.query.value = '抗性';
    await nextTick();
    const item = withoutForm.quickOpen.activeItem.value!;
    expect(withoutForm.quickOpen.isDisabled(item)).toBe(true);
    withoutForm.quickOpen.run(item);
    expect(withoutForm.ports.applyTemplate).not.toHaveBeenCalled();
    expect(withoutForm.quickOpen.isOpen.value).toBe(true);
  });
});
