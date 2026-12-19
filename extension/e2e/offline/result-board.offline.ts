import { test, expect, POE2_FETCH, POE2_NINJA_OVERVIEW, TRADE2_RESULTS_URL } from './fixtures';

/**
 * 搜尋結果看板（GLOSSARY.md「Result Board」）：彙整這次搜尋已取得的結果，可排序、依賣家檢視，
 * 點結果會定位到官方結果列。用 PoE2 的錄音：有 regal、崇高石與混沌石標價（換算後排序才有差別），
 * 也有同一個賣家的多筆刊登（賣家檢視才有分組）。
 */

test.describe('搜尋結果看板', () => {
  test('結果數旁可直接二次篩選與依賣家數量過濾官方結果，並與側邊欄看板同步', async ({
    page,
    pageErrors,
    network,
  }) => {
    await page.goto(TRADE2_RESULTS_URL);
    const officialRows = page.locator('.results .resultset .row[data-id]');
    await expect(officialRows).toHaveCount(POE2_FETCH.result.length);

    // 計算同賣家多件刊登數，驗證結果數旁的賣家數量按鈕可直接隱藏不符條件的官方結果列
    const sellerCounts = new Map<string, number>();
    for (const entry of POE2_FETCH.result) {
      const name = entry.listing.account.name;
      sellerCounts.set(name, (sellerCounts.get(name) ?? 0) + 1);
    }
    const repeatSellers = [...sellerCounts].filter(([, count]) => count >= 2);
    if (repeatSellers.length === 0) {
      throw new Error('poe2-fetch.json 需要至少一位有多筆刊登的賣家，賣家分組才測得到');
    }
    const repeatItemCount = repeatSellers.reduce((sum, [, count]) => sum + count, 0);

    // 1. 直接在官方結果數列點「賣家 ≥ 2」左側主開關，不需先開彈窗即可過濾官方列表並顯示內嵌賣家列
    await page
      .locator('.results > .row.row-total [data-board-official-seller-count-toggle]')
      .click();
    await expect(
      page.locator('.results .resultset .row[data-id]:not(.poexd-board-sync-hidden)'),
    ).toHaveCount(repeatItemCount);
    await expect(page.locator('.poexd-board-sync-banner')).toBeVisible();

    // 內嵌賣家列位於結果列上方不遮擋；多於 1 位時點選晶片鎖定，僅 1 位時自動展開其分頁 Regex 與前往分頁鈕
    const sellerStrip = page.locator('poexd-result-board-seller-strip');
    await expect(sellerStrip.locator('[data-board-official-seller-strip]')).toBeVisible();
    const [repeatName, repeatCount] = repeatSellers[0];
    if (repeatSellers.length > 1) {
      await sellerStrip.locator(`[data-board-strip-seller="${repeatName}"]`).click();
      await expect(
        page.locator('.results .resultset .row[data-id]:not(.poexd-board-sync-hidden)'),
      ).toHaveCount(repeatCount);
    } else {
      await expect(sellerStrip.locator('[data-board-strip-selected-seller]')).toBeVisible();
    }
    await expect(sellerStrip.locator('[data-board-strip-copy-regex]').first()).toBeVisible();
    await expect(sellerStrip.locator('[data-board-strip-stash-travel]').first()).toBeVisible();
    await sellerStrip.locator('[data-board-strip-pick-toggle]').first().click();
    await expect(sellerStrip.locator('[data-board-strip-items]').first()).toBeVisible();

    // 右側箭頭可展開門檻調整彈窗（最低門檻 2，不再重複放載入列），關閉後點頂部還原橫條恢復官方結果
    await page.locator('.results > .row.row-total [data-board-official-seller-count-menu]').click();
    const quickFilterOverlay = page.locator('poexd-result-board-quick-filter');
    await expect(
      quickFilterOverlay.locator('[data-board-official-seller-count-popover]'),
    ).toBeVisible();
    await expect(quickFilterOverlay.locator('[data-board-official-load-bar]')).toHaveCount(0);
    await quickFilterOverlay.locator('[data-board-official-popover-close]').click();

    const resetBtn = page.locator('.poexd-board-sync-banner [data-board-sync-reset]');
    await expect(resetBtn).toHaveText('Restore official results');
    await resetBtn.click();
    await expect(
      page.locator('.results .resultset .row[data-id]:not(.poexd-board-sync-hidden)'),
    ).toHaveCount(POE2_FETCH.result.length);
    await expect(sellerStrip.locator('[data-board-official-seller-strip]')).toBeHidden();

    // 展開側邊欄並切到搜尋結果看板
    const sidebar = page.locator('poexd-sidebar-container');
    await sidebar.getByRole('button', { name: 'Expand panel' }).click();
    await sidebar.getByRole('button', { name: 'Result Board', exact: true }).click();
    await expect(sidebar.locator('.active-tab-title')).toHaveText('Result Board');

    const entries = sidebar.locator('[data-board-entry-id]');
    await expect(entries).toHaveCount(POE2_FETCH.result.length);
    await expect(sidebar.getByText(`${POE2_FETCH.result.length} retrieved`)).toBeVisible();

    // 回放的 PoE2 匯率 1 chaos = 40 exalted：92 chaos（3,680 ex）最貴，1 regal（0.2 ex）最便宜
    const mostExpensive = [...POE2_FETCH.result].sort(
      (a, b) => priceInExalted(b.listing.price) - priceInExalted(a.listing.price),
    )[0];
    const sortBy = async (mode: string) => {
      await sidebar.locator('[data-board-sort]').click();
      await sidebar.locator(`[data-board-sort-mode="${mode}"]`).click();
    };
    await sortBy('price-desc');
    await expect(entries.first()).toHaveAttribute('data-board-entry-id', mostExpensive.id);
    await sortBy('price-asc');
    await expect(entries.last()).toHaveAttribute('data-board-entry-id', mostExpensive.id);

    // 定位：捲到並標示那一筆官方結果列，不改動官方列表
    const target = entries.last();
    await target.hover();
    await target.locator('[data-board-item-menu]').click();
    await sidebar.getByRole('menuitem', { name: 'Show in official results' }).click();
    await expect(page.locator(`.results .row[data-id="${mostExpensive.id}"]`)).toHaveClass(
      /poexd-board-locate/,
    );
    await expect(officialRows).toHaveCount(POE2_FETCH.result.length);

    // 賣家篩選開關：一鍵切換至賣家分組型態（最低門檻 2），關閉回到物品清單
    const sellers = sidebar.locator('[data-board-seller]');
    const sidebarSellerToggle = sidebar.locator('[data-board-seller-filter-toggle]');
    await sidebarSellerToggle.click();
    await expect(sellers).toHaveCount(repeatSellers.length);
    await expect(sidebar.locator(`[data-board-seller="${repeatName}"]`)).toContainText(
      `${repeatCount} instant buyout`,
    );
    await sidebar.locator('[data-board-min-count-toggle]').click();
    await expect(
      sidebar.getByRole('button', { name: 'Decrease minimum instant buyout count' }),
    ).toBeDisabled();
    await sidebarSellerToggle.click();
    await expect(entries).toHaveCount(POE2_FETCH.result.length);

    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });
});

const EXALTED_RATES = Object.fromEntries(
  POE2_NINJA_OVERVIEW.lines.map((line) => [line.id, line.primaryValue]),
);

function priceInExalted(price: { amount: number; currency: string }): number {
  return price.amount * (EXALTED_RATES[price.currency] ?? 0);
}
