// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initHotkeysAndTildeListeners,
  type PageHotkeyOptions,
} from '@/entrypoints/content/logic/hotkeys';
import { listenPoeEvent } from '@/utils/event-contracts';
import type { PreferencesModule } from '@/utils/preferences';
import { DEFAULT_PREFERENCES, type Preferences } from '@/utils/preferences-contract';

const stops: (() => void)[] = [];

afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  document.body.innerHTML = '';
});

const listen = (prefs: Partial<Preferences>, options?: PageHotkeyOptions) => {
  const preferences = {
    read: () => ({ ...DEFAULT_PREFERENCES, ...prefs }),
  } as unknown as PreferencesModule;
  stops.push(initHotkeysAndTildeListeners(preferences, options));
  const quickOpen = vi.fn();
  const toggleSidebar = vi.fn();
  stops.push(listenPoeEvent('poexd-open-quick-open', quickOpen));
  stops.push(listenPoeEvent('poexd-toggle-sidebar', toggleSidebar));
  return { quickOpen, toggleSidebar };
};

const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
};

describe('page hotkeys', () => {
  it('opens Quick Open on the default Ctrl+K, even while typing in an input', () => {
    const { quickOpen } = listen({});
    document.body.innerHTML = '<input>';
    document.querySelector('input')!.focus();
    expect(press({ key: 'k', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(quickOpen).toHaveBeenCalledTimes(1);
  });

  it('leaves showing or hiding the sidebar unbound by default', () => {
    const { toggleSidebar } = listen({});
    expect(press({ key: 's', altKey: true }).defaultPrevented).toBe(false);
    expect(toggleSidebar).not.toHaveBeenCalled();
  });

  it('shows or hides the sidebar on its hotkey, but not while typing a plain key', () => {
    const { toggleSidebar } = listen({ hotkeyToggleSidebar: 'Alt+s' });
    press({ key: 's', altKey: true });
    expect(toggleSidebar).toHaveBeenCalledTimes(1);

    const plain = listen({ hotkeyToggleSidebar: ']' });
    document.body.innerHTML = '<input>';
    document.querySelector('input')!.focus();
    press({ key: ']' });
    expect(plain.toggleSidebar).not.toHaveBeenCalled();
  });

  it('does nothing when page hotkeys are off or a hotkey is cleared', () => {
    const off = listen({ enableHotkeys: false, hotkeyToggleSidebar: 'Alt+s' });
    press({ key: 'k', ctrlKey: true });
    press({ key: 's', altKey: true });
    expect(off.quickOpen).not.toHaveBeenCalled();
    expect(off.toggleSidebar).not.toHaveBeenCalled();
    stops.splice(0).forEach((stop) => stop());

    const cleared = listen({ hotkeyQuickOpen: '' });
    press({ key: 'k', ctrlKey: true });
    expect(cleared.quickOpen).not.toHaveBeenCalled();
  });

  it('keeps a search hotkey the user had already bound to Ctrl+K before Quick Open existed', () => {
    const { quickOpen } = listen({ hotkeyFocus: 'Ctrl+k' });
    document.body.innerHTML = '<div class="search-left"><input></div>';
    press({ key: 'k', ctrlKey: true });
    expect(quickOpen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.querySelector('.search-left input'));
  });

  it('leaves Ctrl+K to the browser where Quick Open is not available', () => {
    const { quickOpen } = listen({}, { isQuickOpenAvailable: () => false });
    expect(press({ key: 'k', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(quickOpen).not.toHaveBeenCalled();
  });
});
