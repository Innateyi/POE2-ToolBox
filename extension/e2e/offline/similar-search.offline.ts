import type { Page } from '@playwright/test';
import { test, expect, POE1_FETCH, TRADE1_SEARCH_URL } from './fixtures';

/**
 * 找相似（ADR-0020）：結果列的「相似」按鈕開面板 → 開始 → 每一批結果變成官方 store 的合成 search，
 * 在官方結果區顯示並加上 Similarity 標章；回到我的搜尋或按官方搜尋時移除合成 search。
 * 回放的 search 每次都回同樣 5 筆：嚴格搜尋不足 10 筆，但只有一條詞綴、地板價條件跟嚴格一樣，不再重搜。
 */

const SIMILAR_PREFIX = 'poexd_similar_';

function storeLocalIds(page: Page): Promise<{ ids: string[]; active: string | null }> {
  return page.evaluate(() => {
    const store = (document.querySelector('#trade') as any).__vue_app__.config.globalProperties
      .$store;
    return {
      ids: store.state.transient.searches.map((search: { localId: string }) => search.localId),
      active: store.state.transient.search.active?.localId ?? null,
    };
  });
}

async function openPanel(page: Page) {
  const row = page.locator('.results .row[data-id]').first();
  await expect(page.locator('.results .row[data-id]')).toHaveCount(POE1_FETCH.result.length);
  await row.hover();
  await row.locator('.poexd-similar-btn').click();
  const panel = page.locator('[data-similar-panel]');
  await expect(panel).toBeVisible();
  return panel;
}

