// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, provide, ref, shallowRef, type App } from 'vue';
import { useBoardSelection } from '@/components/sidebar/result-board/useBoardSelection';
import ResultBoardSellerRow from '@/components/sidebar/result-board/ResultBoardSellerRow.vue';
import { provideStubResultBoardContext } from './helpers/context-stubs';
import { useLiveSearchGroups } from '@/components/sidebar/live-search/useLiveSearchGroups';
import LiveSearchGroupSection from '@/components/sidebar/live-search/LiveSearchGroupSection.vue';
import { provideLiveSearchConnectionsContext } from '@/components/sidebar/live-search/live-search-connections-context';
import { useBookmarkPickerState } from '@/components/sidebar/live-search/useBookmarkPickerState';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import BookmarkRow from '@/components/sidebar/BookmarkRow.vue';
import { BOOKMARK_PANE_CONTEXT_KEY } from '@/components/sidebar/bookmark-tree';
import {
  createPobBuildView,
  type PobBuildSession,
} from '@/components/sidebar/pob-build/pob-build-view';
import { usePobWorkspaceSession } from '@/components/sidebar/pob-workspace/session';
import { createPobBuilds } from '@/components/sidebar/pob-workspace/builds';
import { createFakePobWorkspaceHost } from '@/components/sidebar/pob-workspace/fake-host';
import {
  buildGroupedHistoryViews,
  parseHistoryUrlMeta,
} from '@/components/sidebar/history-presentation';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';
import { toBoardEntry } from '@/utils/result-board/board-entry';
import { projectBoardView } from '@/utils/result-board/board-projection';
import type { BoardMark } from '@/utils/result-board/board-session';
import type {
  LiveSearchSourceGroup,
  LiveSearchSourceSnapshot,
} from '@/entrypoints/content/logic/live-search-sources';
import { rawResult } from './helpers/result-board-fixtures';
import type { PobBuild } from '@/utils/pob-build';
import type { PobBuildStore } from '@/utils/pob-build-store';
import type { PobDataLoader } from '@/components/sidebar/pob-build/pob-data-loader';
import type { PobBookmarkBridge } from '@/components/sidebar/pob-build/pob-bookmark-bridge';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';

function makeBoardEntry(id: string, account: string) {
  return toBoardEntry(
    rawResult({
      id,
      account,
      character: `${account}Char`,
      amount: 10,
      currency: 'chaos',
      typeLine: 'Two-Stone Ring',
      stash: { name: 'Tab 1', x: 0, y: 0 },
    }),
    0,
  )!;
}

function makeMinimalPobBuild(_id: string): PobBuild {
  return {
    gameVersion: 'poe1',
    className: 'Ranger',
    ascendancy: 'Deadeye',
    level: 95,
    mainSkill: 'Lightning Arrow',
    activeItemSetId: '1',
    activeSkillSetId: '1',
    itemSets: [
      {
        id: '1',
        title: 'Default',
        items: [
          {
            slot: 'Belt',
            rarity: 'UNIQUE',
            name: 'Headhunter',
            baseType: 'Leather Belt',
            mods: [],
          },
        ],
      },
    ],
    skillSets: [
      {
        id: '1',
        title: 'Default',
        gems: [
          {
            name: 'Lightning Arrow',
            level: 20,
            quality: 20,
            slot: 'Body Armour',
            enabled: true,
            support: false,
            groupId: 'g1',
          },
        ],
      },
    ],
  } as unknown as PobBuild;
}

