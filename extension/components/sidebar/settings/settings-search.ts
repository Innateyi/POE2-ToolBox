import {
  computed,
  getCurrentScope,
  inject,
  onScopeDispose,
  provide,
  readonly,
  shallowRef,
  toRef,
  toValue,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';

/** 設定搜尋比對前的正規化：去頭尾空白、轉小寫、合併連續空白。 */
export function normalizeSettingsQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 任一段文字包含查詢字串即算符合；空查詢一律符合。 */
export function matchesSettingsQuery(
  query: string,
  texts: readonly (string | null | undefined)[],
): boolean {
  const normalized = normalizeSettingsQuery(query);
  if (!normalized) return true;
  return texts.some((text) => typeof text === 'string' && text.toLowerCase().includes(normalized));
}

interface MatchRegistry {
  register(matches: ComputedRef<boolean>): void;
}

function createMatchRegistry() {
  const entries = shallowRef<ReadonlySet<ComputedRef<boolean>>>(new Set());
  const register = (matches: ComputedRef<boolean>) => {
    entries.value = new Set([...entries.value, matches]);
    if (getCurrentScope()) {
      onScopeDispose(() => {
        entries.value = new Set([...entries.value].filter((entry) => entry !== matches));
      });
    }
  };
  const anyMatches = computed(() => [...entries.value].some((entry) => entry.value));
  return { register, anyMatches };
}

interface SettingsSearchContext extends MatchRegistry {
  readonly query: Readonly<Ref<string>>;
}

interface SettingsSectionContext extends MatchRegistry {
  /** 區塊標題本身符合時，整個區塊的列都顯示 */
  readonly titleMatches: ComputedRef<boolean>;
}

const SEARCH_KEY: InjectionKey<SettingsSearchContext> = Symbol('pxd-settings-search');
const SECTION_KEY: InjectionKey<SettingsSectionContext> = Symbol('pxd-settings-section');

/** 設定分頁根元件呼叫：提供查詢字串，並彙總是否還有任何區塊符合。 */
export function provideSettingsSearch(query: MaybeRefOrGetter<string>) {
  const queryRef = readonly(toRef(query));
  const registry = createMatchRegistry();
  provide(SEARCH_KEY, { query: queryRef, register: registry.register });
  const isSearching = computed(() => normalizeSettingsQuery(queryRef.value) !== '');
  return { isSearching, hasResults: registry.anyMatches };
}

/** 設定區塊呼叫：回傳區塊在目前查詢下是否該顯示。 */
export function useSettingsSection(title: MaybeRefOrGetter<string>) {
  const search = inject(SEARCH_KEY, null);
  const query = computed(() => search?.query.value ?? '');
  const titleMatches = computed(
    () =>
      normalizeSettingsQuery(query.value) !== '' &&
      matchesSettingsQuery(query.value, [toValue(title)]),
  );
  const rows = createMatchRegistry();
  provide(SECTION_KEY, { titleMatches, register: rows.register });
  const visible = computed(
    () => normalizeSettingsQuery(query.value) === '' || titleMatches.value || rows.anyMatches.value,
  );
  search?.register(visible);
  return { visible, query };
}

/** 讀取目前的設定搜尋狀態（供可收合子設定群組在搜尋命中時自動展開）。 */
export function useSettingsSearchQuery() {
  const search = inject(SEARCH_KEY, null);
  const section = inject(SECTION_KEY, null);
  const query = computed(() => search?.query.value ?? '');
  const isSearching = computed(() => normalizeSettingsQuery(query.value) !== '');
  const sectionTitleMatches = computed(() => section?.titleMatches.value === true);
  return { query, isSearching, sectionTitleMatches };
}

/** 子設定群組（位於 SettingsSection 內）共用的搜尋比對與顯示狀態，避免各元件重複手寫查詢判斷。 */
export function useSettingsGroupVisibility(
  texts: MaybeRefOrGetter<readonly (string | null | undefined)[]>,
) {
  const { query, isSearching, sectionTitleMatches } = useSettingsSearchQuery();
  const matches = computed(
    () =>
      isSearching.value &&
      (sectionTitleMatches.value || matchesSettingsQuery(query.value, toValue(texts))),
  );
  const visible = computed(() => !isSearching.value || matches.value);
  return { matches, visible };
}

/**
 * 子設定群組容器呼叫：攔截子 `SettingsRow` 的搜尋登記並同時轉報給所屬 `SettingsSection`，
 * 讓子群組外框與標題自動跟隨子列或額外文字命中狀態顯示，無需在父元件重複硬編搜尋關鍵字。
 */
export function provideSettingsSubgroup(
  extraTexts?: MaybeRefOrGetter<readonly (string | null | undefined)[]>,
) {
  const search = inject(SEARCH_KEY, null);
  const parentSection = inject(SECTION_KEY, null);
  const rows = createMatchRegistry();
  const titleMatches = computed(() => parentSection?.titleMatches.value === true);

  provide(SECTION_KEY, {
    titleMatches,
    register(matches: ComputedRef<boolean>) {
      rows.register(matches);
      parentSection?.register(matches);
    },
  });

  const query = computed(() => search?.query.value ?? '');
  const isSearching = computed(() => normalizeSettingsQuery(query.value) !== '');
  const extraMatches = computed(() => {
    if (!extraTexts || !isSearching.value) return false;
    return matchesSettingsQuery(query.value, toValue(extraTexts));
  });
  if (extraTexts) {
    parentSection?.register(extraMatches);
  }
  const extraVisible = computed(
    () => !isSearching.value || titleMatches.value || extraMatches.value,
  );
  const visible = computed(
    () => !isSearching.value || titleMatches.value || rows.anyMatches.value || extraMatches.value,
  );
  return { visible, extraVisible };
}

/** 設定列呼叫：回傳此列在目前查詢下是否顯示，並登記到所屬區塊。 */
export function useSettingsRow(texts: MaybeRefOrGetter<readonly (string | null | undefined)[]>) {
  const search = inject(SEARCH_KEY, null);
  const section = inject(SECTION_KEY, null);
  const matches = computed(() => matchesSettingsQuery(search?.query.value ?? '', toValue(texts)));
  section?.register(matches);
  const visible = computed(() => matches.value || section?.titleMatches.value === true);
  return { visible };
}
