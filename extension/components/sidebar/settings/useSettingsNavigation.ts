import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  inject,
  nextTick,
  onMounted,
  onScopeDispose,
  provide,
  readonly,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref,
  type ShallowRef,
} from 'vue';
import { useDebouncedRef } from '../composables/useDebouncedSearch';
import { provideSettingsSearch } from './settings-search';
import {
  createSettingsScrollSpy,
  findSettingsScrollParent,
  findVisibleSettingsRow,
  scrollToSettingsSection,
  type SettingsScrollSpy,
} from './settings-scroll';
import type { SettingsFocusRequest } from '@/utils/release-highlights';
import type { SettingsSectionId } from '@/utils/sidebar-modules';

export const SETTINGS_SECTION_NAV_ITEMS: readonly {
  id: SettingsSectionId;
  labelKey: `settings.nav.${SettingsSectionId}`;
}[] = [
  { id: 'localization', labelKey: 'settings.nav.localization' },
  { id: 'pageLayout', labelKey: 'settings.nav.pageLayout' },
  { id: 'searchHotkeys', labelKey: 'settings.nav.searchHotkeys' },
  { id: 'resultDisplay', labelKey: 'settings.nav.resultDisplay' },
  { id: 'appearance', labelKey: 'settings.nav.appearance' },
  { id: 'modules', labelKey: 'settings.nav.modules' },
];

// 預設只展開「語言與市集漢化」，其餘分類預設收合成目錄，避免一次攤開所有開關造成視覺雜訊
const DEFAULT_COLLAPSED_SECTIONS: readonly SettingsSectionId[] = [
  'pageLayout',
  'searchHotkeys',
  'resultDisplay',
  'appearance',
  'modules',
];

const HIGHLIGHT_MS = 1600;
const HIGHLIGHTED_ROW_KEY: InjectionKey<Readonly<Ref<string | null>>> = Symbol(
  'pxd-settings-highlighted-row',
);

/** SettingsRow 呼叫：外部跳轉指到這一列（依 controlId 比對）時短暫為 true */
export function useSettingsRowHighlight(controlId: MaybeRefOrGetter<string | undefined>) {
  const highlightedRow = inject(HIGHLIGHTED_ROW_KEY, null);
  return computed(() => {
    const id = toValue(controlId);
    return id !== undefined && highlightedRow?.value === id;
  });
}

export interface UseSettingsNavigationOptions {
  sectionsEl: MaybeRefOrGetter<HTMLElement | null>;
  focusSearchInput: () => void;
  focusRequest: MaybeRefOrGetter<SettingsFocusRequest | null>;
}

/**
 * 設定頁的導覽、搜尋與區段收合控制：提供搜尋上下文、管理 ScrollSpy、
 * 區段跳轉與短暫高亮提示、以及外部 focusRequest 的非同步捲動。
 */
