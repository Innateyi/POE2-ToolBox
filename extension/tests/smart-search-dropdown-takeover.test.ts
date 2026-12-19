// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPinyinTableReceiver,
  installSmartSearchDropdownTakeover,
} from '@/entrypoints/main-world/smart-search-dropdown-takeover';
import {
  SMART_SEARCH_ENABLED_ATTRIBUTE,
  SMART_SEARCH_TAKEOVER_ATTRIBUTE,
} from '@/utils/smart-search-dom';

interface FakeOption {
  text: string;
}

const GROUPS = [
  { label: '偽屬性', entries: [{ text: '+# 最大生命' }] },
  {
    label: '隨機屬性',
    entries: [{ text: '最大能量護盾增加 #%，生命回復' }, { text: '+#% 火焰抗性' }],
  },
];

/** 官方 multiselect 的 filterOptions：沒有 `~` 時整串當一個子字串 */
function officialFilterOptions(
  this: unknown,
  options: FakeOption[],
  search: string,
  label: string,
  customLabel: (option: FakeOption, label: string) => string,
) {
  if (!search) return options;
  return options.filter((option) => customLabel(option, label).toLowerCase().includes(search));
}

function officialUnderline(text: string, search: string) {
  return `official:${text}:${search}`;
}

/**
 * 建立帶有一個官方詞綴下拉的假頁面：`#trade.__vue_app__` → 根元件 → 擁有者元件 → multiselect 元件。
 * multiselect 的 `ctx` 方法以 proxy 為 this 呼叫，與 Vue 正式版相同。
 */
