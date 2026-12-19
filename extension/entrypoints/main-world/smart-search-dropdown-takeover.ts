import {
  filterPreparedSmartSearch,
  matchesSmartSearchPlan,
  normalizeSmartSearchQuery,
  planSmartSearch,
  smartSearchHighlightRanges,
  type PreparedSmartSearchEntry,
  type SmartSearchPlan,
} from '@/utils/smart-search';
import { isSmartSearchEnabled, SMART_SEARCH_TAKEOVER_ATTRIBUTE } from '@/utils/smart-search-dom';
import {
  createPhoneticIndex,
  parsePinyinTable,
  type PhoneticIndex,
} from '@/utils/smart-search-phonetic';
import { getVue3RootComponent } from '@/utils/vue3-host-tree';
import { queryTradeAppElement } from '@/utils/trade-page-dom';

/**
 * Smart Search 接管官方可搜尋下拉的比對步驟（ADR-0024）。
 *
 * 官方 multiselect 的 `filteredOptions` 每次輸入都呼叫實例上的 `filterOptions`（分組下拉逐組呼叫），
 * 正式版會快取合併後的元件選項，改共用定義無效，所以在下拉聚焦時改寫該實例 `ctx` 上的方法。
 * 改寫後的方法每次呼叫都檢查偏好，關閉時直接交回官方原函式。
 */

type CustomLabel = (option: unknown, label: string) => unknown;
type FilterOptions = (
  this: MultiselectProxy,
  options: unknown[],
  search: string,
  label: string,
  customLabel: CustomLabel,
) => unknown[];

interface MultiselectProxy {
  options?: unknown;
  groupValues?: string;
  preserveSearch?: boolean;
  clearOnSelect?: boolean;
}

interface ComponentLike {
  ctx?: Record<string, unknown>;
  proxy?: unknown;
  parent?: ComponentLike | null;
  vnode?: { el?: unknown };
  subTree?: unknown;
}

interface VNodeLike {
  component?: ComponentLike | null;
  children?: unknown;
  suspense?: { activeBranch?: unknown } | null;
}

/** 官方元件樹走訪上限；必須去重並設上限，否則循環參照會卡死頁面 */
const MAX_VISITED_NODES = 50_000;

/** 每個下拉清單保留的近期查詢結果數，讓連續退字（Backspace）直接命中快取 */
const QUERY_CACHE_LIMIT = 32;

/** 快速連續輸入／刪除時的防抖延遲（ms）；導覽鍵與點選會立即處理 */
const SEARCH_DEBOUNCE_MS = 80;

const FLUSH_ON_KEYDOWN_KEYS = new Set(['Enter', 'Tab', 'ArrowDown', 'ArrowUp']);

function findComponentByElement(root: unknown, element: Element): ComponentLike | null {
  const visited = new Set<unknown>();
  const queue: unknown[] = [root];
  while (queue.length > 0 && visited.size < MAX_VISITED_NODES) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    const vnode = node as VNodeLike;
    const component = vnode.component ?? (node as ComponentLike);
    if (component.vnode?.el === element) return component;
    if (vnode.component) queue.push(vnode.component);
    if ('subTree' in component) queue.push(component.subTree);
    if (vnode.suspense?.activeBranch) queue.push(vnode.suspense.activeBranch);
    if (Array.isArray(vnode.children)) queue.push(...vnode.children);
  }
  return null;
}

function labelText(option: unknown, label: string, customLabel: CustomLabel): string {
  const text = customLabel(option, label);
  return text === undefined || text === null ? '' : String(text);
}

interface Takeover {
  restore(): void;
}

/** 最近一次下拉比對所決定的級別，讓擁有者元件的 underline 依同一級標示 */
interface LastPlan {
  search: string;
  plan: SmartSearchPlan | null;
}

type Underline = (this: unknown, text: string, search: string, ...rest: unknown[]) => string;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

/**
 * 官方 underline 的輸出經 v-html 渲染，所以這裡同樣產生 HTML，並先跳脫選項文字。
 * 命中字沿用官方的 `<strong>` 標記，官方 CSS 的粗體與變色才會一致套用。
 */
