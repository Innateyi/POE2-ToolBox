// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installLocaleContextBridge,
  parseOfficialGettextCatalog,
  resolveOfficialCatalogUrl,
} from '@/utils/market-translation-locale-context';
import { startMarketTranslationPage } from '@/utils/market-translation-page';
import { MARKET_MESSAGE_SOURCE } from '@/utils/market-translation-protocol';

function createFakeLocaleContext() {
  const originalTranslate = vi.fn(
    (
      msgid: string,
      pluralOrParams?: string | Record<string, unknown>,
      count?: number,
      params?: Record<string, unknown>,
    ) => {
      if (!msgid) throw new Error('Missing arguments for translate function');
      let text = msgid;
      if (count !== undefined && count !== 1) {
        if (typeof pluralOrParams !== 'string') throw new Error('Invalid plural');
        text = pluralOrParams;
      }
      const p =
        params ?? (typeof pluralOrParams === 'object' && pluralOrParams ? pluralOrParams : null);
      return p
        ? text.replace(/\{([^}]+)\}/g, (m, k: string) =>
            typeof p[k] === 'string' ? (p[k] as string) : m,
          )
        : text;
    },
  );
  const originalAddSource = vi.fn(async (..._sources: unknown[]) => {});
  return {
    originalTranslate,
    originalAddSource,
    ctx: {
      createTranslate(_ctx?: string | null) {
        return originalTranslate;
      },
      addTranslationSource(...sources: unknown[]) {
        return originalAddSource(...sources);
      },
    },
  };
}

afterEach(() => {
  delete (window as any).localeContext;
  document.head.innerHTML = '';
});

describe('parseOfficialGettextCatalog', () => {
  it('解析 gettext 格式（含 msgid_plural 複數條目）並略過標頭空鍵與未翻譯條目', () => {
    const parsed = parseOfficialGettextCatalog({
      translations: {
        '': {
          '': { msgstr: ['Project-Id-Version: poe'] },
          min: { msgstr: ['最小'] },
          'Searching...': { msgstr: ['Searching...'] },
          Empty: { msgstr: [''] },
          '1 match': {
            msgid_plural: '{COUNT} matches',
            msgstr: ['1 個符合', '{COUNT} 個符合'],
          },
          '1 item': {
            msgid_plural: '{COUNT} items',
            msgstr: ['{COUNT} 件物品'],
          },
        },
        trade: {
          Clear: { msgstr: ['清除'] },
        },
      },
    });
    expect(parsed).toEqual({
      '': {
        min: '最小',
        '1 match': '1 個符合',
        '{COUNT} matches': '{COUNT} 個符合',
        '1 item': '{COUNT} 件物品',
        '{COUNT} items': '{COUNT} 件物品',
      },
      trade: { Clear: '清除' },
    });
  });

  it('形狀不符時安全回傳空物件', () => {
    expect(parseOfficialGettextCatalog(null)).toEqual({});
    expect(parseOfficialGettextCatalog({ translations: 'bad' })).toEqual({});
  });
});

describe('resolveOfficialCatalogUrl', () => {
  it('以頁面 /dist/js/*.js 的 CDN origin 解析相對路徑並阻擋非 poecdn 外站', () => {
    const fakeWin = {
      location: { href: 'https://www.pathofexile.com/trade2/search/poe2/Standard' },
      document: {
        querySelectorAll: () => [
          { getAttribute: () => 'https://web.poecdn.com/dist/js/trade.CPfPQyimLSbK.js' },
        ],
      },
    } as unknown as Window;

    expect(resolveOfficialCatalogUrl('/dist/zh_TW.d31cdb0d25c0.json', fakeWin)).toBe(
      'https://web.poecdn.com/dist/zh_TW.d31cdb0d25c0.json',
    );
    expect(resolveOfficialCatalogUrl('https://evil.example/zh_TW.json', fakeWin)).toBeNull();
    expect(resolveOfficialCatalogUrl('http://web.poecdn.com/dist/zh_TW.json', fakeWin)).toBeNull();
  });
});

