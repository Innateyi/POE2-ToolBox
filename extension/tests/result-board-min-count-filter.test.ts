// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import ResultBoardMinCountFilter from '@/components/sidebar/result-board/ResultBoardMinCountFilter.vue';
import { DEFAULT_MIN_SELLER_COUNT } from '@/components/sidebar/result-board/useResultBoard';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';

describe('ResultBoardMinCountFilter', () => {
  let unmount: (() => void) | undefined;

  beforeEach(() => {
    setActiveDisplayLocalePreference('zh-TW');
  });

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    document.body.innerHTML = '';
  });

  async function mountWith(props: {
    active: boolean;
    threshold: number;
    onToggle?: () => void;
    onSelectThreshold?: (count: number) => void;
  }) {
    const container = document.createElement('div');
    document.body.append(container);
    const app = createApp({
      render: () => h(ResultBoardMinCountFilter, props),
    });
    app.mount(container);
    unmount = () => app.unmount();
    await nextTick();
    return {
      container,
      split: container.querySelector<HTMLElement>('[data-board-seller-filter-split]')!,
      toggle: container.querySelector<HTMLButtonElement>('[data-board-seller-filter-toggle]')!,
      menu: container.querySelector<HTMLButtonElement>('[data-board-min-count-toggle]')!,
    };
  }

  it('renders inactive split button with remembered threshold and emits toggle on left click', async () => {
    const onToggle = vi.fn();
    const { toggle, menu } = await mountWith({
      active: false,
      threshold: DEFAULT_MIN_SELLER_COUNT,
      onToggle,
    });
    expect(toggle.textContent?.trim()).toBe(`賣家 ≥ ${DEFAULT_MIN_SELLER_COUNT}`);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.className).not.toContain('bg-primary');
    expect(menu.className).not.toContain('bg-primary');
    toggle.click();
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('highlights split button when active and enforces minimum threshold 2 in popover', async () => {
    const onSelectThreshold = vi.fn();
    const { toggle, menu } = await mountWith({
      active: true,
      threshold: DEFAULT_MIN_SELLER_COUNT,
      onSelectThreshold,
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.className).toContain('bg-primary');
    expect(menu.className).toContain('bg-primary');

    menu.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    const decBtn = document.querySelector<HTMLButtonElement>('[data-board-min-count-dec]')!;
    expect(decBtn.disabled).toBe(true);

    document.querySelector<HTMLButtonElement>('[data-board-min-count-preset="3"]')!.click();
    expect(onSelectThreshold).toHaveBeenCalledWith(3);
  });
});