function renderHighlight(text: string, plan: SmartSearchPlan | null): string {
  let html = '';
  let cursor = 0;
  for (const [start, end] of smartSearchHighlightRanges(plan, text)) {
    html += `${escapeHtml(text.slice(cursor, start))}<strong>${escapeHtml(text.slice(start, end))}</strong>`;
    cursor = end;
  }
  return html + escapeHtml(text.slice(cursor));
}

/** 官方 underline 掛在擁有該下拉的元件上（選項 slot 在那裡編譯），一個擁有者只接管一次 */
function takeOverUnderline(
  doc: Document,
  owner: ComponentLike | null | undefined,
  lastPlan: () => LastPlan | null,
  getPhonetic: PhoneticSource,
): Takeover | null {
  const ctx = owner?.ctx;
  const original = ctx?.underline;
  if (!ctx || typeof original !== 'function') return null;
  const officialUnderline = original as Underline;

  const smartUnderline: Underline = function (text, search, ...rest) {
    if (!isSmartSearchEnabled(doc) || !text || !search) {
      return officialUnderline.call(this, text, search, ...rest);
    }
    try {
      const normalized = normalizeSmartSearchQuery(String(search));
      const last = lastPlan();
      const plan =
        last && last.search === normalized
          ? last.plan
          : planSmartSearch(normalized, [text], { phonetic: getPhonetic() });
      return renderHighlight(String(text), plan);
    } catch (error) {
      console.error('[PoeXD] Smart Search 標示失敗，改用官方標示:', error);
      return officialUnderline.call(this, text, search, ...rest);
    }
  };

  ctx.underline = smartUnderline;
  return {
    restore() {
      if (ctx.underline === smartUnderline) ctx.underline = original;
    },
  };
}

/** 官方 filterOptions 的簽名：(options, search, label, customLabel)；改版後簽名不同就不接管 */
const OFFICIAL_FILTER_OPTIONS_ARITY = 4;

interface CorpusShape {
  readonly groupKey: string | undefined;
  readonly label: string;
  readonly customLabel: CustomLabel;
}

interface PreparedDropdownOption {
  readonly option: unknown;
  readonly groupEntries: unknown[];
}

interface GroupSliceSpec {
  readonly entries: unknown[];
  readonly length: number;
  readonly first: unknown;
  readonly last: unknown;
}

interface CachedQueryResult {
  readonly plan: SmartSearchPlan | null;
  readonly groupResults: Map<unknown[], unknown[]>;
  readonly ungroupedMatches: readonly unknown[] | null;
}

interface PreparedDropdownCorpus {
  readonly optionsRef: unknown[];
  readonly shape: CorpusShape;
  readonly groupSpecs: readonly GroupSliceSpec[];
  readonly entries: readonly PreparedSmartSearchEntry<PreparedDropdownOption>[];
  phonetic: PhoneticIndex | null;
  readonly queryCache: Map<string, CachedQueryResult>;
}

function collectOptionArrays(proxy: MultiselectProxy): unknown[][] | null {
  const rawOptions = proxy.options;
  if (!Array.isArray(rawOptions)) return null;
  const groupKey = proxy.groupValues;
  if (!groupKey) return [rawOptions];
  const arrays: unknown[][] = [];
  for (const group of rawOptions) {
    const entries = (group as Record<string, unknown> | null)?.[groupKey];
    if (Array.isArray(entries)) arrays.push(entries);
  }
  return arrays;
}

function isCorpusValid(
  corpus: PreparedDropdownCorpus,
  arrays: readonly unknown[][],
  shape: CorpusShape,
): boolean {
  if (
    corpus.shape.groupKey !== shape.groupKey ||
    corpus.shape.label !== shape.label ||
    corpus.shape.customLabel !== shape.customLabel ||
    corpus.groupSpecs.length !== arrays.length
  ) {
    return false;
  }
  for (let i = 0; i < arrays.length; i += 1) {
    const spec = corpus.groupSpecs[i];
    const entries = arrays[i];
    const len = entries.length;
    if (
      spec.entries !== entries ||
      spec.length !== len ||
      (len > 0 && (spec.first !== entries[0] || spec.last !== entries[len - 1]))
    ) {
      return false;
    }
  }
  return true;
}

