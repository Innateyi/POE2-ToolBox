// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, h, nextTick, readonly, ref, shallowRef, type Component } from 'vue';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import { createPinnedItemSnapshot, type PinnedItemSnapshot } from '@/utils/pinned-items';

vi.mock('@/utils/trade-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/trade-context')>()),
  getPoeVersion: () => 'poe1',
}));

vi.mock('@/utils/search-record-messaging', () => ({
  createChromeSearchRecordClient: () => ({
    execute: vi.fn(async () => ({ ok: true })),
    getSnapshot: vi.fn(async () => ({ ok: true, value: { history: [], enabled: true } })),
  }),
}));

vi.mock('@/components/sidebar/history-domain-feed', () => ({
  createHistoryDomainFeed: () => ({
    history: ref([]),
    enabled: ref(true),
    isInitialLoading: ref(false),
    refresh: vi.fn(async () => {}),
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

vi.mock('@/utils/bookmark-messaging', () => ({
  createChromeBookmarkClient: () => ({
    getSnapshot: vi.fn(async () => ({ ok: true, value: { groups: [], bookmarks: [] } })),
    subscribe: vi.fn(() => () => {}),
    putBookmark: vi.fn(async () => ({ ok: true })),
    putGroup: vi.fn(async () => ({ ok: true })),
  }),
}));

vi.mock('@/utils/preferences', () => ({
  getPreferences: vi.fn(async () => ({
    ok: true,
    value: {
      subscribe: vi.fn(() => () => {}),
      getSnapshot: vi.fn(() => ({
        sidebarPosition: 'left',
        historyClickAction: 'open',
      })),
      update: vi.fn(async () => ({ ok: true })),
    },
  })),
}));

const samplePinnedItem: PinnedItemSnapshot = createPinnedItemSnapshot(
  {
    id: 'pin-1',
    item: {
      name: 'Test Ring',
      typeLine: 'Two-Stone Ring',
      baseType: 'Two-Stone Ring',
      rarity: 'Rare',
      frameType: 2,
      ilvl: 84,
      icon: '',
      explicitMods: [],
    },
    listing: {
      price: { amount: 10, currency: 'chaos' },
      account: { name: 'seller#1' },
    },
  },
  {
    gameVersion: 'poe1',
    origin: 'https://www.pathofexile.com',
    league: 'Standard',
    sourceSearchId: 'q1',
  },
  1,
)!;

vi.mock('@/components/sidebar/pinned-items/usePinnedItems', () => ({
  usePinnedItems: () => ({
    version: 'poe1' as const,
    items: ref([samplePinnedItem]),
    visibleItems: ref([samplePinnedItem]),
    hiddenCount: ref(0),
    soldVisibleCount: ref(0),
    showAllLeagues: ref(false),
    states: ref({}),
    currencyRates: ref(null),
    enablePriceComparison: ref(false),
    ensureCurrencyRates: vi.fn(async () => {}),
    currentLeague: shallowRef<string | undefined>('Standard'),
    limit: 50,
    isSold: () => false,
    sameRealm: () => true,
    canCopyPob: () => false,
    sourceUrl: () => undefined,
    copyWhisper: vi.fn(),
    travel: vi.fn(),
    copyPob: vi.fn(),
    openSource: vi.fn(),
    unpin: vi.fn(),
    reorder: vi.fn(),
    clearVisible: vi.fn(),
    clearSold: vi.fn(),
  }),
}));

const pobRenameSpy = vi.fn();
const pobSearchVisible = shallowRef(false);
const pobSearchQuery = shallowRef('');
const pobRenamingId = shallowRef<string | null>(null);
const pobRenameInput = shallowRef('');
const sampleBuild = {
  id: 'build-1',
  name: '拓荒流派',
  icon: undefined,
  collapsed: true,
  hideDone: false,
  progress: { done: 0, total: 1 },
  searchDefaults: {},
  itemSets: [],
  skillSets: [],
  activeItemSetId: '',
  activeSkillSetId: '',
};

vi.mock('@/components/sidebar/pob-workspace', () => ({
  VIEW_MODES: ['list', 'gear'] as const,
  formatPobRowDetail: () => '',
  usePobWorkspace: () => ({
    setPreferences: vi.fn(),
    builds: {
      isLoading: readonly(shallowRef(false)),
      all: readonly(ref([sampleBuild])),
      visible: readonly(ref([sampleBuild])),
      hasExpanded: readonly(shallowRef(false)),
      isFiltering: computed(() => pobSearchQuery.value.trim().length > 0),
      liveSearchEnabled: readonly(shallowRef(false)),
      errorKey: readonly(shallowRef(null)),
      clearError: vi.fn(),
      isBusy: readonly(shallowRef(false)),
      search: {
        isVisible: readonly(pobSearchVisible),
        query: readonly(pobSearchQuery),
        setQuery: (value: string) => {
          pobSearchQuery.value = value;
        },
        open: () => {
          pobSearchVisible.value = true;
        },
        close: () => {
          pobSearchVisible.value = false;
          pobSearchQuery.value = '';
        },
      },
    },
    list: {
      categories: () => [],
      activeCategory: () => 'all',
      setActiveCategory: vi.fn(),
      listGroups: () => [],
      viewMode: () => 'list',
      setViewMode: vi.fn(),
      isGearView: () => false,
      hasEquipment: () => false,
      equipmentRows: () => [],
      isGroupCollapsed: () => false,
      toggleGroupCollapsed: vi.fn(),
      canSearch: () => false,
      canPreview: () => false,
    },
    preview: {
      active: readonly(shallowRef(null)),
      effectiveRow: readonly(shallowRef(null)),
      isDraftModified: readonly(shallowRef(false)),
      anchor: readonly(shallowRef(null)),
      isOpen: readonly(shallowRef(false)),
      pinned: readonly(shallowRef(false)),
      isPinned: () => false,
      pinnedKey: readonly(shallowRef(null)),
      isActive: () => false,
      toggle: vi.fn(),
      close: vi.fn(),
      hover: vi.fn(),
      leave: vi.fn(),
      pin: vi.fn(),
      updateDraft: vi.fn(),
      saveDraft: vi.fn(),
      discardDraft: vi.fn(),
      defaults: readonly(shallowRef({})),
    },
    editing: {
      renamingId: readonly(pobRenamingId),
      renameInput: readonly(pobRenameInput),
      startRename: (b: { id: string; name: string }) => {
        pobRenamingId.value = b.id;
        pobRenameInput.value = b.name;
      },
      setRenameInput: (v: string) => {
        pobRenameInput.value = v;
      },
      commitRename: (buildId: string) => {
        if (pobRenamingId.value !== buildId) return;
        pobRenameSpy(buildId, pobRenameInput.value);
        pobRenamingId.value = null;
      },
      cancelRename: () => {
        pobRenamingId.value = null;
      },
      importDialog: {
        isOpen: readonly(shallowRef(false)),
        target: readonly(shallowRef(null)),
        openImport: vi.fn(),
        openUpdate: vi.fn(),
        setOpen: vi.fn(),
        submit: vi.fn(async () => true),
        previewDefaultName: vi.fn(async () => undefined),
      },
    },
    menus: {
      isBuildMenuOpen: () => false,
      setBuildMenuOpen: vi.fn(),
      isSettingsOpen: () => false,
      setSettingsOpen: vi.fn(),
      isHeaderActive: () => false,
      isRowMenuOpen: () => false,
      setRowMenuOpen: vi.fn(),
      bookmarkFolders: readonly(ref([])),
    },
    actions: {
      collapseAll: vi.fn(),
      deleteBuild: vi.fn(),
      toggleCollapsed: vi.fn(),
      selectItemSet: vi.fn(),
      selectSkillSet: vi.fn(),
      toggleDone: vi.fn(),
      removeEntry: vi.fn(),
      restoreRemoved: vi.fn(),
      openSearch: vi.fn(),
      resolveSearchUrl: vi.fn(),
      resetSearch: vi.fn(),
      setHideDone: vi.fn(),
      setSearchDefaults: vi.fn(),
      openSharePermissionPage: vi.fn(),
      sendToLiveSearch: vi.fn(),
      openLiveSearch: vi.fn(),
      saveCurrentSearch: vi.fn(),
      addToBookmarks: vi.fn(),
      addToNewBuildFolder: vi.fn(),
    },
  }),
}));

import HistoryPane from '@/components/sidebar/HistoryPane.vue';
import PinnedItemPane from '@/components/sidebar/pinned-items/PinnedItemPane.vue';
import PobBuildPane from '@/components/sidebar/pob-build/PobBuildPane.vue';

const cleanups: Array<() => void> = [];

async function mountPane(component: Component): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp({ render: () => h(component) });
  app.mount(container);
  cleanups.push(() => {
    app.unmount();
    container.remove();
  });
  await nextTick();
  return container;
}

function createImeKeydown(
  key: string,
  options: { isComposing?: boolean; keyCode?: number } = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: options.isComposing ?? false,
  });
  if (options.keyCode !== undefined) {
    Object.defineProperty(event, 'keyCode', { value: options.keyCode });
  }
  return event;
}

beforeEach(() => {
  setActiveDisplayLocalePreference('zh-TW');
  pobRenameSpy.mockReset();
  pobSearchVisible.value = false;
  pobSearchQuery.value = '';
  pobRenamingId.value = null;
  pobRenameInput.value = '';
});

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  document.body.innerHTML = '';
});

