// @vitest-environment happy-dom
import { createApp, h, nextTick } from 'vue';
import { ConfigProvider } from 'reka-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FilterShortcutRow from '@/components/filter-shortcuts/FilterShortcutRow.vue';
import type { FilterShortcutViewEntry } from '@/entrypoints/content/logic/filter-shortcut-controller';
import type { FilterShortcutNumericValue } from '@/utils/filter-shortcuts';

const sampleEntries: FilterShortcutViewEntry[] = [
  {
    key: 'misc_filters.ilvl',
    definition: { group: 'misc_filters', field: 'ilvl', defaultMin: 80 },
    kind: 'numeric',
    groupLabel: 'Miscellaneous',
    fieldLabel: 'Item Level',
    shortLabel: 'iLv',
    iconUrl: null,
    status: 'on',
    hasRememberedValue: true,
    badge: '80+',
    tooltip: 'Item Level: ≥ 80',
    options: [
      { value: 75, label: '75' },
      { value: 80, label: '80' },
    ],
    activeNumeric: { min: 80 },
    activeOption: null,
  },
  {
    key: 'misc_filters.corrupted',
    definition: { group: 'misc_filters', field: 'corrupted' },
    kind: 'boolean',
    groupLabel: 'Miscellaneous',
    fieldLabel: 'Corrupted',
    shortLabel: 'Corrupted',
    iconUrl: 'https://web.poecdn.com/image/Art/2DItems/Currency/CurrencyVaal.png',
    status: 'off',
    hasRememberedValue: true,
    badge: 'Yes',
    tooltip: 'Corrupted: Yes',
    options: [
      { value: 'true', label: 'Yes' },
      { value: 'false', label: 'No' },
    ],
    activeNumeric: null,
    activeOption: 'true',
  },
  {
    key: 'socket_filters.links',
    definition: { group: 'socket_filters', field: 'links', defaultMin: 6 },
    kind: 'numeric',
    groupLabel: 'Socket Filters',
    fieldLabel: 'Links',
    shortLabel: 'Links',
    iconUrl: null,
    status: 'disabled',
    hasRememberedValue: false,
    badge: null,
    tooltip: 'Links (unavailable)',
    options: [],
    activeNumeric: null,
    activeOption: null,
  },
];

let container: HTMLDivElement | null = null;
let unmountApp: (() => void) | null = null;

afterEach(() => {
  vi.useRealTimers();
  unmountApp?.();
  unmountApp = null;
  container?.remove();
  container = null;
});

function mountRow(props: {
  entries: FilterShortcutViewEntry[];
  hasAnyOn: boolean;
  openPopoverKey?: string | null;
  onToggle?: (key: string) => void;
  onOpenPopover?: (key: string) => void;
  onClosePopover?: () => void;
  onSetNumeric?: (key: string, value: FilterShortcutNumericValue | null) => void;
  onPickOption?: (key: string, value: string) => void;
  onClearOne?: (key: string) => void;
  onClearAll?: () => void;
  onOpenSettings?: () => void;
}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const mountEl = document.createElement('div');
  const portalEl = document.createElement('div');
  container.appendChild(mountEl);
  container.appendChild(portalEl);
  const app = createApp({
    render: () =>
      h(ConfigProvider, { teleportTo: portalEl, scrollBody: false }, () =>
        h(FilterShortcutRow, props),
      ),
  });
  app.mount(mountEl);
  unmountApp = () => app.unmount();
  return container;
}