test.describe('找相似', () => {
  test('從結果列開始找相似，批次顯示在官方結果區並可回到我的搜尋', async ({
    page,
    pageErrors,
    network,
  }) => {
    const searches: unknown[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/trade/search/')) {
        searches.push(request.postDataJSON());
      }
    });
    await page.goto(TRADE1_SEARCH_URL);
    const panel = await openPanel(page);
    await expect(panel.locator('[data-similar-stat]').first()).toBeVisible();
    const officialSearches = searches.length;

    await panel.locator('[data-similar-start]').click();
    await expect(panel).toHaveAttribute('data-phase', 'done');
    expect(searches.length - officialSearches).toBe(1);
    await expect(panel.locator('[data-similar-summary]')).toBeVisible();
    await expect(panel.locator('[data-similar-draft]')).toHaveCount(0);
    await panel.locator('[data-similar-edit]').click();
    await expect(panel.locator('[data-similar-draft]')).toBeVisible();
    await panel.locator('[data-similar-collapse]').click();
    await expect(panel.locator('[data-similar-draft]')).toHaveCount(0);
    await expect(panel.locator('[data-similar-tab]')).toHaveText([
      /My search/,
      /By similarity/,
      /Strict/,
    ]);
    await expect(panel.locator('[data-similar-tab="similarity"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // 有匯率時預設性價比
    await expect(panel.locator('[data-similar-sort-mode="value"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await panel.locator('[data-similar-sort-mode="price"]').click();
    await expect(panel.locator('[data-similar-sort-mode="price"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('.results .row[data-id] .poexd-similar-badge')).toHaveCount(
      POE1_FETCH.result.length,
    );
    expect((await storeLocalIds(page)).active).toBe(`${SIMILAR_PREFIX}similarity`);

    // 單一批次可展開「條件明細」：每條帶入的詞綴在這一批跟設定比對
    await panel.locator('[data-similar-tab="strict"]').click();
    await panel.locator('[data-similar-batch-filters-toggle]').click();
    const filterRows = panel.locator('[data-similar-batch-filters] [data-batch-filter]');
    await expect(filterRows.first()).toBeVisible();
    await expect(filterRows.first()).toHaveAttribute('data-batch-filter-status', 'same');

    await panel.locator('[data-similar-tab="home"]').click();
    await expect(page.locator('.poexd-similar-badge')).toHaveCount(0);
    expect((await storeLocalIds(page)).active).toBe('search_1');
    await expect(page.locator('#poexd-result-similar-search-button-style')).toHaveCount(1);
    await expect(page.locator('#poexd-result-similar-search-marks-style')).toHaveCount(0);

    await panel.locator('[data-similar-back]').click();
    await expect(panel.locator('[data-similar-tab]')).toHaveCount(0);
    expect(await storeLocalIds(page)).toEqual({ ids: ['search_1'], active: 'search_1' });
    await expect(page.locator('.results .row[data-id]')).toHaveCount(POE1_FETCH.result.length);
    await expect(page.locator('#poexd-result-similar-search-button-style')).toHaveCount(1);

    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });

  test('不適用的物品（傳奇／未鑑定）不顯示相似按鈕', async ({ page, pageErrors, network }) => {
    const rare = POE1_FETCH.result[0];
    const unique = {
      ...POE1_FETCH.result[1],
      id: 'unique-ineligible-row',
      item: { ...POE1_FETCH.result[1].item, rarity: 'Unique', frameType: 3, frameTypeId: 'Unique' },
    };
    const unidentified = {
      ...POE1_FETCH.result[2],
      id: 'unidentified-ineligible-row',
      item: { ...POE1_FETCH.result[2].item, identified: false },
    };
    await page.route('**/api/trade/search/*', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          id: 'mixed-eligibility-search',
          result: [rare.id, unique.id, unidentified.id],
          total: 3,
        },
      });
    });
    await page.route('**/api/trade/fetch/*', async (route) => {
      await route.fulfill({ status: 200, json: { result: [rare, unique, unidentified] } });
    });

    await page.goto(TRADE1_SEARCH_URL);
    await expect(page.locator('.results .row[data-id]')).toHaveCount(3);
    await expect(page.locator(`.row[data-id="${rare.id}"] .poexd-similar-btn`)).toHaveCount(1);
    await expect(page.locator(`.row[data-id="${unique.id}"] .poexd-similar-btn`)).toHaveCount(0);
    await expect(page.locator(`.row[data-id="${unidentified.id}"] .poexd-similar-btn`)).toHaveCount(
      0,
    );
    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });

  test('PoE 1：自動 craft 探測成為獨立分頁，加工品顯示加工標章、craftable 詞綴與 Pareto 空心菱形', async ({
    page,
    pageErrors,
    network,
  }) => {
    const base = POE1_FETCH.result[0];
    const mod = (description: string, hash: string, tier: string) => ({
      description,
      domain: 'explicit',
      hash: `stat.explicit.${hash}`,
      mods: [{ name: tier, tier, magnitudes: [{ min: '1', max: '100' }] }],
    });
    const life = (value: number) => mod(`+${value} to maximum Life`, 'stat_3299347043', 'P1');
    const fire = (value: number, tier = 'S1') =>
      mod(`+${value}% to Fire Resistance`, 'stat_3372524247', tier);
    const listing = (id: string, name: string, explicitMods: unknown[], chaos: number) => ({
      id,
      item: { ...base.item, id, name, explicitMods },
      listing: { ...base.listing, price: { type: '~b/o', amount: chaos, currency: 'chaos' } },
    });
    // 來源：生命 85、火抗 30 → 容差門檻（68、24）都能由胸甲工藝台最高階保證值（71、29）補足
    const source = listing('craft-source', 'Source Shell', [life(85), fire(30)], 100);
    const direct = listing('craft-direct', 'Direct Shell', [life(85), fire(30)], 50);
    // craft 探測 1（拿掉生命）：沒有生命、前綴全空 → 工藝台補生命
    const openPrefix = listing('craft-open-prefix', 'Open Prefix Shell', [fire(30)], 5);
    // craft 探測 2（拿掉抗性）：火抗只有 10、後綴有空 → 工藝冰抗後達標，火抗那一行標記 craftable
    const openSuffix = listing(
      'craft-open-suffix',
      'Open Suffix Shell',
      [life(85), fire(10, 'S8')],
      8,
    );
    const items = new Map(
      [source, direct, openPrefix, openSuffix].map((entry) => [entry.id, entry]),
    );
    const searches: string[] = [];
    await page.route('**/api/trade/search/*', async (route) => {
      const body = route.request().postData() ?? '';
      searches.push(body);
      const result = body.includes('pseudo_number_of_empty_prefix_mods')
        ? [openPrefix.id]
        : body.includes('pseudo_number_of_empty_suffix_mods')
          ? [openSuffix.id]
          : [source.id, direct.id];
      await route.fulfill({
        status: 200,
        json: { id: `craft-e2e-${searches.length}`, result, total: result.length === 2 ? 12 : 1 },
      });
    });
    await page.route('**/api/trade/fetch/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const ids = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)).split(',');
      await route.fulfill({
        status: 200,
        json: { result: ids.flatMap((id) => (items.has(id) ? [items.get(id)] : [])) },
      });
    });

    await page.goto(TRADE1_SEARCH_URL);
    await expect(page.locator('.results .row[data-id]')).toHaveCount(2);
    const sourceRow = page.locator(`.results .row[data-id="${source.id}"]`);
    await sourceRow.hover();
    await sourceRow.locator('.poexd-similar-btn').click();
    const panel = page.locator('[data-similar-panel]');
    await expect(panel).toBeVisible();
    const officialSearches = searches.length;

    await panel.locator('[data-similar-start]').click();
    await expect(panel).toHaveAttribute('data-phase', 'done');
    // 嚴格搜尋 12 筆（≥ 10）：只再跑 2 個 craft 探測，共 3 次搜尋；探測限定未汙染、未鏡像
    const runSearches = searches.slice(officialSearches);
    expect(runSearches).toHaveLength(3);
    for (const body of runSearches.slice(1)) {
      expect(body).toContain('"corrupted":{"option":"false"}');
      expect(body).toContain('"mirrored":{"option":"false"}');
    }
    await expect(panel.locator('[data-similar-tab]')).toHaveText([
      /My search/,
      /By similarity/,
      /Strict/,
      /Craftable 1/,
      /Craftable 2/,
    ]);

    // 依相似度彙整：加工品的標章附加工標籤與 Craft Plan 提示，直接可用的不附
    const badgeOf = (id: string) => page.locator(`.row[data-id="${id}"] .poexd-similar-badge`);
    await expect(page.locator('.results .row[data-id] .poexd-similar-badge')).toHaveCount(4);
    await expect(badgeOf(openPrefix.id)).toHaveText(/· Bench$/);
    await expect(badgeOf(openPrefix.id)).toHaveAttribute(
      'title',
      /Craft Plan[\s\S]*Crafting Bench/,
    );
    await expect(badgeOf(direct.id)).not.toHaveAttribute('data-craft', 'true');
    await expect(
      page
        .locator(`.row[data-id="${openSuffix.id}"] [data-field="stat.explicit.stat_3372524247"]`)
        .locator('..'),
    ).toHaveAttribute('data-poexd-similar-mark', 'craftable');

    // Pareto：直接可用為實心圓、加工品為空心菱形；點菱形定位到官方結果列
    const pareto = panel.locator('[data-similar-pareto]');
    await expect(pareto.locator('[data-pareto-shape="diamond"]')).toHaveCount(2);
    await expect(pareto.locator('[data-pareto-shape="circle"]')).toHaveCount(2);
    await pareto.locator(`[data-pareto-point="${openPrefix.id}"]`).click();
    await expect(page.locator(`.row[data-id="${openPrefix.id}"]`)).toHaveClass(
      /poexd-similar-locate/,
    );

    // 切到 craft 分頁：只顯示該探測的半成品，標章同樣附加工標籤
    await panel.locator('[data-similar-tab="craft-1"]').click();
    await expect(page.locator('.results .row[data-id]')).toHaveCount(1);
    await expect(badgeOf(openPrefix.id)).toHaveText(/· Bench$/);
    await expect(panel.locator('[data-similar-batch-criteria]')).toContainText(
      'Open/crafted prefix',
    );

    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });

  test('按官方搜尋時移除找相似的合成 search，留下官方的新搜尋', async ({ page, pageErrors }) => {
    await page.goto(TRADE1_SEARCH_URL);
    const panel = await openPanel(page);
    await panel.locator('[data-similar-start]').click();
    await expect(panel).toHaveAttribute('data-phase', 'done');

    await page.evaluate(() => (window as any).e2eSearch());
    await expect(panel.locator('[data-similar-status]')).toHaveText(/new search/);
    await expect
      .poll(async () => (await storeLocalIds(page)).ids.some((id) => id.startsWith(SIMILAR_PREFIX)))
      .toBe(false);
    expect((await storeLocalIds(page)).active).toBe('search_2');

    await panel.locator('[data-similar-close]').click();
    await expect(panel).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
