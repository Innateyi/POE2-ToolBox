// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  ref,
  shallowRef,
  type App,
} from 'vue';
import { useSharedResizeObserver } from '@/components/sidebar/composables/useSharedResizeObserver';
import { useModifierKeyHeld } from '@/components/sidebar/composables/useModifierKeyHeld';
import { useFilterData } from '@/components/sidebar/composables/useFilterData';
import { useAffixFilter } from '@/components/sidebar/composables/useAffixFilter';
import { useFilterNavigation } from '@/components/sidebar/composables/useFilterNavigation';
import { useModSelection } from '@/components/sidebar/composables/useModSelection';
import { useSidebarDialog } from '@/components/sidebar/composables/useSidebarDialog';
import { useLiveSearchGroups } from '@/components/sidebar/live-search/useLiveSearchGroups';
import { useBoardExpansion } from '@/components/sidebar/result-board/useBoardExpansion';
import {
  provideSettingsSearch,
  useSettingsRow,
  useSettingsSection,
} from '@/components/sidebar/settings/settings-search';
import { useFilterAffixListContext } from '@/components/sidebar/filter-affix-context';
import { useLiveSearchConnectionsContext } from '@/components/sidebar/live-search/live-search-connections-context';
import { useResultBoardContext } from '@/components/sidebar/result-board/result-board-context';
import { useBookmarkPaneContext } from '@/components/sidebar/bookmark-tree';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import MercenarySupportPanel from '@/components/injected/mercenary/MercenarySupportPanel.vue';
import type { ModGroup, ModTier } from '@/components/sidebar/types';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import type { MercenarySkill } from '@/utils/mercenary-data';
import type { MercenarySupportFamily } from '@/utils/mercenary-query';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import {
  getActiveDisplayLocaleRef,
  getActiveUiLocaleRef,
  resetI18nStateForTests,
  setActiveDisplayLocale,
} from '@/utils/i18n';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';

const cleanups: Array<() => void> = [];

function mountComponent(root: Parameters<typeof createApp>[0]): {
  app: App;
  container: HTMLElement;
} {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const app = createApp(root);
  app.mount(container);
  cleanups.push(() => {
    app.unmount();
    container.remove();
  });
  return { app, container };
}