describe('FilterShortcutRow component wiring', () => {
  it('renders inline expanding keys without chevron arrows, delays hover popover (cancelled on click/leave), and wires toggle/clear/gear actions', async () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const onOpenPopover = vi.fn();
    const onClearAll = vi.fn();
    const onOpenSettings = vi.fn();

    const root = mountRow({
      entries: sampleEntries,
      hasAnyOn: true,
      onToggle,
      onOpenPopover,
      onClearAll,
      onOpenSettings,
    });

    const items = root.querySelectorAll<HTMLElement>('[data-shortcut-key]');
    expect(items).toHaveLength(3);
    expect(root.querySelector('[data-fs-part="chevron"]')).toBeNull();
    expect(items[0].dataset.status).toBe('on');
    expect(items[0].querySelector('[data-fs-part="value"]')?.textContent?.trim()).toBe('80+');
    // Iconless key uses inline badge; icon key with <=3 char badge uses bottom-right corner badge
    expect(items[0].querySelector<HTMLElement>('[data-fs-part="value"]')?.dataset.fsBadgeMode).toBe(
      'inline',
    );
    expect(items[1].querySelector<HTMLElement>('[data-fs-part="value"]')?.dataset.fsBadgeMode).toBe(
      'corner',
    );
    expect(items[1].dataset.status).toBe('off');
    expect(items[1].dataset.remembered).toBe('true');
    expect(items[2].dataset.status).toBe('disabled');

    // Quick hover + click cancels the delayed popover open so rapid toggling does not flicker
    items[0].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    expect(onOpenPopover).not.toHaveBeenCalled();
    items[0].querySelector<HTMLButtonElement>('[data-fs-part="body"]')!.click();
    expect(onToggle).toHaveBeenCalledWith('misc_filters.ilvl');
    vi.advanceTimersByTime(300);
    expect(onOpenPopover).not.toHaveBeenCalled();

    // Hovering and leaving before the delay cancels opening
    items[1].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    vi.advanceTimersByTime(100);
    items[1].dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
    vi.advanceTimersByTime(200);
    expect(onOpenPopover).not.toHaveBeenCalled();

    // Dwelling past the hover delay opens the popover
    items[0].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    vi.advanceTimersByTime(180);
    expect(onOpenPopover).toHaveBeenCalledWith('misc_filters.ilvl');

    // Disabled item does not trigger hover popover
    items[2].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    vi.advanceTimersByTime(300);
    expect(onOpenPopover).toHaveBeenCalledTimes(1);

    root.querySelector<HTMLButtonElement>('[data-testid="shortcut-clear-all"]')!.click();
    expect(onClearAll).toHaveBeenCalledTimes(1);

    root.querySelector<HTMLButtonElement>('[data-testid="shortcut-open-settings"]')!.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    await nextTick();
  });

  it('switches immediately without delay when hovering an adjacent shortcut while a popover is already open', () => {
    vi.useFakeTimers();
    const onOpenPopover = vi.fn();
    const root = mountRow({
      entries: sampleEntries,
      hasAnyOn: true,
      openPopoverKey: 'misc_filters.ilvl',
      onOpenPopover,
    });
    const items = root.querySelectorAll<HTMLElement>('[data-shortcut-key]');
    items[1].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    expect(onOpenPopover).toHaveBeenCalledWith('misc_filters.corrupted');
  });

  it('wires unified min/max numeric popover inputs (without native spinners), quick-pick grid, and single clear', async () => {
    const onSetNumeric = vi.fn();
    const onClearOne = vi.fn();

    const root = mountRow({
      entries: sampleEntries,
      hasAnyOn: false,
      openPopoverKey: 'misc_filters.ilvl',
      onSetNumeric,
      onClearOne,
    });

    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    expect(root.querySelector('[data-testid="shortcut-clear-all"]')).toBeNull();

    // Clicking quick number 75 while target defaults to 'min' sets { min: 75 }
    root.querySelector<HTMLButtonElement>('[data-shortcut-option="75"]')!.click();
    expect(onSetNumeric).toHaveBeenCalledWith('misc_filters.ilvl', { min: 75 });

    // Direct min/max form submission without native type=number spinners
    const minInput = root.querySelector<HTMLInputElement>('[data-testid="shortcut-manual-min"]')!;
    const maxInput = root.querySelector<HTMLInputElement>('[data-testid="shortcut-manual-max"]')!;
    expect(minInput.type).toBe('text');
    expect(minInput.getAttribute('inputmode')).toBe('decimal');
    expect(maxInput.type).toBe('text');
    expect(maxInput.getAttribute('inputmode')).toBe('decimal');

    minInput.value = '78';
    minInput.dispatchEvent(new Event('input'));
    maxInput.value = '84';
    maxInput.dispatchEvent(new Event('input'));
    await nextTick();
    root
      .querySelector<HTMLFormElement>('[data-testid="shortcut-manual-form"]')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onSetNumeric).toHaveBeenCalledWith('misc_filters.ilvl', { min: 78, max: 84 });

    root.querySelector<HTMLButtonElement>('[data-testid="shortcut-popover-clear"]')!.click();
    expect(onClearOne).toHaveBeenCalledWith('misc_filters.ilvl');
  });

  it('opens the popover from the keyboard, moves focus into it, and returns focus on Escape', async () => {
    const onOpenPopover = vi.fn();
    const onClosePopover = vi.fn();

    const root = mountRow({
      entries: sampleEntries,
      hasAnyOn: true,
      openPopoverKey: 'misc_filters.ilvl',
      onOpenPopover,
      onClosePopover,
    });
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    const body = root.querySelector<HTMLButtonElement>(
      '[data-shortcut-key="misc_filters.ilvl"] [data-fs-part="body"]',
    )!;
    body.focus();
    body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onOpenPopover).toHaveBeenCalledWith('misc_filters.ilvl');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const popover = root.querySelector('[data-testid="filter-shortcut-popover"]')!;
    expect(popover.contains(document.activeElement)).toBe(true);

    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await nextTick();
    expect(onClosePopover).toHaveBeenCalled();
    expect(document.activeElement).toBe(body);
  });

  it('does not open a disabled shortcut from the keyboard', () => {
    const onOpenPopover = vi.fn();
    const root = mountRow({ entries: sampleEntries, hasAnyOn: false, onOpenPopover });
    const disabledBody = root.querySelector<HTMLButtonElement>(
      '[data-shortcut-key="socket_filters.links"] [data-fs-part="body"]',
    )!;
    disabledBody.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onOpenPopover).not.toHaveBeenCalled();
  });
});
