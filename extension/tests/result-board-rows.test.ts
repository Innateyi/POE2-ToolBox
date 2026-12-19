// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import ResultBoardItemRow from '@/components/sidebar/result-board/ResultBoardItemRow.vue';
import ResultBoardSellerRow from '@/components/sidebar/result-board/ResultBoardSellerRow.vue';
import { toBoardEntry } from '@/utils/result-board/board-entry';
import { projectBoardView } from '@/utils/result-board/board-projection';
import { provideStubResultBoardContext as provideStubBoardContext } from './helpers/context-stubs';
import { rawResult } from './helpers/result-board-fixtures';

function makeEntry(id: string) {
  return toBoardEntry(
    rawResult({
      id,
      account: 'SellerA',
      character: 'CharA',
      amount: 10,
      currency: 'chaos',
      typeLine: 'Two-Stone Ring',
      stash: { name: 'Tab 1', x: 0, y: 0 },
    }),
    0,
  )!;
}

function makeSeller() {
  const entry = makeEntry('e1');
  const projected = projectBoardView({
    entries: [entry],
    marks: {},
    hiddenAccounts: new Set(),
    sortMode: 'official',
    instantOnly: false,
    hideSold: false,
    keyword: '',
    priceMin: undefined,
    priceMax: undefined,
    itemMinSellerCount: 1,
    modConditions: [],
    modPickerQuery: '',
    modQuickFilter: 'all',
    rates: undefined,
    resolveStatLabel: (id: string) => id,
  });
  return projected.sellers[0];
}

describe('ResultBoardItemRow & ResultBoardSellerRow (#61)', () => {
  let container: HTMLElement;
  let app: App | null = null;
  let originalIO: typeof IntersectionObserver | undefined;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    originalIO = globalThis.IntersectionObserver;
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    container.remove();
    if (originalIO) {
      globalThis.IntersectionObserver = originalIO;
    } else {
      delete (globalThis as any).IntersectionObserver;
    }
    vi.restoreAllMocks();
  });

  it('mounts ResultBoardItemRow with expanded=true using IntersectionObserver and delays offscreen card hydration until intersecting', async () => {
    const ioHolder: { callback?: IntersectionObserverCallback } = {};
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        ioHolder.callback = cb;
      }
      observe = observeSpy;
      disconnect = disconnectSpy;
      unobserve = vi.fn();
      takeRecords = () => [];
      root = null;
      rootMargin = '';
      thresholds = [];
    }
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;

    // Simulate non-zero rendered row height so IO is not bypassed
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 2000,
      top: 2000,
      bottom: 2040,
      left: 0,
      right: 300,
      width: 300,
      height: 40,
      toJSON: () => ({}),
    });

    const cardSnapshot = vi.fn(() => undefined);
    const entry = makeEntry('offscreen-1');

    app = createApp({
      setup() {
        provideStubBoardContext({ cardSnapshot });
        return () =>
          h('ul', [
            h(ResultBoardItemRow, {
              entry,
              expanded: true,
            }),
          ]);
      },
    });
    app.mount(container);
    await nextTick();
    await nextTick();

    // Must attach IntersectionObserver and NOT hydrate offscreen card before intersection
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(cardSnapshot).not.toHaveBeenCalled();

    // Trigger intersection -> card hydrates and observer disconnects
    ioHolder.callback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await nextTick();

    expect(cardSnapshot).toHaveBeenCalledWith('offscreen-1');
    expect(disconnectSpy).toHaveBeenCalled();
  });

  it('uncontrolled ResultBoardSellerRow expands and collapses cleanly without expanded prop', async () => {
    const seller = makeSeller();
    app = createApp({
      setup() {
        provideStubBoardContext();
        return () =>
          h(ResultBoardSellerRow, {
            seller,
            marks: {},
            pickedEntries: [],
            pickedTotal: seller.total,
            travelStates: {},
          });
      },
    });
    app.mount(container);
    await nextTick();

    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-board-seller-toggle]');
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');

    toggleBtn!.click();
    await nextTick();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');

    toggleBtn!.click();
    await nextTick();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
  });

  it('controlled ResultBoardSellerRow emits update:expanded and stays synced with parent expanded state', async () => {
    const seller = makeSeller();
    const expanded = ref(false);
    let allowToggle = false;
    const onUpdateExpanded = vi.fn((next: boolean) => {
      if (allowToggle) expanded.value = next;
    });

    app = createApp({
      setup() {
        provideStubBoardContext();
        return () =>
          h(ResultBoardSellerRow, {
            seller,
            marks: {},
            pickedEntries: [],
            pickedTotal: seller.total,
            travelStates: {},
            expanded: expanded.value,
            'onUpdate:expanded': onUpdateExpanded,
          });
      },
    });
    app.mount(container);
    await nextTick();

    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-board-seller-toggle]')!;
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // When controlled parent does not flip expanded, row must stay false (no local desync)
    toggleBtn.click();
    await nextTick();
    expect(onUpdateExpanded).toHaveBeenCalledWith(true);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // When controlled parent accepts the update, row expands cleanly
    allowToggle = true;
    toggleBtn.click();
    await nextTick();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
  });
});