describe('Sidebar Panes IME Escape / Enter guards', () => {
  it('HistoryPane keeps search query on composing Escape and clears on normal Escape', async () => {
    const container = await mountPane(HistoryPane);

    const input = container.querySelector<HTMLInputElement>('[data-history-search]')!;
    input.value = '獵首';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(input.value).toBe('獵首');

    const composingEsc = createImeKeydown('Escape', { isComposing: true });
    input.dispatchEvent(composingEsc);
    await nextTick();
    expect(composingEsc.defaultPrevented).toBe(false);
    expect(input.value).toBe('獵首');

    input.dispatchEvent(createImeKeydown('Escape'));
    await nextTick();
    expect(input.value).toBe('');
  });

  it('PinnedItemPane focuses via exposed focus() and keeps search open on composing Escape', async () => {
    const container = await mountPane(PinnedItemPane);

    container.querySelector<HTMLButtonElement>('[data-pinned-items-search-toggle]')!.click();
    await nextTick();

    const input = container.querySelector<HTMLInputElement>('[data-pinned-items-search]')!;
    expect(document.activeElement).toBe(input);

    const composingEsc = createImeKeydown('Escape', { keyCode: 229 });
    input.dispatchEvent(composingEsc);
    await nextTick();
    expect(composingEsc.defaultPrevented).toBe(false);
    expect(container.querySelector('[data-pinned-items-search]')).not.toBeNull();

    input.dispatchEvent(createImeKeydown('Escape'));
    await nextTick();
    expect(container.querySelector('[data-pinned-items-search]')).toBeNull();
  });

  it('PobBuildPane guards search Escape and inline rename Enter/Escape against IME composition', async () => {
    const container = await mountPane(PobBuildPane);

    // Search Escape during IME composition
    container.querySelector<HTMLButtonElement>('[data-pob-build-search-toggle]')!.click();
    await nextTick();
    const searchInput = container.querySelector<HTMLInputElement>('[data-pob-build-filter]')!;
    expect(document.activeElement).toBe(searchInput);

    const composingSearchEsc = createImeKeydown('Escape', { isComposing: true });
    searchInput.dispatchEvent(composingSearchEsc);
    await nextTick();
    expect(composingSearchEsc.defaultPrevented).toBe(false);
    expect(pobSearchVisible.value).toBe(true);

    searchInput.dispatchEvent(createImeKeydown('Escape'));
    await nextTick();
    expect(pobSearchVisible.value).toBe(false);

    // Inline rename Enter / Escape during IME composition
    pobRenamingId.value = 'build-1';
    pobRenameInput.value = '新名稱';
    await nextTick();
    await nextTick();

    const renameInput = container.querySelector<HTMLInputElement>('[data-pob-build-rename-input]')!;
    expect(document.activeElement).toBe(renameInput);

    const composingRenameEnter = createImeKeydown('Enter', { isComposing: true });
    renameInput.dispatchEvent(composingRenameEnter);
    const composingRenameEsc = createImeKeydown('Escape', { keyCode: 229 });
    renameInput.dispatchEvent(composingRenameEsc);
    await nextTick();
    expect(pobRenameSpy).not.toHaveBeenCalled();
    expect(pobRenamingId.value).toBe('build-1');
    expect(composingRenameEnter.defaultPrevented).toBe(false);
    expect(composingRenameEsc.defaultPrevented).toBe(false);

    renameInput.dispatchEvent(createImeKeydown('Enter'));
    await nextTick();
    expect(pobRenameSpy).toHaveBeenCalledWith('build-1', '新名稱');
    expect(pobRenamingId.value).toBeNull();
  });
});
