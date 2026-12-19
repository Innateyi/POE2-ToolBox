// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import TradeSearchPreviewContent from '@/components/sidebar/search-preview/TradeSearchPreviewContent.vue';
import type { TradeSearchPreviewData } from '@/components/sidebar/composables/useTradeSearchPreview';
import { setMockDictionaries } from '@/utils/trade-stat-dictionary';
import { resetTradeLabelsForTests, setTradeLabelTestData } from '@/utils/trade-label-resolver';
import { flushPromises, pickRekaSelectItem } from './helpers/vue-test';

const data: TradeSearchPreviewData = {
  loading: false,
  gameVersion: 'poe2',
  realmLabel: '國際服',
  league: 'Forbidden Rites',
  meta: { suggestedName: 'x', stats: [], filters: [] },
  criteria: {
    statGroups: [
      {
        type: 'and',
        disabled: true,
        filters: [{ id: 'explicit.stat_hybrid' }, { id: 'explicit.stat_int', value: { min: 34 } }],
      },
      { type: 'count', value: { min: 2 }, filters: [{ id: 'explicit.stat_int' }] },
    ],
    fields: [],
    sectionDisabled: {},
  },
};

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
});

beforeEach(() => {
  setMockDictionaries('poe2', {
    'explicit.stat_hybrid': [{ displayTemplate: '增加 #% 物理傷害|||||+# 命中值' }],
    'explicit.stat_int': [{ displayTemplate: '+# 智慧' }],
  });
});

function render(props: Record<string, unknown>) {
  const container = document.createElement('div');
  app = createApp(TradeSearchPreviewContent, { previewData: data, ...props });
  app.mount(container);
  return container;
}

describe('TradeSearchPreviewContent 標題列', () => {
  it('第一行顯示來源名稱與標籤，第二行放單行操作按鈕', () => {
    const container = render({ sourceName: '二元性 庇護細杖', canOverlay: true });
    const titleRow = container.querySelector('.preview-title-row')!;
    expect(titleRow.querySelector('[data-test="preview-source-name"]')?.textContent).toBe(
      '二元性 庇護細杖',
    );
    expect(
      Array.from(titleRow.querySelectorAll('.preview-tag')).map((t) => t.textContent?.trim()),
    ).toEqual(['國際服', 'Forbidden Rites']);

    const actionRow = container.querySelector('.preview-action-row')!;
    const buttons = Array.from(actionRow.querySelectorAll('button'));
    // 只有單一摺疊區段且無復原紀錄時，不顯示全部收合與復原按鈕
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['全部加到目前搜尋']);
    for (const button of buttons) expect(button.className).toContain('whitespace-nowrap');

    app?.unmount();
    const multiSectionData: TradeSearchPreviewData = {
      ...data,
      meta: {
        suggestedName: 'x',
        stats: [],
        filters: [
          { sectionKey: 'type_filters', fieldKey: 'category', value: { option: 'armour' } },
        ],
      },
    };
    const multi = render({
      previewData: multiSectionData,
      sourceName: '二元性 庇護細杖',
      canOverlay: true,
      canUndo: true,
    });
    const multiButtons = Array.from(multi.querySelectorAll('.preview-action-row button'));
    expect(multiButtons.map((b) => b.textContent?.trim())).toEqual([
      '全部收合',
      '全部加到目前搜尋',
      '復原',
    ]);
  });

  it('標題列比照詞綴選擇器：固定高度、本文字級，內容區可捲動', () => {
    const container = render({ sourceName: '二元性 庇護細杖' });
    const header = container.querySelector('.preview-title-row')!;
    expect(header.className).toContain('h-[var(--pxd-sidebar-affix-dialog-header-height)]');
    expect(header.className).toContain('shrink-0');
    expect(container.querySelector('[data-test="preview-source-name"]')?.className).toContain(
      'text-[length:var(--pxd-font-body)]',
    );
    const body = container.querySelector('.preview-body')!;
    expect(body.className).toContain('overflow-y-auto');
    expect(body.className).toContain('p-[var(--pxd-pane-padding)]');
  });

  it('沒有來源名稱時標題列顯示預設名稱', () => {
    const container = render({});
    expect(container.querySelector('[data-test="preview-source-name"]')?.textContent).toBe(
      '搜尋預覽',
    );
  });

  it('只有固定顯示的預覽有關閉鈕，按下送出 close', () => {
    expect(render({}).querySelector('[data-test="preview-close"]')).toBeNull();
    app?.unmount();

    let closed = 0;
    const container = render({ closable: true, onClose: () => closed++ });
    (container.querySelector('[data-test="preview-close"]') as HTMLButtonElement).click();
    expect(closed).toBe(1);
  });

  it('不寫死像素尺寸', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(
      'components/sidebar/search-preview/TradeSearchPreviewContent.vue',
      'utf8',
    );
    expect(source).not.toMatch(/-\[\d+px\]/);
  });

  it('無法疊加時在操作列顯示原因', () => {
    const container = render({ overlayHint: '在官方搜尋頁才能加到目前搜尋' });
    expect(
      container.querySelector('.preview-action-row [data-test="preview-overlay-hint"]')
        ?.textContent,
    ).toBe('在官方搜尋頁才能加到目前搜尋');
  });
});