function buildDropdownCorpus(
  optionsRef: unknown[],
  arrays: readonly unknown[][],
  shape: CorpusShape,
  phonetic: PhoneticIndex | null,
): PreparedDropdownCorpus {
  const groupSpecs: GroupSliceSpec[] = [];
  const entries: PreparedSmartSearchEntry<PreparedDropdownOption>[] = [];
  for (const groupEntries of arrays) {
    const len = groupEntries.length;
    groupSpecs.push({
      entries: groupEntries,
      length: len,
      first: len > 0 ? groupEntries[0] : undefined,
      last: len > 0 ? groupEntries[len - 1] : undefined,
    });
    for (const option of groupEntries) {
      const normalized = labelText(option, shape.label, shape.customLabel).toLowerCase();
      entries.push({
        item: { option, groupEntries },
        normalizedTexts: [normalized],
      });
    }
  }
  return {
    optionsRef,
    shape,
    groupSpecs,
    entries,
    phonetic,
    queryCache: new Map(),
  };
}

function filterWithPlan(
  options: unknown[],
  plan: SmartSearchPlan | null,
  label: string,
  customLabel: CustomLabel,
): unknown[] {
  return plan
    ? options.filter((option) =>
        matchesSmartSearchPlan(plan, labelText(option, label, customLabel)),
      )
    : options;
}

/**
 * 依 `proxy.options` 快取抽取與轉小寫後的整份下拉文字，並快取近期查詢結果；
 * 同一次查詢跨各分組時與連續 Backspace 退字時都能直接命中結果。
 */
function createWholeDropdownMatcher(
  rememberPlan: (lastPlan: LastPlan) => void,
  getPhonetic: PhoneticSource,
) {
  let corpus: PreparedDropdownCorpus | null = null;

  const ensureCorpus = (
    proxy: MultiselectProxy,
    shape: CorpusShape,
    phonetic: PhoneticIndex | null,
  ): PreparedDropdownCorpus | null => {
    const arrays = collectOptionArrays(proxy);
    if (!arrays || !Array.isArray(proxy.options)) return null;
    if (corpus && corpus.optionsRef === proxy.options && isCorpusValid(corpus, arrays, shape)) {
      // 對照表晚到或更新時只清空查詢快取，不必重建已抽取好的文字
      if (corpus.phonetic !== phonetic) {
        corpus.queryCache.clear();
        corpus.phonetic = phonetic;
      }
      return corpus;
    }
    corpus = buildDropdownCorpus(proxy.options, arrays, shape, phonetic);
    return corpus;
  };

  const queryCorpus = (
    activeCorpus: PreparedDropdownCorpus,
    normalizedSearch: string,
    phonetic: PhoneticIndex | null,
  ): CachedQueryResult => {
    const cached = activeCorpus.queryCache.get(normalizedSearch);
    if (cached) {
      activeCorpus.queryCache.delete(normalizedSearch);
      activeCorpus.queryCache.set(normalizedSearch, cached);
      return cached;
    }
    const { plan, matches } = filterPreparedSmartSearch(normalizedSearch, activeCorpus.entries, {
      phonetic,
    });
    const groupResults = new Map<unknown[], unknown[]>();
    for (const spec of activeCorpus.groupSpecs) {
      groupResults.set(spec.entries, []);
    }
    const ungroupedMatches: unknown[] | null = activeCorpus.shape.groupKey ? null : [];
    for (const match of matches) {
      groupResults.get(match.groupEntries)?.push(match.option);
      ungroupedMatches?.push(match.option);
    }
    const result: CachedQueryResult = { plan, groupResults, ungroupedMatches };
    if (activeCorpus.queryCache.size >= QUERY_CACHE_LIMIT) {
      const oldestKey = activeCorpus.queryCache.keys().next().value;
      if (oldestKey !== undefined) activeCorpus.queryCache.delete(oldestKey);
    }
    activeCorpus.queryCache.set(normalizedSearch, result);
    return result;
  };

  return (
    proxy: MultiselectProxy,
    options: unknown[],
    search: string,
    label: string,
    customLabel: CustomLabel,
  ): unknown[] => {
    const normalized = normalizeSmartSearchQuery(String(search ?? ''));
    if (!normalized) {
      rememberPlan({ search: '', plan: null });
      return options;
    }
    const phonetic = getPhonetic();
    const shape: CorpusShape = { groupKey: proxy.groupValues, label, customLabel };
    const activeCorpus = ensureCorpus(proxy, shape, phonetic);
    if (!activeCorpus) {
      const plan = planSmartSearch(
        normalized,
        options.map((option) => labelText(option, label, customLabel)),
        { phonetic },
      );
      rememberPlan({ search: normalized, plan });
      return filterWithPlan(options, plan, label, customLabel);
    }
    const result = queryCorpus(activeCorpus, normalized, phonetic);
    rememberPlan({ search: normalized, plan: result.plan });
    if (options.length === 0) return options;
    // 未分組下拉的 vue-multiselect 會傳入 `this.options.concat()` 新陣列；改以長度與首項確認後直接回傳淺複製
    if (result.ungroupedMatches !== null) {
      const expected = activeCorpus.entries;
      if (
        options.length === expected.length &&
        (options.length === 0 || options[0] === expected[0]?.item.option)
      ) {
        return result.ungroupedMatches.slice();
      }
    }
    const prefiltered = result.groupResults.get(options);
    if (prefiltered !== undefined) return prefiltered.slice();
    return filterWithPlan(options, result.plan, label, customLabel);
  };
}