describe('installLocaleContextBridge', () => {
  it('攔截後續賦值的 window.localeContext，翻譯單複數與參數插值並保留原函式退回', () => {
    const bridge = installLocaleContextBridge(window, { fetchFn: vi.fn() });
    const { ctx, originalTranslate } = createFakeLocaleContext();

    (window as any).localeContext = ctx;
    const t = ctx.createTranslate();

    // 收到 UI 字典前退回原函式
    expect(t('min')).toBe('min');
    expect(originalTranslate).toHaveBeenCalledTimes(1);

    bridge.setUi(
      {
        min: '最小',
        max: '最大',
        'Showing 1 result': '顯示 1 筆結果',
        'Showing {i} results': '顯示 {i} 筆結果',
      },
      'zh-TW',
    );

    expect(t('min')).toBe('最小');
    expect(t('max')).toBe('最大');
    expect(t('Showing 1 result', 'Showing {i} results', 1, { i: '1' })).toBe('顯示 1 筆結果');
    expect(t('Showing 1 result', 'Showing {i} results', 12, { i: '12' })).toBe('顯示 12 筆結果');
    expect(t('Showing {i} results', { i: 5 })).toBe('顯示 5 筆結果');
    // 缺鍵時退回原函式
    expect(t('Untranslated Key')).toBe('Untranslated Key');

    // 無效參數交給原函式維持原本錯誤行為
    expect(() => t('')).toThrow('Missing arguments');

    // 缺複數鍵時不可誤退回不含插值的單數譯文
    expect(t('Showing 1 result', 'Showing {i} unseen plural', 5, { i: '5' })).toBe(
      'Showing 5 unseen plural',
    );

    bridge.dispose();
    // dispose 後還原原始 createTranslate，且既有閉包立即退回原函式
    expect(ctx.createTranslate()).toBe(originalTranslate);
    expect(t('min')).toBe('min');
    expect(bridge.getMergedUi()).toEqual({});
  });

  it('包住 addTranslationSource：依目標語系抓官方 CDN JSON 補齊缺字並觸發更新回呼', async () => {
    const catalogJson = {
      translations: {
        '': {
          min: { msgstr: ['CDN 最小（不應覆蓋 activeUi）'] },
          History: { msgstr: ['歷史訊息'] },
          'Merchant History': { msgstr: ['商人歷史紀錄'] },
          '(1 match)': {
            msgid_plural: '({COUNT} matches)',
            msgstr: ['（1 個符合項目）', '（{COUNT} 個符合項目）'],
          },
        },
        trade: {
          Special: { msgstr: ['市集專用'] },
          History: { msgstr: ['具名 context 不應汙染 getMergedUi'] },
        },
      },
    };
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify(catalogJson), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const onCatalogUpdated = vi.fn();
    const bridge = installLocaleContextBridge(window, { fetchFn, onCatalogUpdated });
    const { ctx } = createFakeLocaleContext();

    (window as any).localeContext = ctx;
    // 在 locale 送達前先註冊來源（模擬官網啟動早於 isolated world）
    await ctx.addTranslationSource({
      zh_TW: '/dist/zh_TW.abc123.json',
      zh_CN: '/dist/zh_CN.def456.json',
    });
    expect(fetchFn).not.toHaveBeenCalled();

    bridge.setUi({ min: '最小' }, 'zh-TW');
    await vi.waitFor(() => {
      expect(onCatalogUpdated).toHaveBeenCalledTimes(1);
    });

    expect(fetchFn).toHaveBeenCalledWith('https://web.poecdn.com/dist/zh_TW.abc123.json');
    const tDefault = ctx.createTranslate();
    const tTrade = ctx.createTranslate('trade');
    expect(tDefault('min')).toBe('最小');
    expect(tDefault('History')).toBe('歷史訊息');
    expect(tDefault('(1 match)', '({COUNT} matches)', 3, { COUNT: '3' })).toBe('（3 個符合項目）');
    expect(tTrade('Special')).toBe('市集專用');
    expect(tTrade('History')).toBe('具名 context 不應汙染 getMergedUi');
    // getMergedUi 只合併預設 context "" 且由 activeUi 優先，不混入具名 context
    expect(bridge.getMergedUi()).toEqual({
      min: '最小',
      History: '歷史訊息',
      'Merchant History': '商人歷史紀錄',
      '(1 match)': '（1 個符合項目）',
      '({COUNT} matches)': '（{COUNT} 個符合項目）',
    });

    // 同一個 URL 不重複抓取
    await ctx.addTranslationSource({ zh_TW: '/dist/zh_TW.abc123.json' });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // disable 後清空已抓取的 CDN 目錄與 getMergedUi
    bridge.disable();
    expect(bridge.getMergedUi()).toEqual({});
    expect(tDefault('History')).toBe('History');

    bridge.dispose();
  });

  it('disable 後不攔截翻譯且不抓取官方 CDN JSON', async () => {
    const fetchFn = vi.fn();
    const bridge = installLocaleContextBridge(window, { fetchFn });
    const { ctx } = createFakeLocaleContext();
    (window as any).localeContext = ctx;
    const t = ctx.createTranslate();

    bridge.disable();
    await ctx.addTranslationSource({ zh_TW: '/dist/zh_TW.abc123.json' });
    bridge.setUi({ min: '最小' }, 'zh-TW');

    expect(fetchFn).not.toHaveBeenCalled();
    expect(t('min')).toBe('min');

    bridge.dispose();
  });

  it('也支援橋接安裝前就已存在的 window.localeContext，以及 zh-CN 語系鍵', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            translations: { '': { History: { msgstr: ['历史记录'] } } },
          }),
        ),
    );
    const { ctx } = createFakeLocaleContext();
    (window as any).localeContext = ctx;

    const bridge = installLocaleContextBridge(window, { fetchFn });
    bridge.setUi({ min: '最小值' }, 'zh-CN');
    await ctx.addTranslationSource({ zh_CN: '/dist/zh_CN.16f3b999804d.json' });

    await vi.waitFor(() => {
      expect(ctx.createTranslate()('History')).toBe('历史记录');
    });
    expect(fetchFn).toHaveBeenCalledWith('https://web.poecdn.com/dist/zh_CN.16f3b999804d.json');
    expect(ctx.createTranslate()('min')).toBe('最小值');

    bridge.dispose();
  });

  it('startMarketTranslationPage 補齊 /data/stats 缺漏的詞綴分類鍵（如 augment / desecrated），但不覆蓋既有短譯文（如 crafted）', async () => {
    const originalFetch = window.fetch;
    const statsPayload = {
      result: [
        {
          id: 'crafted',
          label: 'Crafted',
          entries: [{ id: 'crafted.stat_1', text: 'Test', type: 'crafted' }],
        },
        {
          id: 'rune',
          label: 'Augment',
          entries: [{ id: 'rune.stat_1', text: 'Adds # to # Chaos damage', type: 'augment' }],
        },
        {
          id: 'desecrated',
          label: 'Desecrated',
          entries: [{ id: 'desecrated.stat_1', text: 'Test', type: 'desecrated' }],
        },
      ],
    };
    (window as any).fetch = vi.fn(async () => new Response(JSON.stringify(statsPayload)));
    const postSpy = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { ctx } = createFakeLocaleContext();
    (window as any).localeContext = ctx;

    const stop = startMarketTranslationPage(window, { timeoutMs: 1500 });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          source: MARKET_MESSAGE_SOURCE,
          type: 'payload',
          payload: {
            locale: 'zh-TW',
            bilingual: false,
            ui: { crafted: '工藝' },
            data: {
              stats: {
                labels: { crafted: '已工藝', rune: '增幅', desecrated: '褻瀆' },
                stats: { 'rune.stat_1': '附加#至#混沌傷害' },
                options: {},
              },
            },
          },
        },
        source: window,
      }),
    );

    const t = ctx.createTranslate();
    // 既有 ui 短譯文不被 stats.labels 蓋掉；缺鍵 desecrated 已在 payload 階段補齊
    expect(t('crafted')).toBe('工藝');
    expect(t('desecrated')).toBe('褻瀆');

    // /api/trade2/data/stats 回傳後進一步補上 entry.type / group.label 的 augment
    await window.fetch('/api/trade2/data/stats');
    expect(t('augment')).toBe('增幅');
    expect(t('crafted')).toBe('工藝');

    stop();
    postSpy.mockRestore();
    window.fetch = originalFetch;
  });
});