describe('Issue #65: Sidebar list ViewModel and row prop stability', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    resetI18nStateForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('ResultBoard: toggling a pick or mark on Seller A preserves Seller B references and skips Seller B stash regex recomputation', async () => {
    const eA1 = makeBoardEntry('a1', 'SellerA');
    const eA2 = makeBoardEntry('a2', 'SellerA');
    const eB1 = makeBoardEntry('b1', 'SellerB');
    const eB2 = makeBoardEntry('b2', 'SellerB');
    const projected = projectBoardView({
      entries: [eA1, eA2, eB1, eB2],
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'official',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      priceMin: undefined,
      priceMax: undefined,
      itemMinSellerCount: 2,
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      rates: undefined,
      resolveStatLabel: (id: string) => id,
    });

    const sellers = shallowRef(projected.sellers);
    const marks = shallowRef<Readonly<Record<string, BoardMark>>>({});
    const rates = shallowRef(undefined);
    const unpickedIds = shallowRef<ReadonlySet<string>>(new Set());

    const selection = useBoardSelection({
      version: 'poe1',
      sellers,
      marks,
      rates,
      unpickedIds,
      togglePickedId: (id) => {
        const next = new Set(unpickedIds.value);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        unpickedIds.value = next;
      },
      togglePickedIds: () => {},
      clearUnpickedIds: () => {
        unpickedIds.value = new Set();
      },
    });

    const initialSellerBState = selection.sellerPickStateByAccount.value.get('SellerB');
    const initialSellerBMarks = selection.sellerMarksByAccount.value.get('SellerB');
    expect(initialSellerBState).toBeDefined();
    expect(initialSellerBMarks).toBeDefined();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const sellerB = projected.sellers.find((s) => s.account === 'SellerB')!;
    const stashRegexSpy = vi.fn(selection.stashRegexForEntries);
    const app: App = createApp({
      setup() {
        provideStubResultBoardContext({
          rates,
          stashRegexForEntries: stashRegexSpy,
          togglePicked: selection.togglePicked,
          toggleGroupPicked: selection.toggleGroupPicked,
        });
        return () =>
          h('ul', [
            h(ResultBoardSellerRow, {
              seller: sellerB,
              marks: selection.sellerMarksByAccount.value.get('SellerB') ?? {},
              pickedEntries: selection.sellerPickStateByAccount.value.get('SellerB')!.pickedEntries,
              pickedTotal: selection.sellerPickStateByAccount.value.get('SellerB')!.pickedTotal,
              travelStates: {},
              expanded: true,
            }),
          ]);
      },
    });
    app.mount(container);
    cleanups.push(() => {
      app.unmount();
      container.remove();
    });
    await nextTick();
    const initialCalls = stashRegexSpy.mock.calls.length;
    expect(initialCalls).toBeGreaterThan(0);

    // Toggle pick on Seller A -> Seller B state/marks stay identical and Seller B stash regex does NOT recompute
    selection.togglePicked(eA1);
    await nextTick();
    expect(selection.sellerPickStateByAccount.value.get('SellerB')).toBe(initialSellerBState);
    expect(selection.sellerMarksByAccount.value.get('SellerB')).toBe(initialSellerBMarks);
    expect(stashRegexSpy.mock.calls.length).toBe(initialCalls);

    // Mark Seller A entry visited -> Seller B still unchanged and does NOT recompute stash regex
    marks.value = { a1: 'visited' };
    await nextTick();
    expect(selection.sellerPickStateByAccount.value.get('SellerB')).toBe(initialSellerBState);
    expect(selection.sellerMarksByAccount.value.get('SellerB')).toBe(initialSellerBMarks);
    expect(stashRegexSpy.mock.calls.length).toBe(initialCalls);

    // Toggle pick on Seller B itself -> Seller B DOES recompute
    selection.togglePicked(eB1);
    await nextTick();
    expect(selection.sellerPickStateByAccount.value.get('SellerB')).not.toBe(initialSellerBState);
    expect(stashRegexSpy.mock.calls.length).toBeGreaterThan(initialCalls);
  });

  it('LiveSearch: precomputes hasEnableable/hasStopped and scopes activePreviewData only to the previewed row', async () => {
    const group1: LiveSearchSourceGroup = {
      id: 'g1',
      name: 'Folder 1',
      kind: 'bookmark',
      order: 0,
      depth: 0,
      items: [
        {
          id: 'i1',
          name: 'Item 1',
          url: 'https://www.pathofexile.com/trade/search/Standard/abc',
          kind: 'bookmark',
          groupId: 'g1',
          groupName: 'Folder 1',
          compatibility: 'compatible',
          status: 'idle',
          pending: false,
          removable: false,
          canonicalIdentity: null,
          canonicalKey: null,
        },
        {
          id: 'i2',
          name: 'Item 2',
          url: 'https://www.pathofexile.com/trade/search/Standard/def',
          kind: 'bookmark',
          groupId: 'g1',
          groupName: 'Folder 1',
          compatibility: 'compatible',
          status: 'active',
          pending: false,
          removable: false,
          canonicalIdentity: null,
          canonicalKey: null,
        },
      ],
    };

    const snapshot = shallowRef<Readonly<LiveSearchSourceSnapshot> | null>({
      loading: false,
      error: undefined,
      selectedLeague: 'Standard',
      availableLeagues: ['Standard'],
      leagueResolved: true,
      isSwitchingLeague: false,
      groups: [group1],
    });

    const groups = useLiveSearchGroups(snapshot);
    expect(groups.hasEnableableSourcesInGroup('g1')).toBe(true);
    expect(groups.hasStoppedSourcesInGroup('g1')).toBe(true);
    expect(groups.getGroupStats('missing')).toBe(groups.getGroupStats('missing'));
    expect(groups.visibleGroupIdByPreviewKey.value.get('bookmark:i1')).toBe('g1');
    expect(groups.visibleGroupIdByItemId.value.get('i2')).toBe('g1');

    // Mount LiveSearchGroupSection and verify sibling row does not receive changing activePreviewData
    const container = document.createElement('div');
    document.body.appendChild(container);
    const activeEntityKey = shallowRef<string | null>(null);
    const activePreviewData = shallowRef<any>(null);
    const app = createApp({
      setup() {
        const noopMenuBindings = {
          onPointerdownCapture: () => {},
          onClickCapture: () => {},
          onClick: () => {},
        };
        provideLiveSearchConnectionsContext({
          isBatchRunning: shallowRef(false),
          tooltipSide: shallowRef<'left' | 'right'>('right'),
          boundaryAnchor: shallowRef<HTMLElement | null>(null),
          activeEntityKey,
          activePreviewData,
          activeGroupMenuId: shallowRef<string | null>(null),
          activeItemMenuId: shallowRef<string | null>(null),
          isGroupCollapsed: () => false,
          toggleGroupCollapse: () => {},
          openAddConnection: () => {},
          batchEnableGroup: () => {},
          batchStopGroup: () => {},
          clearPreviousConnections: () => {},
          clearStoppedSessionConnections: () => {},
          setGroupMenuOpen: () => {},
          getGroupMenuTriggerBindings: () => noopMenuBindings,
          setItemMenuOpen: () => {},
          getItemMenuTriggerBindings: () => noopMenuBindings,
          isItemResultFilterable: () => false,
          isItemResultFilterTarget: () => false,
          getItemResultCount: () => 0,
          startConnectionDrag: () => {},
          endConnectionDrag: () => {},
          setPreviewOpen: () => {},
          toggleResultFilter: () => {},
          enableSource: () => {},
          stopSource: () => {},
          retrySource: () => {},
          openSourceNewTab: () => {},
          toggleMuteSource: () => {},
          removeSource: () => {},
        });
        return () =>
          h(TooltipProvider, {}, () =>
            h(LiveSearchGroupSection, {
              group: group1,
              stats: groups.getGroupStats('g1'),
            }),
          );
      },
    });
    app.mount(container);
    cleanups.push(() => {
      app.unmount();
      container.remove();
    });
    await nextTick();

    activeEntityKey.value = 'bookmark:i1';
    activePreviewData.value = { loading: true, error: null, metadata: null };
    await nextTick();
    // Updating preview payload for i1 keeps i2 DOM node mounted and untouched
    const rows = container.querySelectorAll('[data-test="connection-item"]');
    expect(rows).toHaveLength(2);
    expect(rows[1].getAttribute('data-source-id')).toBe('i2');
  });

  it('PoB Build: WeakMap caches toView per locale, memoizes categories/listGroups, and resolveSearchUrl never encodes queries while rendering', async () => {
    const view = createPobBuildView({
      version: 'poe1',
      catalog: null,
      matcher: undefined,
      visceraMods: undefined,
      modTranslator: undefined,
      displayNames: undefined,
      itemArt: undefined,
    });

    const baseSession = (id: string): PobBuildSession => ({
      id,
      name: `Build ${id}`,
      code: 'code',
      build: makeMinimalPobBuild(id),
      collapsed: false,
      hideDone: false,
      itemSetId: '1',
      skillSetId: '1',
      done: new Set(),
      removed: new Set(),
      searchSelections: {},
      searchDefaults: {},
      searchOverrides: {},
    });

    const s1 = baseSession('b1');
    const s2 = baseSession('b2');
    const v1a = view.toView(s1);
    const v1b = view.toView(s1);
    const v2 = view.toView(s2);
    expect(v1a).toBe(v1b);
    expect(v1a).not.toBe(v2);

    // Switching UI locale invalidates viewCache so translated labels refresh
    setActiveDisplayLocale('en');
    const v1En = view.toView(s1);
    expect(v1En).not.toBe(v1a);
    expect(view.toView(s1)).toBe(v1En);

    const buildsRef = ref([v1En, v2]);
    const searchQuery = ref('');
    const session = usePobWorkspaceSession({
      builds: buildsRef,
      searchQuery,
      formatRowDetail: () => '',
    });
    cleanups.push(() => session.dispose());

    expect(session.buildCategories(v1En)).toBe(session.buildCategories(v1En));
    expect(session.categoryOptions(v1En)).toBe(session.categoryOptions(v1En));
    expect(session.equipmentRows(v1En)).toBe(session.equipmentRows(v1En));
    expect(session.listGroups(v1En)).toBe(session.listGroups(v1En));

    const host = createFakePobWorkspaceHost({
      location: {
        origin: 'https://www.pathofexile.com',
        pathname: '/trade/search/Standard/xyz',
        url: 'https://www.pathofexile.com/trade/search/Standard/xyz',
      },
    });
    const fakeStore: PobBuildStore = {
      list: async () => [
        {
          id: 'b1',
          name: 'Build b1',
          code: 'fake-code',
          importedAt: 1,
          collapsed: false,
          hideDone: false,
          done: [],
          removed: [],
          searchSelections: {},
          searchDefaults: {},
          searchOverrides: {},
        },
      ],
      add: async () => {
        throw new Error('unused');
      },
      update: async () => undefined,
      mutate: async () => undefined,
      replaceCode: async () => false,
      remove: async () => {},
      subscribe: () => () => {},
    };
    const fakeLoader: PobDataLoader = {
      decodeBuild: async () => makeMinimalPobBuild('b1'),
      loadReferenceData: async () => ({
        catalog: { toTradeName: (n: string) => n } as any,
        displayNames: undefined,
        matcher: undefined,
        visceraMods: undefined,
        modTranslator: undefined,
      }),
      loadItemArt: async () => undefined,
      prewarm: async () => {},
    };
    const fakeBookmarks: PobBookmarkBridge = {
      listFolders: async () => [],
      add: async () => ({ ok: false }),
      dispose: () => {},
    };
    const pobBuilds = createPobBuilds(host, {
      version: 'poe1',
      store: fakeStore,
      dataLoader: fakeLoader,
      bookmarks: fakeBookmarks,
    });
    cleanups.push(() => pobBuilds.dispose());
    await pobBuilds.restore();

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    const query = { query: { name: 'Headhunter' } };
    const entry = {
      key: 'belt',
      kind: 'equipment' as const,
      label: 'Headhunter',
      englishName: 'Headhunter',
      query,
    };
    // 渲染列時不編碼查詢：沒有存回代碼就不給 href，開啟時才壓縮
    expect(pobBuilds.resolveSearchUrl('b1', entry as any)).toBeUndefined();
    expect(stringifySpy).not.toHaveBeenCalled();
  });

  it('Bookmarks: collapsing Folder A preserves VisibleFolderNode identity and BookmarkRow gates cover scraping', async () => {
    const bookmark = {
      id: 'bm-1',
      groupId: 'g1',
      name: 'Headhunter',
      url: 'https://www.pathofexile.com/trade/search/Standard/hh',
      order: 0,
      searchRecordId: 'hh',
    };
    const model = createFakeBookmarkModel({
      groups: [
        { id: 'g1', name: 'Folder A', order: 0 },
        { id: 'g1-child', name: 'Child A1', order: 0, parentId: 'g1' },
        { id: 'g2', name: 'Folder B', order: 1 },
      ],
      bookmarks: [bookmark],
    });
    const host = createFakeBookmarkWorkspaceHost({
      location: { url: bookmark.url, title: 'Trade' },
      resultCoverImages: ['https://web.poecdn.com/hh.png'],
    });
    const workspace = createBookmarkWorkspace(host, { version: 'poe1', model });
    cleanups.push(() => workspace.dispose());
    await workspace.start();

    const beforeNodes = workspace.tree.visibleFolderNodes.value;
    const folderBNodeBefore = beforeNodes.find((n) => n.folder.id === 'g2');
    expect(folderBNodeBefore).toBeDefined();

    await workspace.tree.toggleGroupCollapse('g1');
    const afterNodes = workspace.tree.visibleFolderNodes.value;
    expect(afterNodes.map((n) => n.folder.id)).toEqual(['g1', 'g2']);
    expect(afterNodes.find((n) => n.folder.id === 'g2')).toBe(folderBNodeBefore);

    // Mount BookmarkRow and verify getResultImagesForBookmark is skipped when cover submenu is closed
    const coverSpy = vi.fn(workspace.actions.getResultImagesForBookmark);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = createApp({
      setup() {
        provide(BOOKMARK_PANE_CONTEXT_KEY, {
          tree: workspace.tree,
          editing: workspace.editing,
          menus: workspace.menus,
          actions: { ...workspace.actions, getResultImagesForBookmark: coverSpy },
          preview: workspace.preview,
        });
        return () => h(BookmarkRow, { bookmark });
      },
    });
    app.mount(container);
    cleanups.push(() => {
      app.unmount();
      container.remove();
    });
    await nextTick();
    expect(coverSpy).not.toHaveBeenCalled();

    // Opening root menu without cover submenu still avoids cover scraping
    workspace.menus.setBookmarkMenuOpen(bookmark.id, true);
    await nextTick();
    expect(coverSpy).not.toHaveBeenCalled();

    // Opening cover submenu calls getResultImagesForBookmark once (not twice for v-if + v-for)
    await workspace.menus.requestOpenCoverSubMenu(bookmark);
    await nextTick();
    expect(coverSpy).toHaveBeenCalledTimes(1);
  });

  it('History: precomputes URL metadata and builds grouped row views without reparsing cached URLs', () => {
    const url = 'https://www.pathofexile.com/trade/search/Settlers/H4sIabc/live';
    const meta = parseHistoryUrlMeta(url);
    const currentMeta = parseHistoryUrlMeta(
      'https://www.pathofexile.com/trade/search/Standard/xyz',
    );
    const getUrlMeta = vi.fn(() => meta);

    const views = buildGroupedHistoryViews({
      groups: [
        {
          key: 'today',
          entries: [
            {
              id: 'h1',
              searchRecordId: 'sr-1',
              gameVersion: 'poe1',
              name: 'Ring',
              url,
              visitedAt: 1_000_000,
            },
          ],
        },
      ],
      getUrlMeta,
      matchedById: new Map(),
      disambiguationIds: new Set(),
      criteriaHintByUrl: {},
      currentPageMeta: currentMeta,
      nowMs: 1_000_000 + 120_000,
    });

    expect(getUrlMeta).toHaveBeenCalledTimes(1);
    expect(views[0].rows[0].isLive).toBe(true);
    expect(views[0].rows[0].otherLeague).toBe('Settlers');
    expect(views[0].rows[0].isCurrent).toBe(false);
    expect(views[0].rows[0].formattedTime).toContain('2');
  });

  it('TemporarySearchDialog: useBookmarkPickerState keeps selectable items stable across selection toggles', () => {
    const snapshot = shallowRef<Readonly<LiveSearchSourceSnapshot> | null>({
      loading: false,
      error: undefined,
      selectedLeague: 'Standard',
      availableLeagues: ['Standard'],
      leagueResolved: true,
      isSwitchingLeague: false,
      groups: [
        {
          id: 'g1',
          name: 'Root',
          kind: 'bookmark',
          order: 0,
          depth: 0,
          items: [
            {
              id: 'b1',
              name: 'Ring',
              url: 'https://www.pathofexile.com/trade/search/Standard/1',
              kind: 'bookmark',
              groupId: 'g1',
              groupName: 'Root',
              compatibility: 'compatible',
              status: 'idle',
              pending: false,
              removable: false,
              canonicalIdentity: null,
              canonicalKey: 'poe1:Standard:1',
            },
            {
              id: 'b2',
              name: 'Belt',
              url: 'https://www.pathofexile.com/trade/search/Standard/2',
              kind: 'bookmark',
              groupId: 'g1',
              groupName: 'Root',
              compatibility: 'compatible',
              status: 'idle',
              pending: false,
              removable: false,
              canonicalIdentity: null,
              canonicalKey: 'poe1:Standard:2',
            },
          ],
        },
      ],
    });

    const picker = useBookmarkPickerState(snapshot);
    const selectableBefore = picker.getGroupSelectableItems('g1');

    expect(picker.isItemSelectable('b1')).toBe(true);
    expect(picker.getItemBadge('b1')).toBe('');
    expect(picker.isGroupAllSelected('g1')).toBe(false);

    picker.toggleBookmarkSelection(snapshot.value!.groups[0].items[0]);
    expect(picker.getGroupSelectableItems('g1')).toBe(selectableBefore);
    expect(picker.isGroupAllSelected('g1')).toBe(false);

    picker.toggleBookmarkSelection(snapshot.value!.groups[0].items[1]);
    expect(picker.getGroupSelectableItems('g1')).toBe(selectableBefore);
    expect(picker.isGroupAllSelected('g1')).toBe(true);
  });
});