/**
 * 對來自使用者輸入事件的 `updateSearch` 套用短防抖，讓快速連續輸入／長按刪除不必每鍵重繪最多 500 筆 DOM；
 * 導覽鍵（Enter／Tab／方向鍵）、滑鼠懸停（pointerSet）與選取／關閉（select／deactivate／focusout）皆即時處理並保護組字階段。
 */
function installDebouncedSearch(
  doc: Document,
  ctx: Record<string, unknown>,
  proxy: MultiselectProxy | undefined,
  element: unknown,
): () => void {
  const originalUpdateSearch = ctx.updateSearch;
  if (typeof originalUpdateSearch !== 'function') return () => undefined;

  const officialUpdateSearch = originalUpdateSearch as (this: unknown, value: unknown) => unknown;
  const originalPointerSet = ctx.pointerSet;
  const officialPointerSet =
    typeof originalPointerSet === 'function'
      ? (originalPointerSet as (this: unknown, ...args: unknown[]) => unknown)
      : null;
  const originalSelect = ctx.select;
  const officialSelect =
    typeof originalSelect === 'function'
      ? (originalSelect as (this: unknown, ...args: unknown[]) => unknown)
      : null;
  const originalDeactivate = ctx.deactivate;
  const officialDeactivate =
    typeof originalDeactivate === 'function'
      ? (originalDeactivate as (this: unknown, ...args: unknown[]) => unknown)
      : null;

  let inInputDispatch = false;
  let isComposing = false;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let pending: { ctxThis: unknown; value: string } | null = null;

  const cancelPending = () => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    pending = null;
  };

  const flushPending = () => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (!pending) return;
    const { ctxThis, value } = pending;
    pending = null;
    officialUpdateSearch.call(ctxThis, value);
  };

  const armTimer = () => {
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (isComposing) return;
      flushPending();
    }, SEARCH_DEBOUNCE_MS);
  };

  const smartUpdateSearch = function (this: unknown, value: unknown) {
    if (!isSmartSearchEnabled(doc) || !inInputDispatch || typeof value !== 'string') {
      cancelPending();
      return officialUpdateSearch.call(this, value);
    }
    pending = { ctxThis: this, value };
    armTimer();
  };

  const smartPointerSet = officialPointerSet
    ? function (this: unknown, ...args: unknown[]) {
        if (pending && !isComposing) flushPending();
        return officialPointerSet.apply(this, args);
      }
    : null;

  const smartSelect = officialSelect
    ? function (this: unknown, ...args: unknown[]) {
        // clearOnSelect 為 true 時官網 select() 會直接重設 this.search = ''；不取消 pending 會讓計時器在選取後寫回舊關鍵字
        if (pending) {
          if (proxy?.clearOnSelect === false && !isComposing) flushPending();
          else cancelPending();
        }
        return officialSelect.apply(this, args);
      }
    : null;

  const smartDeactivate = officialDeactivate
    ? function (this: unknown, ...args: unknown[]) {
        if (pending) {
          if (proxy?.preserveSearch && !isComposing) flushPending();
          else cancelPending();
        }
        return officialDeactivate.apply(this, args);
      }
    : null;

  ctx.updateSearch = smartUpdateSearch;
  if (smartPointerSet) ctx.pointerSet = smartPointerSet;
  if (smartSelect) ctx.select = smartSelect;
  if (smartDeactivate) ctx.deactivate = smartDeactivate;

  const targetEl = element instanceof Element ? element : null;
  const onCompositionStart = () => {
    isComposing = true;
  };
  const onCompositionEnd = () => {
    isComposing = false;
    if (pending) armTimer();
  };
  const onInputCapture = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.matches('.multiselect__input')) return;
    inInputDispatch = true;
    queueMicrotask(() => {
      inInputDispatch = false;
    });
  };
  const onInputBubble = () => {
    inInputDispatch = false;
  };
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (!pending) return;
    if (event.isComposing || event.keyCode === 229 || isComposing) return;
    if (event.key === 'Escape') {
      if (!proxy?.preserveSearch) cancelPending();
      return;
    }
    if (FLUSH_ON_KEYDOWN_KEYS.has(event.key)) {
      flushPending();
    }
  };
  const onFocusOutCapture = () => {
    if (!pending) return;
    if (proxy?.preserveSearch && !isComposing) flushPending();
    else cancelPending();
  };

  if (targetEl) {
    targetEl.addEventListener('compositionstart', onCompositionStart, true);
    targetEl.addEventListener('compositionend', onCompositionEnd, true);
    targetEl.addEventListener('input', onInputCapture, true);
    targetEl.addEventListener('input', onInputBubble, false);
    targetEl.addEventListener('keydown', onKeyDownCapture as EventListener, true);
    targetEl.addEventListener('focusout', onFocusOutCapture, true);
  }

  return () => {
    cancelPending();
    if (ctx.updateSearch === smartUpdateSearch) ctx.updateSearch = originalUpdateSearch;
    if (smartPointerSet && ctx.pointerSet === smartPointerSet) {
      ctx.pointerSet = originalPointerSet;
    }
    if (smartSelect && ctx.select === smartSelect) ctx.select = originalSelect;
    if (smartDeactivate && ctx.deactivate === smartDeactivate) {
      ctx.deactivate = originalDeactivate;
    }
    if (targetEl) {
      targetEl.removeEventListener('compositionstart', onCompositionStart, true);
      targetEl.removeEventListener('compositionend', onCompositionEnd, true);
      targetEl.removeEventListener('input', onInputCapture, true);
      targetEl.removeEventListener('input', onInputBubble, false);
      targetEl.removeEventListener('keydown', onKeyDownCapture as EventListener, true);
      targetEl.removeEventListener('focusout', onFocusOutCapture, true);
    }
  };
}

