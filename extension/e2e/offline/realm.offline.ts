import {
  test,
  expect,
  POE1_FETCH,
  TRADE1_TW_SEARCH_URL,
  TRADE1_TENCENT_SEARCH_URL,
} from './fixtures';

/**
 * 區域網域市集：
 * - 台服（Garena，pathofexile.tw）：介面語系依網域判定為 zh-TW，並以官方公開通貨交易所 CDN（ADR-0023）提供價格換算。
 * - 騰訊服（QQ，poe.game.qq.com）：介面語系依網域判定為 zh-CN，沒有公開匯率來源，不提供價格換算。
 */

test.describe('台服市集', () => {
  test('介面為繁體中文，結果列有按鈕並透過官方 CDN 顯示價格換算', async ({
    page,
    pageErrors,
    network,
  }) => {
    await page.goto(TRADE1_TW_SEARCH_URL);

    const rows = page.locator('.results .row[data-id]');
    await expect(rows).toHaveCount(POE1_FETCH.result.length);
    for (const row of await rows.all()) {
      await expect(row.locator('.left .poexd-left-actions .poexd-pin-btn')).toBeAttached();
      await expect(row.locator('.left .poexd-left-actions .poexd-pob-copy-btn')).toBeAttached();
    }
    // 回放的台服官方 CDN 匯率：1 alch = 0.1 chaos
    await expect(rows.first().locator('.price .poexd-price-comparison')).toContainText('0.1');

    const sidebar = page.locator('poexd-sidebar-container');
    await sidebar.getByRole('button', { name: '展開面板' }).click();
    await expect(sidebar.getByRole('button', { name: '搜尋歷史', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: '快速書籤', exact: true })).toBeVisible();

    // 工具頁顯示價格換算資料狀態，而非不支援提示
    await sidebar.getByRole('button', { name: '工具與資訊', exact: true }).click();
    await expect(sidebar.locator('[data-tools-economy-status]')).toBeVisible();
    await expect(sidebar.locator('.price-conversion-unsupported')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });
});

test.describe('騰訊服市集', () => {
  test('介面為簡體中文，結果列有按鈕但沒有價格換算', async ({ page, pageErrors, network }) => {
    await page.goto(TRADE1_TENCENT_SEARCH_URL);

    const rows = page.locator('.results .row[data-id]');
    await expect(rows).toHaveCount(POE1_FETCH.result.length);
    for (const row of await rows.all()) {
      await expect(row.locator('.left .poexd-left-actions .poexd-pin-btn')).toBeAttached();
      await expect(row.locator('.left .poexd-left-actions .poexd-pob-copy-btn')).toBeAttached();
    }

    const sidebar = page.locator('poexd-sidebar-container');
    await sidebar.getByRole('button', { name: '展开面板' }).click();
    await expect(sidebar.getByRole('button', { name: '搜索历史', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: '快速书签', exact: true })).toBeVisible();

    // 工具頁明確標示騰訊服不支援價格換算；結果列也不加換算
    await sidebar.getByRole('button', { name: '工具与信息', exact: true }).click();
    await expect(sidebar.locator('.price-conversion-unsupported')).toContainText('QQ');
    await expect(page.locator('.price .poexd-price-comparison')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(network.blocked).toEqual([]);
  });
});