export function useSettingsNavigation({
  sectionsEl,
  focusSearchInput,
  focusRequest,
}: UseSettingsNavigationOptions) {
  const isSearchVisible = shallowRef(false);
  const searchQuery = shallowRef('');
  const debouncedSearchQuery = useDebouncedRef(searchQuery);
  const { isSearching, hasResults: hasSearchResults } = provideSettingsSearch(debouncedSearchQuery);

  const activeSection = shallowRef<SettingsSectionId>('localization');
  const highlightedSection = shallowRef<SettingsSectionId | null>(null);
  const highlightedRow = shallowRef<string | null>(null);
  provide(HIGHLIGHTED_ROW_KEY, readonly(highlightedRow));
  const collapsedSections = shallowRef<ReadonlySet<SettingsSectionId>>(
    new Set(DEFAULT_COLLAPSED_SECTIONS),
  );

  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollSpy: SettingsScrollSpy | undefined;
  let openSectionSeq = 0;
  let focusRequestToken = 0;
  let disposed = false;

  const setSearchQuery = (value: string) => {
    searchQuery.value = value;
  };

  const clearSearch = () => {
    searchQuery.value = '';
  };

  const closeSearch = () => {
    isSearchVisible.value = false;
    searchQuery.value = '';
  };

  const toggleSearch = async () => {
    if (isSearchVisible.value) return closeSearch();
    isSearchVisible.value = true;
    await nextTick();
    focusSearchInput();
  };

  const toggleSectionCollapse = (section: SettingsSectionId) => {
    const next = new Set(collapsedSections.value);
    if (next.has(section)) next.delete(section);
    else next.add(section);
    collapsedSections.value = next;
  };

  const expandSection = (section: SettingsSectionId) => {
    if (!collapsedSections.value.has(section)) return;
    const next = new Set(collapsedSections.value);
    next.delete(section);
    collapsedSections.value = next;
  };

  const syncActiveSectionFromScroll = () => {
    const root = toValue(sectionsEl);
    const scrollEl = findSettingsScrollParent(root);
    if (!root || !scrollEl) return;
    const scrollTop = scrollEl.getBoundingClientRect().top + 24;
    let current: SettingsSectionId = SETTINGS_SECTION_NAV_ITEMS[0].id;
    for (const item of SETTINGS_SECTION_NAV_ITEMS) {
      const el = root.querySelector<HTMLElement>(`[data-settings-section="${item.id}"]`);
      if (!el || el.offsetParent === null) continue;
      if (el.getBoundingClientRect().top <= scrollTop) current = item.id;
    }
    activeSection.value = current;
  };

  // 有 rowId 時只高亮該列，否則高亮整個區塊
  const triggerHighlight = (section: SettingsSectionId, rowId?: string) => {
    clearTimeout(highlightTimer);
    highlightedSection.value = rowId ? null : section;
    highlightedRow.value = rowId ?? null;
    highlightTimer = setTimeout(() => {
      highlightedSection.value = null;
      highlightedRow.value = null;
    }, HIGHLIGHT_MS);
  };

  const openSection = (section: SettingsSectionId, rowId?: string) => {
    const seq = ++openSectionSeq;
    const wasSearching = isSearching.value || isSearchVisible.value;
    const wasCollapsed = collapsedSections.value.has(section);
    scrollSpy?.beginProgrammaticScroll();
    closeSearch();
    expandSection(section);
    activeSection.value = section;
    const scroll = () => {
      if (disposed || seq !== openSectionSeq) return;
      const root = toValue(sectionsEl);
      // 指定的設定列不在畫面上（例如被其他設定收起）時，改為高亮整個區塊
      const rowVisible = rowId !== undefined && findVisibleSettingsRow(root, rowId) !== null;
      triggerHighlight(section, rowVisible ? rowId : undefined);
      const willScroll = scrollToSettingsSection(root, section, rowId);
      scrollSpy?.commitProgrammaticScroll(willScroll);
    };
    // 清除搜尋或展開區塊會改變版面高度，等更新後再捲
    if (wasSearching || wasCollapsed) void nextTick(scroll);
    else scroll();
  };

  // 分頁可能剛掛載或剛由 v-show 顯示，等 DOM 更新後再捲動
  watch(
    () => toValue(focusRequest)?.seq,
    () => {
      const token = ++focusRequestToken;
      const request = toValue(focusRequest);
      if (request) {
        void nextTick(() => {
          if (disposed || token !== focusRequestToken) return;
          openSection(request.section, request.rowId);
        });
      }
    },
    { immediate: true, flush: 'post' },
  );

  const attachScrollSpy = () => {
    const scrollEl = findSettingsScrollParent(toValue(sectionsEl));
    if (scrollEl) {
      scrollSpy = createSettingsScrollSpy(scrollEl, syncActiveSectionFromScroll);
      syncActiveSectionFromScroll();
    }
  };

  if (getCurrentInstance()) {
    onMounted(attachScrollSpy);
  } else {
    attachScrollSpy();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      openSectionSeq += 1;
      focusRequestToken += 1;
      scrollSpy?.stop();
      scrollSpy = undefined;
      clearTimeout(highlightTimer);
      highlightTimer = undefined;
    });
  }

  return {
    SECTION_NAV_ITEMS: SETTINGS_SECTION_NAV_ITEMS,
    isSearchVisible: readonly(isSearchVisible),
    searchQuery: readonly(searchQuery),
    debouncedSearchQuery: readonly(debouncedSearchQuery),
    isSearching,
    hasSearchResults,
    activeSection: readonly(activeSection),
    highlightedSection: readonly(highlightedSection),
    highlightedRow: readonly(highlightedRow),
    collapsedSections: shallowReadonly(collapsedSections) as Readonly<
      ShallowRef<ReadonlySet<SettingsSectionId>>
    >,
    setSearchQuery,
    clearSearch,
    closeSearch,
    toggleSearch,
    toggleSectionCollapse,
    openSection,
  };
}