describe('TradeSearchPreviewContent 詞綴群組卡片', () => {
  it('每個群組是一張卡片，標頭列出類型、範圍、停用、條數與疊加按鈕', () => {
    const container = render({ canOverlay: true });
    const cards = container.querySelectorAll<HTMLElement>('.preview-stat-group');
    expect(cards).toHaveLength(2);

    const [disabledCard, countCard] = cards;
    expect(disabledCard.dataset.disabled).toBe('true');
    expect(disabledCard.className).toContain('opacity-60');
    const disabledHeader = disabledCard.querySelector('.preview-stat-group-header')!;
    expect(disabledHeader.querySelector('.preview-stat-group-type')?.textContent).toBe('且 (AND)');
    expect(disabledHeader.querySelector('.preview-stat-group-disabled')?.textContent).toBe('停用');
    expect(disabledHeader.textContent).toContain('2 條');
    expect(
      disabledHeader.querySelector('[data-test="preview-overlay-stat-group"]')?.textContent?.trim(),
    ).toBe('加到目前搜尋');

    expect(countCard.dataset.disabled).toBeUndefined();
    expect(countCard.querySelector('.preview-stat-group-header')?.textContent).toContain('≥ 2');
  });

  it('混合詞綴拆成同一列內的多行，不顯示 ||||| 分隔符', () => {
    const container = render({});
    const firstRow = container.querySelector('.preview-stat-group .preview-stat-row')!;
    expect(Array.from(firstRow.querySelectorAll('.stat-line')).map((l) => l.textContent)).toEqual([
      '增加 #% 物理傷害',
      '+# 命中值',
    ]);
    expect(container.textContent).not.toContain('|||||');
  });

  it('canOpenSearch 開啟時顯示前往搜尋與新分頁開啟按鈕，預設不顯示', () => {
    expect(render({}).querySelector('.preview-search-row')).toBeNull();
    app?.unmount();

    const modes: Array<'current' | 'new-tab'> = [];
    const container = render({
      canOpenSearch: true,
      onOpenSearch: (mode: 'current' | 'new-tab') => modes.push(mode),
    });
    expect(container.querySelector('.preview-search-row')).not.toBeNull();
    (container.querySelector('[data-test="preview-open-current"]') as HTMLButtonElement).click();
    (container.querySelector('[data-test="preview-open-new-tab"]') as HTMLButtonElement).click();
    expect(modes).toEqual(['current', 'new-tab']);
  });

  it('canTune 與 canOverwrite 啟用時可切換詞綴、改數值、顯示還原與覆蓋回書籤按鈕', () => {
    const events: string[] = [];
    const container = render({
      canOpenSearch: true,
      canTune: true,
      canOverwrite: true,
      isModified: true,
      onSetStatGroupDisabled: (g: number, d: boolean) => events.push(`g:${g}:${d}`),
      onSetStatGroupBound: (g: number, b: string, v: number | null) =>
        events.push(`gb:${g}:${b}:${v}`),
      onSetStatFilterDisabled: (g: number, f: number, d: boolean) =>
        events.push(`f:${g}:${f}:${d}`),
      onSetStatFilterBound: (g: number, f: number, b: string, v: number | null) =>
        events.push(`fb:${g}:${f}:${b}:${v}`),
      onResetTune: () => events.push('reset'),
      onOverwriteBookmark: () => events.push('overwrite'),
    });

    (
      container.querySelector('[data-test="preview-overwrite-bookmark"]') as HTMLButtonElement
    ).click();
    (container.querySelector('[data-test="preview-reset-tune"]') as HTMLButtonElement).click();

    const groupToggles = container.querySelectorAll<HTMLElement>(
      '[data-test="preview-stat-group-toggle"]',
    );
    expect(groupToggles).toHaveLength(2);
    groupToggles[0].click();

    const groupMin = container.querySelector<HTMLInputElement>(
      '[data-test="preview-stat-group-min"]',
    )!;
    groupMin.value = '3';
    groupMin.dispatchEvent(new Event('change'));

    const statToggles = container.querySelectorAll<HTMLElement>('[data-stat-toggle]');
    expect(statToggles[0].hasAttribute('disabled')).toBe(true);
    statToggles[2].click();

    const statMins = container.querySelectorAll<HTMLInputElement>(
      '[data-stat-bound][data-bound="min"]',
    );
    statMins[1].value = '50';
    statMins[1].dispatchEvent(new Event('change'));

    // 最大／最小 input 之間不顯示波浪號 ~
    const groupHeaderTildes = Array.from(
      container.querySelectorAll('.preview-stat-group-header span'),
    ).filter((el) => el.textContent?.trim() === '~');
    const statRowTildes = Array.from(container.querySelectorAll('.preview-stat-row span')).filter(
      (el) => el.textContent?.trim() === '~',
    );
    expect(groupHeaderTildes).toHaveLength(0);
    expect(statRowTildes).toHaveLength(0);

    expect(events).toEqual([
      'overwrite',
      'reset',
      'g:0:false',
      'gb:1:min:3',
      'f:1:0:true',
      'fb:0:1:min:50',
    ]);
  });

  it('canTune 時同一個代碼有多種前綴的詞綴可從選單切換網域；不可微調時維持一般標籤', async () => {
    setTradeLabelTestData({
      version: 'poe2',
      officialStats: {
        en: {
          stats: {
            'explicit.stat_int': '+# to Intelligence',
            'fractured.stat_int': '+# to Intelligence',
            'desecrated.stat_int': '+# to Intelligence',
            'explicit.stat_hybrid': '#% increased Physical Damage',
          },
        },
      },
    });
    try {
      const picked: unknown[][] = [];
      const container = render({
        canTune: true,
        onSetStatFilterDomain: (...args: unknown[]) => picked.push(args),
      });
      document.body.appendChild(container);
      const menus = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[data-stat-domain-trigger]'),
      );
      // 第一組的混合詞綴只有一種前綴；兩個 stat_int 列可切換
      expect(menus).toHaveLength(2);
      expect(menus[0].dataset.statDomain).toBe('explicit');
      // 群組停用時選單也停用
      expect(menus[0].disabled).toBe(true);
      expect(menus[1].disabled).toBe(false);

      menus[1].dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
      );
      menus[1].click();
      await flushPromises();
      const options = Array.from(
        document.body.querySelectorAll<HTMLElement>('[data-stat-domain-option]'),
      );
      expect(options.map((option) => option.dataset.statDomain)).toEqual([
        'explicit',
        'fractured',
        'desecrated',
      ]);
      options[1].click();
      await nextTick();
      expect(picked).toEqual([[1, 0, 'fractured', ['explicit', 'fractured', 'desecrated']]]);
      container.remove();

      app?.unmount();
      const readOnly = render({ canTune: false });
      expect(readOnly.querySelector('[data-stat-domain-trigger]')).toBeNull();
    } finally {
      resetTradeLabelsForTests();
    }
  });

  it('canTune 時群組類別是下拉選單，選擇後送出新類別；不可微調時只顯示文字', async () => {
    const picked: unknown[][] = [];
    const container = render({
      canTune: true,
      onSetStatGroupType: (...args: unknown[]) => picked.push(args),
    });
    document.body.appendChild(container);
    const triggers = Array.from(
      container.querySelectorAll<HTMLElement>('[data-test="preview-stat-group-type"]'),
    );
    expect(triggers.map((trigger) => trigger.textContent?.trim())).toEqual([
      '且 (AND)',
      '計數 (COUNT)',
    ]);
    triggers[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    triggers[1].click();
    await flushPromises();
    const items = Array.from(
      document.body.querySelectorAll<HTMLElement>('[data-slot="select-item"]'),
    );
    expect(items.map((item) => item.getAttribute('data-value'))).toEqual([
      'and',
      'not',
      'if',
      'count',
      'weight',
      'weight2',
    ]);
    await pickRekaSelectItem('weight');
    expect(picked[0]).toEqual([1, 'weight']);
    container.remove();

    app?.unmount();
    const readOnly = render({ canTune: false });
    expect(readOnly.querySelector('[data-test="preview-stat-group-type"]')).toBeNull();
    expect(readOnly.querySelector('.preview-stat-group-type')?.textContent?.trim()).toBe(
      '且 (AND)',
    );
  });

  it('依官方詞綴網域顯示對應標籤徽章與共用色票，explicit 不顯示標籤', () => {
    setMockDictionaries('poe2', {
      'explicit.stat_int': [{ displayTemplate: '+# 智慧' }],
      'fractured.stat_life': [{ displayTemplate: '+# 最大生命' }],
      'desecrated.stat_res': [{ displayTemplate: '+#% 火焰抗性' }],
      'pseudo.pseudo_res': [{ displayTemplate: '+#% 總抗性' }],
    });
    const domainData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe2',
      meta: { suggestedName: 'domain-test', stats: [], filters: [] },
      criteria: {
        statGroups: [
          {
            type: 'and',
            filters: [
              { id: 'explicit.stat_int' },
              { id: 'fractured.stat_life' },
              { id: 'desecrated.stat_res' },
              { id: 'pseudo.pseudo_res' },
            ],
          },
        ],
        fields: [],
        sectionDisabled: {},
      },
    };
    const container = render({ previewData: domainData });
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.preview-stat-row'));
    expect(rows).toHaveLength(4);

    // explicit 不顯示標籤且維持 text-foreground
    expect(rows[0].dataset.statDomain).toBe('explicit');
    expect(rows[0].querySelector('.stat-domain-badge')).toBeNull();
    expect(rows[0].querySelector('.stat-name')?.className).toContain('text-foreground');

    // fractured / desecrated / pseudo 皆顯示官方標籤與共用 --pxd-stat-* 色票
    expect(rows[1].querySelector('.stat-domain-badge')?.textContent?.trim()).toBe('破裂');
    expect(rows[1].style.getPropertyValue('--pxd-stat-color')).toBe('var(--pxd-stat-fractured)');
    expect(rows[1].querySelector('.stat-name')?.className).toContain('pxd-stat-domain-text');

    expect(rows[2].querySelector('.stat-domain-badge')?.textContent?.trim()).toBe('褻瀆');
    expect(rows[2].style.getPropertyValue('--pxd-stat-color')).toBe('var(--pxd-stat-desecrated)');

    expect(rows[3].querySelector('.stat-domain-badge')?.textContent?.trim()).toBe('偽屬性');
    expect(rows[3].style.getPropertyValue('--pxd-stat-color')).toBe('var(--pxd-stat-pseudo)');
  });

  it('微調導致 previewData 更新但 resetKey 未變時保留區段摺疊狀態，且未指定 status 仍可於 canTune 模式顯示狀態選單', async () => {
    const { h, nextTick, ref } = await import('vue');
    const baseData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe2',
      meta: { suggestedName: 'keep-collapse', stats: [], filters: [] },
      criteria: {
        statGroups: [{ type: 'and', filters: [{ id: 'explicit.stat_int' }] }],
        fields: [],
        sectionDisabled: {},
      },
    };
    const resetKeyRef = ref<TradeSearchPreviewData>(baseData);
    const previewRef = ref<TradeSearchPreviewData>(baseData);
    const container = document.createElement('div');
    app = createApp({
      setup: () => () =>
        h(TradeSearchPreviewContent, {
          previewData: previewRef.value,
          resetKey: resetKeyRef.value,
          canTune: true,
        }),
    });
    app.mount(container);

    // 即使原始 criteria 沒有 status，canTune 時仍顯示未指定的狀態選擇列
    expect(
      container.querySelector('[data-test="preview-status-select"]')?.textContent?.trim(),
    ).toBe('未指定');

    // 先摺疊詞綴區段
    const toggleBtn = container.querySelector<HTMLButtonElement>('.preview-section-toggle')!;
    toggleBtn.click();
    await nextTick();
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // 模擬微調後傳入新 previewData 物件，但 resetKey（原始預覽）未變
    previewRef.value = {
      ...baseData,
      criteria: {
        status: 'available',
        statGroups: [{ type: 'and', filters: [{ id: 'explicit.stat_int', value: { min: 10 } }] }],
        fields: [],
        sectionDisabled: {},
      },
    };
    await nextTick();
    expect(container.querySelector('.preview-section-toggle')?.getAttribute('aria-expanded')).toBe(
      'false',
    );

    // 切換到新的 resetKey（新預覽目標）時恢復全部展開
    const nextData: TradeSearchPreviewData = {
      ...baseData,
      meta: { suggestedName: 'other', stats: [], filters: [] },
    };
    resetKeyRef.value = nextData;
    previewRef.value = nextData;
    await nextTick();
    expect(container.querySelector('.preview-section-toggle')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
  });

  it('單一詞綴群組且無其他條件時，隱藏區段與群組內重複的疊加鈕，只留工具列的全部疊加', () => {
    const singleGroupData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe2',
      meta: { suggestedName: 'single', stats: [], filters: [] },
      criteria: {
        statGroups: [{ type: 'and', filters: [{ id: 'explicit.stat_int' }] }],
        fields: [],
        sectionDisabled: {},
      },
    };
    const container = render({ previewData: singleGroupData, canOverlay: true });
    expect(container.querySelector('[data-test="preview-overlay-all"]')).not.toBeNull();
    expect(container.querySelector('[data-test="preview-overlay-stats"]')).toBeNull();
    expect(container.querySelector('[data-test="preview-overlay-stat-group"]')).toBeNull();
    expect(container.querySelector('.preview-toggle-all')).toBeNull();
  });

  it('數值輸入在 input 當下即同步送出，清空時送出 null', () => {
    const events: Array<[number, number, string, number | null]> = [];
    const container = render({
      canTune: true,
      onSetStatFilterBound: (g: number, f: number, b: string, v: number | null) =>
        events.push([g, f, b, v]),
    });
    const minInput = container.querySelectorAll<HTMLInputElement>(
      '[data-stat-bound][data-bound="min"]',
    )[1];
    minInput.value = '42';
    minInput.dispatchEvent(new Event('input'));
    minInput.value = '';
    minInput.dispatchEvent(new Event('input'));
    expect(events).toEqual([
      [0, 1, 'min', 42],
      [0, 1, 'min', null],
    ]);
  });

  it('加權總和（weight / weight2）群組在可微調模式顯示權重輸入格並送出 weight，唯讀模式顯示權重文字', () => {
    const weightedData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe2',
      meta: { suggestedName: 'weighted', stats: [], filters: [] },
      criteria: {
        statGroups: [
          {
            type: 'weight',
            value: { min: 4 },
            filters: [{ id: 'explicit.stat_int', value: { weight: 1, min: 2, max: 3 } }],
          },
          {
            type: 'weight2',
            filters: [{ id: 'explicit.stat_int', value: { weight: 1.5 } }],
          },
          {
            type: 'and',
            filters: [{ id: 'explicit.stat_int', value: { weight: 9, min: 10 } }],
          },
        ],
        fields: [],
        sectionDisabled: {},
      },
    };

    const events: Array<[number, number, string, number | null]> = [];
    const container = render({
      previewData: weightedData,
      canTune: true,
      onSetStatFilterBound: (g: number, f: number, b: string, v: number | null) =>
        events.push([g, f, b, v]),
    });

    const cards = container.querySelectorAll<HTMLElement>('.preview-stat-group');
    // weight 與 weight2 的詞綴列各有 weight / min / max 三格，且 weight 在最前面
    const weightInputs = Array.from(
      cards[0].querySelectorAll<HTMLInputElement>('[data-stat-bound]'),
    );
    expect(weightInputs.map((el) => el.dataset.bound)).toEqual(['weight', 'min', 'max']);
    expect(weightInputs.map((el) => el.value)).toEqual(['1', '2', '3']);

    const weight2Inputs = Array.from(
      cards[1].querySelectorAll<HTMLInputElement>('[data-stat-bound]'),
    );
    expect(weight2Inputs.map((el) => el.dataset.bound)).toEqual(['weight', 'min', 'max']);
    expect(weight2Inputs[0].value).toBe('1.5');

    // 一般 and 群組不顯示 weight 輸入格
    const andInputs = Array.from(cards[2].querySelectorAll<HTMLInputElement>('[data-stat-bound]'));
    expect(andInputs.map((el) => el.dataset.bound)).toEqual(['min', 'max']);

    // 編輯與清空 weight 會即時送出 set-stat-filter-bound('weight')
    weightInputs[0].value = '2.5';
    weightInputs[0].dispatchEvent(new Event('input'));
    weightInputs[0].value = '';
    weightInputs[0].dispatchEvent(new Event('input'));
    expect(events).toEqual([
      [0, 0, 'weight', 2.5],
      [0, 0, 'weight', null],
    ]);

    app?.unmount();
    // 唯讀模式顯示權重文字，非加權群組不洩漏殘留 weight
    const readOnly = render({ previewData: weightedData, canTune: false });
    const ranges = Array.from(readOnly.querySelectorAll('.preview-stat-row .stat-range')).map(
      (el) => el.textContent?.trim(),
    );
    expect(ranges).toEqual(['權重 1 · 2 ~ 3', '權重 1.5', '≥ 10']);
  });

  it('插槽與連線篩選以帶色圓點顯示 R/G/B/W 數字並保留總數範圍，賣家帳號顯示 input 文字', () => {
    const socketData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe1',
      meta: {
        suggestedName: 'sockets',
        stats: [],
        filters: [
          {
            sectionKey: 'socket_filters',
            fieldKey: 'sockets',
            value: { r: 2, g: 3, b: 4, w: 5, a: null, d: null, min: null, max: 7 },
          },
          {
            sectionKey: 'socket_filters',
            fieldKey: 'links',
            value: { min: 6 },
          },
          {
            sectionKey: 'trade_filters',
            fieldKey: 'account',
            value: { input: 'ExileTrader#1234' },
          },
        ],
      },
      criteria: {
        statGroups: [],
        fields: [],
        sectionDisabled: {},
      },
    };

    const container = render({ previewData: socketData });
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.preview-filter-row'));
    expect(rows).toHaveLength(3);

    // 第一列：sockets 含 4 色圓點徽章與總數上限
    const badges = Array.from(rows[0].querySelectorAll<HTMLElement>('.preview-socket-badge'));
    expect(
      badges.map((el) => ({
        color: el.dataset.socketColor,
        text: el.textContent?.trim(),
        title: el.getAttribute('title'),
      })),
    ).toEqual([
      { color: 'r', text: '2', title: '紅 2' },
      { color: 'g', text: '3', title: '綠 3' },
      { color: 'b', text: '4', title: '藍 4' },
      { color: 'w', text: '5', title: '白 5' },
    ]);
    expect(rows[0].querySelector('.preview-socket-range')?.textContent?.trim()).toBe('≤ 7');

    // 第二列：只有 min 的 links 維持純範圍文字
    expect(rows[1].querySelector('.preview-socket-badge')).toBeNull();
    expect(rows[1].querySelector('.filter-val')?.textContent?.trim()).toBe('≥ 6');

    // 第三列：account input 正確顯示帳號字串
    expect(rows[2].querySelector('.filter-val')?.textContent?.trim()).toBe('ExileTrader#1234');

    // 空字串 min/max 不產生 " ~ 7"，且非 socket_filters 欄位不誤渲染為插槽徽章
    app?.unmount();
    const edgeData: TradeSearchPreviewData = {
      loading: false,
      gameVersion: 'poe1',
      meta: {
        suggestedName: 'edge',
        stats: [{ id: 'explicit.stat_int', weight: null as unknown as number, min: 10 }],
        filters: [
          {
            sectionKey: 'socket_filters',
            fieldKey: 'sockets',
            value: { r: 2, min: '', max: 7 },
          },
          {
            sectionKey: 'trade_filters',
            fieldKey: 'account',
            value: { r: 9, input: 'Exile#1' },
          },
        ],
      },
    };
    const edgeContainer = render({ previewData: edgeData });
    const edgeRows = Array.from(edgeContainer.querySelectorAll<HTMLElement>('.preview-filter-row'));
    expect(edgeRows[0].querySelector('.preview-socket-range')?.textContent?.trim()).toBe('≤ 7');
    expect(edgeRows[1].querySelector('.preview-socket-badge')).toBeNull();
    expect(edgeRows[1].querySelector('.filter-val')?.textContent?.trim()).toBe('Exile#1');
    // 攤平舊版詞綴遇到 weight: null 不應輸出「權重 null」
    expect(edgeContainer.querySelector('.preview-stat-row .stat-range')?.textContent?.trim()).toBe(
      '≥ 10',
    );
  });
});