function stubTrackingResizeObserver() {
  let callback: ResizeObserverCallback | null = null;
  const observedTargets: Element[] = [];
  const unobserveSpy = vi.fn();
  class TrackingResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe(target: Element) {
      observedTargets.push(target);
    }
    unobserve(target: Element) {
      unobserveSpy(target);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', TrackingResizeObserver);
  return {
    observedTargets,
    unobserveSpy,
    emitResize(target: Element, width: number) {
      callback?.(
        [{ target, contentRect: { width } as DOMRectReadOnly } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    },
  };
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetI18nStateForTests('zh-TW');
});

describe('Issue #68: Composable contracts & narrow InjectionKey boundaries', () => {
  describe('1. useSharedResizeObserver multi-subscriber and MaybeRefOrGetter contract', () => {
    it('supports multiple observers on the same Element without overwriting and unobserves only after the last scope disposes', async () => {
      const { observedTargets, emitResize, unobserveSpy } = stubTrackingResizeObserver();
      const el = document.createElement('div');
      document.body.appendChild(el);
      cleanups.push(() => el.remove());

      const cbA = vi.fn();
      const cbB = vi.fn();

      const scopeA = effectScope();
      const scopeB = effectScope();
      cleanups.push(() => scopeA.stop());
      cleanups.push(() => scopeB.stop());

      scopeA.run(() => useSharedResizeObserver(() => el, cbA));
      scopeB.run(() => useSharedResizeObserver(ref(el), cbB));
      await nextTick();

      // Element is observed once despite two independent subscribers
      expect(observedTargets.filter((target) => target === el)).toHaveLength(1);

      emitResize(el, 320);
      expect(cbA).toHaveBeenCalledTimes(1);
      expect(cbB).toHaveBeenCalledTimes(1);

      // Disposing first scope keeps element observed for the second subscriber
      scopeA.stop();
      expect(unobserveSpy).not.toHaveBeenCalledWith(el);

      emitResize(el, 480);
      expect(cbA).toHaveBeenCalledTimes(1);
      expect(cbB).toHaveBeenCalledTimes(2);

      // Disposing the final scope unobserves the element
      scopeB.stop();
      expect(unobserveSpy).toHaveBeenCalledWith(el);
    });

    it('tracks reactive getter target changes and releases the previous element', async () => {
      const { emitResize, unobserveSpy } = stubTrackingResizeObserver();
      const el1 = document.createElement('div');
      const el2 = document.createElement('div');
      const active = shallowRef<Element | null>(el1);
      const cb = vi.fn();

      const scope = effectScope();
      cleanups.push(() => scope.stop());
      scope.run(() => useSharedResizeObserver(() => active.value, cb));
      await nextTick();

      emitResize(el1, 200);
      expect(cb).toHaveBeenCalledTimes(1);

      active.value = el2;
      await nextTick();
      expect(unobserveSpy).toHaveBeenCalledWith(el1);

      emitResize(el2, 260);
      expect(cb).toHaveBeenCalledTimes(2);
    });

    it('delivers latest size to a late second subscriber and re-observes cleanly if ResizeObserver constructor changes', async () => {
      const firstStub = stubTrackingResizeObserver();
      const el = document.createElement('div');
      document.body.appendChild(el);
      cleanups.push(() => el.remove());

      const cbA = vi.fn();
      const cbB = vi.fn();

      const scopeA = effectScope();
      const scopeB = effectScope();
      cleanups.push(() => scopeA.stop());
      cleanups.push(() => scopeB.stop());

      scopeA.run(() => useSharedResizeObserver(() => el, cbA));
      await nextTick();
      firstStub.emitResize(el, 360);
      expect(cbA).toHaveBeenCalledTimes(1);

      // Late second subscriber attaches after initial resize already happened
      scopeB.run(() => useSharedResizeObserver(() => el, cbB));
      await nextTick();
      await Promise.resolve();
      expect(cbB).toHaveBeenCalledTimes(1);
      expect(cbB.mock.calls[0][0].contentRect.width).toBe(360);

      // Replacing global ResizeObserver constructor resets callback map so elements can be re-observed
      const secondStub = stubTrackingResizeObserver();
      const cbC = vi.fn();
      const scopeC = effectScope();
      cleanups.push(() => scopeC.stop());
      scopeC.run(() => useSharedResizeObserver(() => el, cbC));
      await nextTick();
      expect(secondStub.observedTargets).toContain(el);
      secondStub.emitResize(el, 410);
      expect(cbC).toHaveBeenCalledTimes(1);
    });
  });

  describe('2. MaybeRefOrGetter adaptability across upgraded composables', () => {
    it('useModifierKeyHeld accepts plain boolean, ref, and getter and exposes a readonly ref', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const enabled = shallowRef(false);
      const scope = effectScope();
      cleanups.push(() => scope.stop());

      let heldFromGetter!: ReturnType<typeof useModifierKeyHeld>;
      let heldFromPlain!: ReturnType<typeof useModifierKeyHeld>;
      scope.run(() => {
        heldFromGetter = useModifierKeyHeld(() => enabled.value);
        heldFromPlain = useModifierKeyHeld(true);
      });

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
      expect(heldFromGetter.value).toBe(false);
      expect(heldFromPlain.value).toBe(true);

      enabled.value = true;
      await nextTick();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
      expect(heldFromGetter.value).toBe(true);

      // Readonly enforcement: direct assignment must not mutate state
      (heldFromPlain as unknown as { value: boolean }).value = false;
      expect(heldFromPlain.value).toBe(true);
      expect(warnSpy).toHaveBeenCalled();

      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
      expect(heldFromGetter.value).toBe(false);
      expect(heldFromPlain.value).toBe(false);
    });

    it('useFilterData and useAffixFilter accept plain values, refs, and getters with readonly outputs', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const tier: ModTier = {
        affinities: ['normal'],
        generation_type: '1',
        key: '+# 最大生命',
        displayKey: '+# 最大生命',
        displayTemplate: '+# 最大生命',
        level: '1',
        values: [['10', '20']],
        types: ['Ring'],
        officialId: 'explicit.life',
        tags: ['life'],
      };
      const rawMods: Record<string, ModTier[]> = { 'Ring:life': [tier] };
      const selectedType = shallowRef('Ring');

      const data = useFilterData('poe1', () => selectedType.value, { initialModsData: rawMods });
      expect(data.rawModsData.value).toBe(rawMods);
      expect(data.loading.value).toBe(true);

      // Readonly enforcement
      (data.loading as unknown as { value: boolean }).value = false;
      expect(data.loading.value).toBe(true);
      (data.knownStats as unknown as { value: Record<string, unknown> }).value = {
        hacked: { id: 'x', text: 'x', type: 'explicit' },
      };
      expect(data.knownStats.value).toEqual({});
      expect(warnSpy).toHaveBeenCalled();

      const filter = useAffixFilter({
        rawModsData: () => data.rawModsData.value,
        currentTypeGroups: () => data.currentTypeGroups.value,
        getCategoryLabel: () => '一般',
        getCategoryPriority: () => 0,
      });
      filter.clearExpandedCategories();
      expect(filter.expandedCategories.value.has('一般')).toBe(false);
      filter.expandCategory('一般');
      expect(filter.expandedCategories.value.has('一般')).toBe(true);
      filter.clearExpandedCategories();
      expect(filter.expandedCategories.value.size).toBe(0);

      // selectedTags is readonly
      (filter.selectedTags as unknown as { value: string[] }).value = ['fire'];
      expect(filter.selectedTags.value).toEqual([]);
      filter.toggleTagFilter('life');
      expect(filter.selectedTags.value).toEqual(['life']);
    });

    it('useBoardExpansion accepts a getter for filteredEntries and toggles expansion cleanly', () => {
      const entries = shallowRef<readonly BoardEntry[]>([
        { id: 'e1' } as BoardEntry,
        { id: 'e2' } as BoardEntry,
      ]);
      const expansion = useBoardExpansion({
        filteredEntries: () => entries.value,
        captureCardSnapshot: () => undefined,
      });

      expect(expansion.hasAnyExpanded.value).toBe(false);
      expansion.toggleExpandAll();
      expect(expansion.isExpanded('e1')).toBe(true);
      expect(expansion.isExpanded('e2')).toBe(true);
      expect(expansion.hasAnyExpanded.value).toBe(true);

      expansion.toggleExpandAll();
      expect(expansion.hasAnyExpanded.value).toBe(false);
    });

    it('settings-search accepts getter inputs reactively across provide/section/row', async () => {
      const query = shallowRef('');
      let sectionVisible!: { value: boolean };
      let rowVisible!: { value: boolean };

      const RowChild = defineComponent({
        setup() {
          rowVisible = useSettingsRow(() => ['顯示字體大小', 'font scale']).visible;
          return () => h('div');
        },
      });

      const SectionChild = defineComponent({
        setup() {
          const section = useSettingsSection(() => '外觀與版面');
          sectionVisible = section.visible;
          return () => h(RowChild);
        },
      });

      mountComponent({
        setup() {
          provideSettingsSearch(() => query.value);
          return () => h(SectionChild);
        },
      });

      expect(sectionVisible.value).toBe(true);
      expect(rowVisible.value).toBe(true);

      query.value = 'font';
      await nextTick();
      expect(sectionVisible.value).toBe(true);
      expect(rowVisible.value).toBe(true);

      query.value = '不存在的關鍵字';
      await nextTick();
      expect(sectionVisible.value).toBe(false);
      expect(rowVisible.value).toBe(false);
    });
  });

  describe('3. Readonly state contracts with explicit action mutators', () => {
    it('useModSelection exposes shallowReadonly selectedModsMap and mutates only via actions', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const selection = useModSelection();
      const tier: ModTier = {
        affinities: ['normal'],
        generation_type: '1',
        key: '+# 最大生命',
        displayKey: '+# 最大生命',
        displayTemplate: '+# 最大生命',
        level: '1',
        values: [['50', '60']],
        types: ['Ring'],
        officialId: 'explicit.life',
      };
      const mod: ModGroup = {
        id: 'life_1',
        officialId: 'explicit.life',
        generation_type: '1',
        affinities: ['normal'],
        key: '+# 最大生命',
        displayKey: '+# 最大生命',
        displayTemplate: '+# 最大生命',
        details: '',
        tiers: [tier],
      };

      (selection.selectedModsMap as unknown as { value: Map<string, unknown> }).value = new Map([
        ['fake', {}],
      ]);
      expect(selection.selectedModsMap.value.size).toBe(0);
      expect(warnSpy).toHaveBeenCalled();

      selection.toggleTierSelection(mod, tier, 0, 'normal');
      const key = `${mod.id}_normal`;
      expect(selection.selectedModsMap.value.has(key)).toBe(true);
      selection.toggleMaxLimit(key, [mod]);
      expect(selection.selectedModsMap.value.get(key)?.maxs).toBeDefined();
      selection.removeSelection(key);
      expect(selection.selectedModsMap.value.size).toBe(0);
    });

    it('useSidebarDialog exposes readonly dialogState and updates prompt input via setDialogInputValue', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      let dialog!: ReturnType<typeof useSidebarDialog>;

      mountComponent({
        setup() {
          dialog = useSidebarDialog();
          return () => h('div');
        },
      });

      const resolved = vi.fn();
      dispatchPoeEvent('poexd-trigger-dialog', {
        type: 'prompt',
        title: 'Rename',
        message: 'Enter name',
        defaultValue: 'Old',
        resolve: resolved,
      });

      expect(dialog.dialogState.value.isOpen).toBe(true);
      expect(dialog.dialogState.value.inputValue).toBe('Old');

      // Direct mutation on readonly dialogState must be ignored
      (dialog.dialogState.value as unknown as { inputValue: string }).inputValue = 'Hacked';
      expect(dialog.dialogState.value.inputValue).toBe('Old');
      expect(warnSpy).toHaveBeenCalled();

      // Explicit action updates state and resolves prompt
      dialog.setDialogInputValue('New');
      expect(dialog.dialogState.value.inputValue).toBe('New');
      dialog.handleDialogConfirm();
      expect(resolved).toHaveBeenCalledWith('New');
      expect(dialog.dialogState.value.isOpen).toBe(false);
    });

    it('utils/i18n returns readonly locale refs that only change through setter actions', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const uiRef = getActiveUiLocaleRef();
      const displayRef = getActiveDisplayLocaleRef();

      setActiveDisplayLocale('zh-TW');

      (uiRef as unknown as { value: string }).value = 'en';
      (displayRef as unknown as { value: string }).value = 'ja';
      expect(uiRef.value).toBe('zh-TW');
      expect(displayRef.value).toBe('zh-TW');
      expect(warnSpy).toHaveBeenCalled();

      setActiveDisplayLocale('en');
      expect(uiRef.value).toBe('en');
      expect(displayRef.value).toBe('en');
    });

    it('BookmarkWorkspace exposes readonly editing/menu refs and mutates via explicit actions', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const workspace = createBookmarkWorkspace(createFakeBookmarkWorkspaceHost(), {
        version: 'poe1',
        model: createFakeBookmarkModel(),
      });
      cleanups.push(() => workspace.dispose());

      (workspace.menus.isTransferMenuOpen as unknown as { value: boolean }).value = true;
      expect(workspace.menus.isTransferMenuOpen.value).toBe(false);
      expect(warnSpy).toHaveBeenCalled();

      workspace.menus.setTransferMenuOpen(true);
      expect(workspace.menus.isTransferMenuOpen.value).toBe(true);

      workspace.editing.setEditingGroupName('New Folder');
      expect(workspace.editing.editingGroupName.value).toBe('New Folder');

      (workspace.tree.isDragging as unknown as { value: boolean }).value = true;
      expect(workspace.tree.isDragging.value).toBe(false);
    });

    it('useLiveSearchGroups and useFilterNavigation expose readonly refs mutated via explicit actions', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const groups = useLiveSearchGroups(() => null);

      (groups.searchQuery as unknown as { value: string }).value = 'hacked';
      expect(groups.searchQuery.value).toBe('');
      expect(warnSpy).toHaveBeenCalled();

      groups.setSearchQuery('mageblood');
      expect(groups.searchQuery.value).toBe('mageblood');
      groups.clearSearch();
      expect(groups.searchQuery.value).toBe('');

      const nav = useFilterNavigation({
        groupedAffixes: () => [{ label: '一般' }],
        getCategoryLabel: () => '一般',
      });
      (nav.currentActiveCategory as unknown as { value: string }).value = 'hacked';
      expect(nav.currentActiveCategory.value).toBe('');
      nav.setCurrentActiveCategory('一般');
      expect(nav.currentActiveCategory.value).toBe('一般');
    });
  });

  describe('4. Missing-provider errors for narrow InjectionKey contexts', () => {
    it('throws clear errors when context composables are called outside their provider', () => {
      const runOutsideProvider = (fn: () => void) => {
        let caught: unknown;
        mountComponent({
          setup() {
            try {
              fn();
            } catch (err) {
              caught = err;
            }
            return () => h('div');
          },
        });
        return caught;
      };

      expect(runOutsideProvider(() => useFilterAffixListContext())).toBeInstanceOf(Error);
      expect(runOutsideProvider(() => useLiveSearchConnectionsContext())).toBeInstanceOf(Error);
      expect(runOutsideProvider(() => useResultBoardContext())).toBeInstanceOf(Error);
      expect(runOutsideProvider(() => useBookmarkPaneContext('TestNode'))).toBeInstanceOf(Error);
    });
  });

  describe('5. MercenarySupportPanel narrow props + emits contract', () => {
    it('renders from narrow readonly props and emits explicit events without a controller object', async () => {
      const onApplyMaxLinksT3 = vi.fn();
      const onSelectAll = vi.fn();

      const activeSkill: MercenarySkill = {
        index: 0,
        tradeId: 'explicit.mercenary_cyclone',
        slots: 'high',
        supports: [0, 1, 2],
        name: '旋風斬',
      };
      const families: MercenarySupportFamily[] = [
        {
          key: 'brutality',
          name: '殘暴',
          maxTier: 3,
          members: [
            {
              index: 0,
              tradeId: 'explicit.sup_brutality_1',
              tier: 1,
              family: 'brutality',
              name: '殘暴 T1',
            },
            {
              index: 1,
              tradeId: 'explicit.sup_brutality_2',
              tier: 2,
              family: 'brutality',
              name: '殘暴 T2',
            },
            {
              index: 2,
              tradeId: 'explicit.sup_brutality_3',
              tier: 3,
              family: 'brutality',
              name: '殘暴 T3',
            },
          ],
        },
      ];

      const { container } = mountComponent({
        render: () =>
          h(MercenarySupportPanel, {
            activeSkill,
            activeDraft: {
              picks: { brutality: 1 },
              minSupports: 1,
              minTouched: false,
            },
            families,
            pickedCount: 1,
            maxLinks: 5,
            hints: [],
            'onApply-max-links-t3': onApplyMaxLinksT3,
            'onSelect-all-families': onSelectAll,
          }),
      });
      await nextTick();

      expect(container.textContent).toContain('旋風斬');
      expect(container.textContent).toContain('殘暴');

      const maxLinksBtn = container.querySelector<HTMLButtonElement>(
        '[data-test="mercenary-max-links-t3"]',
      );
      expect(maxLinksBtn).not.toBeNull();
      maxLinksBtn!.click();
      expect(onApplyMaxLinksT3).toHaveBeenCalledTimes(1);
    });
  });
});