function takeOverMultiselect(
  doc: Document,
  component: ComponentLike,
  rememberPlan: (lastPlan: LastPlan) => void,
  getPhonetic: PhoneticSource,
): Takeover | null {
  const ctx = component.ctx;
  const original = ctx?.filterOptions;
  if (!ctx || typeof original !== 'function' || original.length !== OFFICIAL_FILTER_OPTIONS_ARITY) {
    return null;
  }
  const officialFilterOptions = original as FilterOptions;
  const matchFor = createWholeDropdownMatcher(rememberPlan, getPhonetic);

  // 結果維持官方傳入的順序，只換掉比對規則
  const smartFilterOptions: FilterOptions = function (options, search, label, customLabel) {
    if (!isSmartSearchEnabled(doc)) {
      return officialFilterOptions.call(this, options, search, label, customLabel);
    }
    try {
      return matchFor(this, options, search, label, customLabel);
    } catch (error) {
      console.error('[PoeXD] Smart Search 比對失敗，改用官方比對:', error);
      return officialFilterOptions.call(this, options, search, label, customLabel);
    }
  };

  ctx.filterOptions = smartFilterOptions;
  const element = component.vnode?.el;
  if (element instanceof Element) element.setAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE, '');
  const restoreSearchDebounce = installDebouncedSearch(
    doc,
    ctx,
    component.proxy as MultiselectProxy | undefined,
    element,
  );

  return {
    restore() {
      restoreSearchDebounce();
      if (ctx.filterOptions === smartFilterOptions) ctx.filterOptions = original;
      if (element instanceof Element) element.removeAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE);
    },
  };
}

