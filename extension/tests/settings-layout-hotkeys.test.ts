// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import PageWidthSettings from '@/components/sidebar/settings/PageWidthSettings.vue';
import SearchHotkeysSettings from '@/components/sidebar/settings/SearchHotkeysSettings.vue';
import { listenPoeEvent } from '@/utils/event-contracts';
import { resetI18nStateForTests } from '@/utils/i18n';
import { DEFAULT_PREFERENCES } from '@/utils/preferences-contract';

let container: HTMLElement;
let unmount: (() => void) | undefined;

const mount = (render: () => ReturnType<typeof h>) => {
  const app = createApp({ render });
  app.mount(container);
  unmount = () => app.unmount();
};

beforeEach(() => {
  resetI18nStateForTests('zh-TW');
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  unmount?.();
  container.remove();
});

describe('PageWidthSettings', () => {
  it('offers Sidebar Pinning next to the two-column layout and reports changes', async () => {
    const onPinned = vi.fn();
    mount(() =>
      h(PageWidthSettings, {
        twoColumnEnabled: true,
        twoColumnMaxWidth: DEFAULT_PREFERENCES.twoColumnMaxWidth,
        sidebarPinned: true,
        'onUpdate:sidebarPinned': onPinned,
      }),
    );
    await nextTick();
    const pinSwitch = container.querySelector<HTMLElement>('#sidebar-pinned');
    expect(pinSwitch?.getAttribute('aria-checked')).toBe('true');
    pinSwitch!.click();
    await nextTick();
    expect(onPinned).toHaveBeenCalledWith(false);
  });
});

describe('SearchHotkeysSettings', () => {
  it('clears the other hotkey bound to the same keys, including Quick Open', async () => {
    const onUpdate = vi.fn();
    const toasts = vi.fn();
    const stopToasts = listenPoeEvent('poexd-toast', toasts);
    mount(() =>
      h(SearchHotkeysSettings, {
        enableHotkeys: true,
        hotkeyFocus: '/',
        hotkeyClear: '\\',
        hotkeyQuickOpen: 'Ctrl+k',
        hotkeyToggleSidebar: '',
        enableSearchTilde: true,
        enableFilterTilde: true,
        preferenceState: DEFAULT_PREFERENCES,
        onUpdate,
      }),
    );
    await nextTick();
    const inputs = container.querySelectorAll<HTMLInputElement>('input');
    const focusInput = [...inputs].find(
      (input) => input.getAttribute('aria-label') === '聚焦搜尋欄快捷鍵',
    )!;
    focusInput.focus();
    focusInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
    );
    await nextTick();
    expect(onUpdate).toHaveBeenCalledWith({ hotkeyFocus: 'Ctrl+k', hotkeyQuickOpen: '' });
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('快速開啟快捷鍵') }),
    );
    stopToasts();
  });
});