function mountFakeTradePage({
  filterOptions = officialFilterOptions as unknown,
  preserveSearch = false,
  clearOnSelect = true,
}: { filterOptions?: unknown; preserveSearch?: boolean; clearOnSelect?: boolean } = {}) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="owner">
        <div class="multiselect filter-select"><input class="multiselect__input"></div>
      </div>
    </div>`;
  const trade = document.getElementById('trade')!;
  const multiselectEl = trade.querySelector('.multiselect')!;
  const ownerCtx: Record<string, unknown> = { underline: officialUnderline };
  const owner = { ctx: ownerCtx, proxy: ownerCtx, vnode: { el: trade.querySelector('.owner') } };
  const updateSearchSpy = vi.fn();
  const pointerSetSpy = vi.fn();
  const selectSpy = vi.fn();
  const deactivateSpy = vi.fn();
  const ctx: Record<string, unknown> = filterOptions
    ? {
        filterOptions,
        updateSearch: updateSearchSpy,
        pointerSet: pointerSetSpy,
        select: selectSpy,
        deactivate: deactivateSpy,
      }
    : {};
  const proxy: {
    options: unknown;
    groupValues?: string;
    preserveSearch: boolean;
    clearOnSelect: boolean;
    ctx: Record<string, unknown>;
  } = { options: GROUPS, groupValues: 'entries', preserveSearch, clearOnSelect, ctx };
  const multiselect = { ctx, proxy, parent: owner, vnode: { el: multiselectEl }, subTree: null };
  (owner as Record<string, unknown>).subTree = { component: multiselect };
  const root = { subTree: { children: [{ component: owner }] } };
  (trade as unknown as { __vue_app__: unknown }).__vue_app__ = {
    _container: { _vnode: { component: root } },
  };

  const input = multiselectEl.querySelector('input')!;
  const customLabel = (option: FakeOption, label: string) =>
    (option as unknown as Record<string, string>)[label];
  /** 模擬官方 filterAndFlat：每個分組各自呼叫一次 filterOptions */
  const filterGroups = (search: string) =>
    GROUPS.flatMap((group) =>
      (ctx.filterOptions as typeof officialFilterOptions)
        .call(proxy, group.entries, search, 'text', customLabel)
        .map((option) => option.text),
    );
  const typeInput = (value: string) => {
    input.value = value;
    // 模擬 Vue 在目標 <input> 上執行的 @input="updateSearch($event.target.value)"
    input.addEventListener(
      'input',
      () => (ctx.updateSearch as (v: string) => void).call(proxy, input.value),
      { once: true },
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return {
    input,
    multiselectEl,
    ctx,
    proxy,
    ownerCtx,
    filterGroups,
    typeInput,
    updateSearchSpy,
    pointerSetSpy,
    selectSpy,
    deactivateSpy,
  };
}

const setEnabled = (enabled: boolean) => {
  if (enabled) document.documentElement.setAttribute(SMART_SEARCH_ENABLED_ATTRIBUTE, '');
  else document.documentElement.removeAttribute(SMART_SEARCH_ENABLED_ATTRIBUTE);
};

describe('Smart Search dropdown takeover', () => {
  let dispose: () => void;

  beforeEach(() => {
    setEnabled(true);
    dispose = installSmartSearchDropdownTakeover(document);
  });

  afterEach(() => {
    dispose();
    setEnabled(false);
    document.body.innerHTML = '';
  });

  it('takes over a focused official dropdown so reordered Chinese finds the stat', () => {
    const page = mountFakeTradePage();
    expect(page.filterGroups('生命最大')).toEqual([]);

    page.input.focus();

    expect(page.multiselectEl.hasAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE)).toBe(true);
    expect(page.filterGroups('火抗')).toEqual(['+#% 火焰抗性']);
  });

  it('decides one Match Tier for the whole dropdown, not per group', () => {
    const page = mountFakeTradePage();
    page.input.focus();
    // 偽屬性組有連續命中，所以隨機屬性組不會混入逐字命中的選項
    expect(page.filterGroups('最大生命')).toEqual(['+# 最大生命']);
    expect(page.filterGroups('生命最大')).toEqual(['+# 最大生命', '最大能量護盾增加 #%，生命回復']);
  });

  it('hands matching back to the official filter while Smart Search is turned off', () => {
    const page = mountFakeTradePage();
    page.input.focus();
    setEnabled(false);
    expect(page.filterGroups('火抗')).toEqual([]);
    expect(page.filterGroups('火焰')).toEqual(['+#% 火焰抗性']);
  });

  it('leaves dropdowns without the official filterOptions alone', () => {
    const page = mountFakeTradePage({ filterOptions: null });
    page.input.focus();
    expect(page.multiselectEl.hasAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE)).toBe(false);
    expect(page.ctx.filterOptions).toBeUndefined();
  });

  it('leaves a filterOptions with a different signature alone', () => {
    const changed = (options: FakeOption[]) => options;
    const page = mountFakeTradePage({ filterOptions: changed });
    page.input.focus();
    expect(page.multiselectEl.hasAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE)).toBe(false);
    expect(page.ctx.filterOptions).toBe(changed);
  });

  it('does not take over while Smart Search is off', () => {
    setEnabled(false);
    const page = mountFakeTradePage();
    page.input.focus();
    expect(page.multiselectEl.hasAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE)).toBe(false);
    expect(page.ctx.filterOptions).toBe(officialFilterOptions);
  });

  it('falls back to the official filter when Smart Search throws', () => {
    const page = mountFakeTradePage();
    page.input.focus();
    const brokenProxy = {
      groupValues: 'entries',
      get options(): unknown {
        throw new Error('boom');
      },
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = (page.ctx.filterOptions as typeof officialFilterOptions).call(
      brokenProxy,
      GROUPS[1].entries,
      '火焰',
      'text',
      (option: FakeOption, label: string) => (option as unknown as Record<string, string>)[label],
    );
    expect(errorSpy).toHaveBeenCalled();
    expect(result).toEqual([{ text: '+#% 火焰抗性' }]);
    errorSpy.mockRestore();
  });

  it('restores the official methods and marker on dispose', () => {
    const page = mountFakeTradePage();
    page.input.focus();
    dispose();
    expect(page.ctx.filterOptions).toBe(officialFilterOptions);
    expect(page.multiselectEl.hasAttribute(SMART_SEARCH_TAKEOVER_ATTRIBUTE)).toBe(false);
    dispose = () => undefined;
  });

  describe('underline', () => {
    const underline = (page: ReturnType<typeof mountFakeTradePage>, text: string, search: string) =>
      (page.ownerCtx.underline as (text: string, search: string) => string)(text, search);

    it('marks the characters matched by the dropdown tier, HTML-escaped', () => {
      const page = mountFakeTradePage();
      page.input.focus();
      page.filterGroups('火抗');
      expect(underline(page, '+#% 火焰抗性', '火抗')).toBe(
        '+#% <strong>火</strong>焰<strong>抗</strong>性',
      );
      expect(underline(page, '<b>火</b> 抗', '火抗')).toBe(
        '&lt;b&gt;<strong>火</strong>&lt;/b&gt; <strong>抗</strong>',
      );
    });

    it('uses the official underline while Smart Search is off, and again after dispose', () => {
      const page = mountFakeTradePage();
      page.input.focus();
      setEnabled(false);
      expect(underline(page, '+#% 火焰抗性', '火抗')).toBe('official:+#% 火焰抗性:火抗');
      setEnabled(true);
      dispose();
      dispose = () => undefined;
      expect(page.ownerCtx.underline).toBe(officialUnderline);
    });
  });
});

describe('Smart Search dropdown takeover with the pinyin table (Match Tier 4)', () => {
  const TABLE_JSON = JSON.stringify({
    schemaVersion: 1,
    readings: { 最: ['zui'], 大: ['da', 'dai'], 生: ['sheng'], 命: ['ming'] },
  });
  let dispose: () => void;
  let receiver: ReturnType<typeof createPinyinTableReceiver>;

  beforeEach(() => {
    setEnabled(true);
    receiver = createPinyinTableReceiver();
    dispose = installSmartSearchDropdownTakeover(document, { getPhonetic: receiver.current });
  });

  afterEach(() => {
    dispose();
    setEnabled(false);
    document.body.innerHTML = '';
  });

  it('skips pinyin until the table arrives, then uses it on the next keystroke', () => {
    const page = mountFakeTradePage();
    page.input.focus();
    expect(page.filterGroups('zdsm')).toEqual([]);

    receiver.receive(TABLE_JSON);

    expect(page.filterGroups('zdsm')).toEqual(['+# 最大生命']);
    expect(page.filterGroups('yjo284g/au/')).toEqual(['+# 最大生命']);
  });

  it('marks the characters matched by pinyin', () => {
    receiver.receive(TABLE_JSON);
    const page = mountFakeTradePage();
    page.input.focus();
    page.filterGroups('zdsm');
    const underline = page.ownerCtx.underline as (text: string, search: string) => string;
    expect(underline('+# 最大生命', 'zdsm')).toBe('+# <strong>最大生命</strong>');
  });

  it('keeps Tiers 1–3 working when the table is malformed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    receiver.receive('{"schemaVersion":99}');
    const page = mountFakeTradePage();
    page.input.focus();
    expect(page.filterGroups('zdsm')).toEqual([]);
    expect(page.filterGroups('火抗')).toEqual(['+#% 火焰抗性']);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('debounces rapid input updates, flushes on navigation/pointerSet, and restores updateSearch on dispose', () => {
    vi.useFakeTimers();
    try {
      const page = mountFakeTradePage();
      page.input.focus();

      page.typeInput('s');
      page.typeInput('sh');
      page.typeInput('she');
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(79);
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(1);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('she');

      // 按 Enter／方向鍵前立刻 flush 尚未送出的輸入
      page.typeInput('shen');
      page.typeInput('sheng');
      page.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(2);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('sheng');

      // 滑鼠懸停選項（pointerSet）前也立即 flush，避免重繪把輸入框值覆寫回舊字串
      page.typeInput('max');
      (page.ctx.pointerSet as (index: number) => void).call(page.proxy, 2);
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(3);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('max');
      expect(page.pointerSetSpy).toHaveBeenCalledWith(2);

      // 非輸入事件（例如 select / deactivate 清空）取消待送出的防抖並立即執行
      page.typeInput('temp');
      (page.ctx.updateSearch as (v: string) => void).call(page.proxy, '');
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(4);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('');
      vi.advanceTimersByTime(100);
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(4);

      dispose();
      dispose = () => undefined;
      page.typeInput('after');
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(5);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('after');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rebuilds the cached corpus when group entries change and caches repeated queries', () => {
    const customLabel = (option: FakeOption, label: string) =>
      (option as unknown as Record<string, string>)[label];
    const dynamicGroups = [
      { label: 'G1', entries: [{ text: '+# 最大生命' }] },
      { label: 'G2', entries: [{ text: '+#% 火焰抗性' }] },
    ];
    const page = mountFakeTradePage();
    page.proxy.options = dynamicGroups;
    page.input.focus();

    const filterFn = page.ctx.filterOptions as typeof officialFilterOptions;
    const run = (q: string) =>
      dynamicGroups.flatMap((g) =>
        filterFn.call(page.proxy, g.entries, q, 'text', customLabel).map((o) => o.text),
      );

    expect(run('火抗')).toEqual(['+#% 火焰抗性']);
    expect(run('')).toEqual(['+# 最大生命', '+#% 火焰抗性']);
    expect(run('火抗')).toEqual(['+#% 火焰抗性']);

    // 原地新增與替換選項時皆會偵測並重建索引
    dynamicGroups[1].entries.push({ text: '+#% 火焰抗性額外' });
    expect(run('火抗')).toEqual(['+#% 火焰抗性', '+#% 火焰抗性額外']);

    dynamicGroups[0].entries[0] = { text: '+#% 火焰抗性替換' };
    expect(run('火抗')).toEqual(['+#% 火焰抗性替換', '+#% 火焰抗性', '+#% 火焰抗性額外']);
  });

  it('caches ungrouped dropdowns across concat() copies and isolates returned arrays from taggable mutations', () => {
    const customLabel = vi.fn(
      (option: FakeOption, label: string) => (option as unknown as Record<string, string>)[label],
    );
    const flatOptions: FakeOption[] = [
      { text: '+# 最大生命' },
      { text: '+#% 火焰抗性' },
      { text: '+#% 冰冷抗性' },
    ];
    const page = mountFakeTradePage();
    page.proxy.options = flatOptions;
    delete page.proxy.groupValues;
    page.input.focus();

    const filterFn = page.ctx.filterOptions as typeof officialFilterOptions;
    const first = filterFn.call(page.proxy, flatOptions.concat(), '抗', 'text', customLabel);
    expect(first.map((o) => o.text)).toEqual(['+#% 火焰抗性', '+#% 冰冷抗性']);

    // 模擬 taggable:true 時官網對回傳陣列呼叫 push，不應汙染快取
    first.push({ text: 'TAG' });

    customLabel.mockClear();
    const second = filterFn.call(page.proxy, flatOptions.concat(), '抗', 'text', customLabel);
    expect(second.map((o) => o.text)).toEqual(['+#% 火焰抗性', '+#% 冰冷抗性']);
    // 第二次應命中快取，不再重抽 label
    expect(customLabel).not.toHaveBeenCalled();
  });

  it('cancels pending search on select/deactivate/blur when preserveSearch is false and protects IME composition', () => {
    vi.useFakeTimers();
    try {
      const page = mountFakeTradePage({ preserveSearch: false, clearOnSelect: true });
      page.input.focus();

      // 1. select() 觸發時（clearOnSelect=true）必須取消待送出防抖，不能 80ms 後寫回舊字串
      page.typeInput('abc');
      (page.ctx.select as (opt: FakeOption) => void).call(page.proxy, { text: 'x' });
      expect(page.selectSpy).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(100);
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      // 2. deactivate() / focusout 在 preserveSearch=false 時也必須取消待送出防抖
      page.typeInput('def');
      (page.ctx.deactivate as () => void).call(page.proxy);
      expect(page.deactivateSpy).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(100);
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      page.typeInput('ghi');
      page.input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      vi.advanceTimersByTime(100);
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      // 3. IME 組字中（compositionstart .. compositionend）不應提前 flush，組字結束後才送出
      page.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      page.typeInput('ㄓ');
      const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      Object.defineProperty(composingEnter, 'isComposing', { value: true });
      page.input.dispatchEvent(composingEnter);
      vi.advanceTimersByTime(100);
      expect(page.updateSearchSpy).not.toHaveBeenCalled();

      page.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      vi.advanceTimersByTime(80);
      expect(page.updateSearchSpy).toHaveBeenCalledTimes(1);
      expect(page.updateSearchSpy).toHaveBeenLastCalledWith('ㄓ');

      dispose();
      dispose = () => undefined;
      expect(page.ctx.select).toBe(page.selectSpy);
      expect(page.ctx.deactivate).toBe(page.deactivateSpy);
    } finally {
      vi.useRealTimers();
    }
  });
});