/** 主世界目前可用的拼音對照表索引；還沒收到時為 null（略過第 4 級） */
type PhoneticSource = () => PhoneticIndex | null;

/**
 * 接收內容腳本送來的拼音對照表（JSON 字串）。內容腳本在每次 `poexd-history-changed` 都會重送，
 * 相同內容不重建索引；格式不符時保留先前的索引。
 */
export function createPinyinTableReceiver() {
  let lastJson: string | null = null;
  let index: PhoneticIndex | null = null;
  return {
    receive(json: unknown) {
      if (typeof json !== 'string' || json === lastJson) return;
      // 先記下這份內容：格式不符時，之後每次換頁重送同一份也只記錄一次錯誤
      lastJson = json;
      try {
        const table = parsePinyinTable(JSON.parse(json));
        if (!table) throw new Error('格式或版本不符');
        index = createPhoneticIndex(table);
      } catch (error) {
        console.error('[PoeXD] Smart Search 拼音對照表無法使用:', error);
      }
    },
    current: (): PhoneticIndex | null => index,
  };
}

export interface SmartSearchTakeoverOptions {
  readonly getPhonetic?: PhoneticSource;
}

export function installSmartSearchDropdownTakeover(
  doc: Document = document,
  { getPhonetic = () => null }: SmartSearchTakeoverOptions = {},
): () => void {
  const takeovers = new Map<Element, Takeover>();
  const underlineTakeovers = new Map<object, Takeover>();
  let lastPlan: LastPlan | null = null;
  const rememberPlan = (next: LastPlan) => {
    lastPlan = next;
  };

  const handleFocusIn = (event: FocusEvent) => {
    if (!isSmartSearchEnabled(doc)) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.matches('.multiselect__input')) return;
    const multiselectEl = target.closest('.multiselect');
    if (!multiselectEl || takeovers.has(multiselectEl)) return;
    const root = getVue3RootComponent(queryTradeAppElement(doc));
    const component = root ? findComponentByElement(root, multiselectEl) : null;
    const takeover = component
      ? takeOverMultiselect(doc, component, rememberPlan, getPhonetic)
      : null;
    if (!takeover) return;
    takeovers.set(multiselectEl, takeover);
    const ownerCtx = component?.parent?.ctx;
    if (ownerCtx && !underlineTakeovers.has(ownerCtx)) {
      const underlineTakeover = takeOverUnderline(
        doc,
        component?.parent,
        () => lastPlan,
        getPhonetic,
      );
      if (underlineTakeover) underlineTakeovers.set(ownerCtx, underlineTakeover);
    }
  };

  doc.addEventListener('focusin', handleFocusIn, true);
  return () => {
    doc.removeEventListener('focusin', handleFocusIn, true);
    takeovers.forEach((takeover) => takeover.restore());
    takeovers.clear();
    underlineTakeovers.forEach((takeover) => takeover.restore());
    underlineTakeovers.clear();
    lastPlan = null;
  };
}
