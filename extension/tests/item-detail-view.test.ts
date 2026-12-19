// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ItemDetailView from '@/components/market-analytics/item-detail/ItemDetailView.vue';
import { createFakeSalesHost } from '@/components/market-analytics/sales-workspace/fake-host';
import { createSalesAnalyticsWorkspace } from '@/components/market-analytics/sales-workspace/workspace';
import { resetI18nStateForTests } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-10T12:00:00Z');

let seq = 0;
function sale(daysAgo: number, amount: number, roll: number, extra: string[] = []): SaleRecord {
  seq += 1;
  const soldAt = NOW - daysAgo * DAY;
  return {
    gameVersion: 'poe1',
    realm: 'international',
    league: 'Keepers',
    account: 'Exile#1234',
    itemId: seq.toString(16).padStart(64, '0'),
    soldAt,
    capturedAt: soldAt,
    item: {
      name: "Watcher's Eye",
      typeLine: 'Prismatic Jewel',
      baseType: 'Prismatic Jewel',
      rarity: 'Unique',
      frameType: 3,
      explicitMods: [`Discipline: +${roll} to maximum Energy Shield`, ...extra],
    },
    price: { amount, currency: 'divine' },
    valuation: {
      source: 'poe-ninja',
      primary: 'chaos',
      currencyRate: 200,
      divineRate: 200,
      lockedAt: soldAt,
    },
  };
}

let app: App | undefined;
beforeEach(() => {
  seq = 0;
  resetI18nStateForTests('en');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
});

async function mountDetail() {
  const rolls = [80, 95, 85, 90, 82, 99, 88, 93];
  const prices = [1, 2.4, 2.6, 4.4, 4.2, 7.2, 6.6, 8.6];
  const records = rolls.map((roll, index) =>
    sale(
      8 - index,
      prices[index],
      roll,
      index % 2 === 0 ? ['Haste: 10% chance to gain Onslaught'] : [],
    ),
  );
  const fake = createFakeSalesHost(records, { now: NOW });
  const workspace = createSalesAnalyticsWorkspace(fake.host, {
    dayKey: (ms) => new Date(ms).toISOString().slice(0, 10),
  });
  await workspace.start();
  workspace.selectTarget(workspace.ranking.value[0].key);
  const container = document.createElement('div');
  document.body.appendChild(container);
  app = createApp({
    render: () =>
      workspace.target.value
        ? h(ItemDetailView, {
            target: workspace.target.value,
            detail: workspace.itemDetail.value,
            kpis: workspace.targetKpis.value,
            rows: workspace.detailRows.value,
            sales: workspace.detailSales.value,
            filters: workspace.modFilters.value,
            focusMod: workspace.focusMod.value,
            focusSeries: workspace.focusSeries.value,
            focusValues: workspace.focusValues.value,
            localizer: workspace.localizer.value,
            dayFilter: workspace.selectedDay.value,
            onClose: workspace.clearComparison,
            onFocus: workspace.focusOn,
            onSetFilter: workspace.setModFilter,
            onClearFilters: workspace.clearModFilters,
            onClearDay: () => (workspace.selectedDay.value = null),
            onExportCsv: workspace.exportCsv,
          })
        : h('p', { 'data-closed': '' }),
  });
  app.mount(container);
  await nextTick();
  return { workspace, container };
}

const all = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)];
const popover = () => document.querySelector<HTMLElement>('[data-ma-item-popover]');
/** 售價走勢圖上的第一個點（前 8 個點屬於售價走勢） */
const firstPriceDot = (container: HTMLElement) =>
  container.querySelector<SVGGElement>('[data-ma-detail-point]')!;

describe('ItemDetailView', () => {
  it('renders only actual sales: the price chart, the mod chart and one table row per sale', async () => {
    const { container } = await mountDetail();
    expect(container.querySelector('[data-ma-detail-name]')?.textContent).toBe("Watcher's Eye");
    // 售價走勢 8 點＋詞綴數值 8 點
    expect(all(container, '[data-ma-detail-point]')).toHaveLength(16);
    // 沒有推估的行情線、趨勢線、詞綴影響排行或比行情欄
    expect(container.querySelector('[data-ma-detail-baseline]')).toBeNull();
    expect(container.querySelector('[data-ma-detail-trend]')).toBeNull();
    expect(container.querySelector('[data-ma-detail-impact]')).toBeNull();
    expect(container.querySelector('[data-ma-detail-premium]')).toBeNull();
    expect(all(container, 'tbody [data-ma-detail-row]')).toHaveLength(8);
  });

  it('scrolls the sales table inside its own box with the header and the time and item columns pinned', async () => {
    const { container } = await mountDetail();
    const scroller = container.querySelector<HTMLElement>('[data-ma-detail-scroll]')!;
    expect(scroller.contains(container.querySelector('tbody [data-ma-detail-row]'))).toBe(true);
    expect(scroller.className).toContain('overflow-auto');
    expect(scroller.className).toContain('max-h-');
    expect(scroller.style.getPropertyValue('--ma-time-col')).toMatch(/px$/);
    const header = container.querySelectorAll('[data-ma-detail-table] thead th');
    expect(header[0]?.classList.contains('ma-pin-time')).toBe(true);
    expect(header[1]?.classList.contains('ma-pin-item')).toBe(true);
    const firstRow = container.querySelector('tbody [data-ma-detail-row]')!.children;
    expect(firstRow[0]?.classList.contains('ma-pin-time')).toBe(true);
    expect(firstRow[1]?.classList.contains('ma-pin-item')).toBe(true);
  });

  it('shows the item revenue with the currencies received and keeps filters in a side rail', async () => {
    const { container } = await mountDetail();
    const revenue = container.querySelector<HTMLElement>('[data-ma-detail-revenue]')!;
    // 8 筆都以神聖石售出，合計 37 div；實收和換算一樣時不重複列出
    expect(revenue.textContent).toContain('37');
    expect(revenue.querySelector('[data-ma-detail-received]')).toBeNull();
    const rail = container.querySelector<HTMLElement>('[data-ma-detail-rail]')!;
    expect(rail.querySelector('[data-ma-detail-filter]')).not.toBeNull();
  });

  it('filters by a typed value range and shows the matched count', async () => {
    const { container, workspace } = await mountDetail();
    const row = all(container, '[data-ma-detail-filter]').find((entry) =>
      entry.textContent?.includes('Discipline'),
    )!;
    const min = row.querySelector<HTMLInputElement>('[data-ma-detail-filter-min]')!;
    min.value = '90';
    min.dispatchEvent(new Event('change'));
    await nextTick();

    expect(workspace.modFilters.value.get(row.getAttribute('data-ma-detail-filter')!)).toEqual({
      min: 90,
    });
    expect(all(container, 'tbody [data-ma-detail-row]')).toHaveLength(4);
    expect(container.querySelector('[data-ma-detail-matched]')?.textContent).toContain('4');

    // 最小值大於最大值時對調
    const max = row.querySelector<HTMLInputElement>('[data-ma-detail-filter-max]')!;
    max.value = '85';
    max.dispatchEvent(new Event('change'));
    await nextTick();
    expect(workspace.modFilters.value.get(row.getAttribute('data-ma-detail-filter')!)).toEqual({
      min: 85,
      max: 90,
    });

    container.querySelector<HTMLButtonElement>('[data-ma-detail-filter-clear]')!.click();
    await nextTick();
    expect(workspace.modFilters.value.size).toBe(0);

    // 輸入後再清空就移除這條篩選，不留下看不出來的有無篩選
    min.value = '80';
    min.dispatchEvent(new Event('change'));
    await nextTick();
    expect(workspace.modFilters.value.size).toBe(1);
    min.value = '';
    min.dispatchEvent(new Event('change'));
    await nextTick();
    expect(workspace.modFilters.value.size).toBe(0);
  });

  it('toggles a presence filter from the mod label', async () => {
    const { container, workspace } = await mountDetail();
    const haste = all(container, '[data-ma-detail-filter]').find((entry) =>
      entry.textContent?.includes('Haste'),
    )!;
    haste.querySelector<HTMLButtonElement>('[data-ma-detail-filter-require]')!.click();
    await nextTick();
    expect(all(container, 'tbody [data-ma-detail-row]')).toHaveLength(4);
    expect(workspace.modFilters.value.size).toBe(1);
  });

  it('sorts the table by actual price and closes back to the overview', async () => {
    const { container, workspace } = await mountDetail();
    container.querySelector<HTMLButtonElement>('[data-ma-detail-sort="value"]')!.click();
    await nextTick();
    const valueOf = new Map(
      workspace.detailRows.value.map((row) => [row.record.itemId, row.value!]),
    );
    const values = all(container, 'tbody [data-ma-detail-row]').map((row) =>
      valueOf.get(row.getAttribute('data-ma-detail-row')!)!,
    );
    expect(values).toHaveLength(8);
    const descending = values.every((value, index) => index === 0 || values[index - 1] >= value);
    const ascending = values.every((value, index) => index === 0 || values[index - 1] <= value);
    expect(descending || ascending).toBe(true);

    container.querySelector<HTMLButtonElement>('[data-ma-detail-close]')!.click();
    await nextTick();
    expect(workspace.target.value).toBeUndefined();
    expect(container.querySelector('[data-closed]')).not.toBeNull();
  });

  it('shows the item card with the chart values while hovering a dot and hides it on leave', async () => {
    const { container } = await mountDetail();
    vi.useFakeTimers();
    const dot = firstPriceDot(container);
    dot.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(300);
    await nextTick();
    expect(popover()?.dataset.pinned).toBeUndefined();
    expect(popover()?.querySelector('[data-ma-item-card]')?.textContent).toContain("Watcher's Eye");
    // 卡片上方帶這個點在圖上的售價；還沒釘選時詞綴不能點，下方提示可以釘選
    expect(popover()?.querySelector('[data-ma-item-summary]')?.textContent).toContain('div');
    expect(popover()?.querySelector('[data-ma-card-mod]')).toBeNull();
    expect(popover()?.querySelector('[data-ma-item-hint]')).not.toBeNull();

    dot.dispatchEvent(new MouseEvent('mouseleave'));
    await nextTick();
    expect(popover()).toBeNull();
  });

  it('pins the card on a dot click without scrolling, and picks a mod from the pinned card', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container, workspace } = await mountDetail();
    const dot = firstPriceDot(container);
    dot.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(popover()?.dataset.pinned).toBe('true');
    expect(scroll).not.toHaveBeenCalled();
    expect(popover()?.querySelector('[data-ma-item-hint]')).toBeNull();

    const haste = [...popover()!.querySelectorAll<HTMLButtonElement>('[data-ma-card-mod]')].find(
      (button) => button.textContent?.includes('Haste'),
    )!;
    expect(haste).toBeDefined();
    haste.click();
    await nextTick();
    expect(workspace.focusMod.value).toBe(haste.dataset.maCardMod);
    // 換了詞綴後卡片仍釘選，並標出目前看的詞綴
    expect(popover()?.dataset.pinned).toBe('true');
    expect(
      popover()
        ?.querySelector(`[data-ma-card-mod="${haste.dataset.maCardMod}"]`)
        ?.getAttribute('aria-pressed'),
    ).toBe('true');

    // 再點同一點取消釘選
    firstPriceDot(container).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(popover()).toBeNull();
  });

  it('shares the card between the table rows and the chart dots', async () => {
    const { container } = await mountDetail();
    const row = container.querySelector<HTMLElement>('tbody [data-ma-detail-row]')!;
    row.click();
    await nextTick();
    expect(popover()?.dataset.pinned).toBe('true');
    expect(row.getAttribute('aria-pressed')).toBe('true');
    // 同一筆在圖上的點跟著放大
    const id = row.getAttribute('data-ma-detail-row')!;
    const circle = container.querySelectorAll(`[data-ma-detail-point="${id}"] circle`)[1];
    expect(circle?.getAttribute('r')).toBe('7');
    // 表格列本身已有數值，不帶摘要
    expect(popover()?.querySelector('[data-ma-item-summary]')).toBeNull();
  });

  it('moves the pinned card to another spot of the same sale instead of unpinning it', async () => {
    const { container } = await mountDetail();
    const row = container.querySelector<HTMLElement>('tbody [data-ma-detail-row]')!;
    const id = row.getAttribute('data-ma-detail-row')!;
    row.click();
    await nextTick();
    const dot = container.querySelector<SVGGElement>(`[data-ma-detail-point="${id}"]`)!;
    dot.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(popover()?.dataset.pinned).toBe('true');
    // 改釘到圖上的點，帶上這張圖的摘要
    expect(popover()?.querySelector('[data-ma-item-summary]')).not.toBeNull();
  });

  it('keeps the pinned card on the page when its dot leaves the mod chart after picking another mod', async () => {
    const { container, workspace } = await mountDetail();
    // 第 2 筆沒有 Haste：釘選它在詞綴圖上的點，再從卡片改看 Haste，這個點就不在詞綴圖上了
    const id = workspace.detailSales.value[1].record.itemId;
    const dots = container.querySelectorAll<SVGGElement>(`[data-ma-detail-point="${id}"]`);
    expect(dots).toHaveLength(2);
    dots[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    const haste = [...popover()!.querySelectorAll<HTMLButtonElement>('[data-ma-card-mod]')].find(
      (button) => button.textContent?.includes('Haste'),
    );
    // 這筆沒有 Haste，卡片上沒有這條可點；改用工作區切換詞綴
    expect(haste).toBeUndefined();
    const hasteKey = workspace.itemDetail.value.mods.find((mod) =>
      mod.label.startsWith('Haste'),
    )!.key;
    workspace.focusOn(hasteKey);
    await nextTick();
    await nextTick();
    await nextTick();
    expect(container.querySelectorAll(`[data-ma-detail-point="${id}"]`)).toHaveLength(1);
    expect(popover()?.dataset.pinned).toBe('true');
  });

  it('hides converted median and range cells when no sale has a conversion rate (ADR-0025)', async () => {
    const records = [
      {
        ...sale(2, 50, 80, ['Haste: 10% chance to gain Onslaught']),
        price: { amount: 50, currency: 'chaos' },
        valuation: undefined,
      },
      { ...sale(1, 80, 95), price: { amount: 80, currency: 'chaos' }, valuation: undefined },
    ];
    const fake = createFakeSalesHost(records, { now: NOW });
    const workspace = createSalesAnalyticsWorkspace(fake.host, {
      dayKey: (ms) => new Date(ms).toISOString().slice(0, 10),
    });
    await workspace.start();
    workspace.selectTarget(workspace.ranking.value[0].key);
    const container = document.createElement('div');
    document.body.appendChild(container);
    app = createApp({
      render: () =>
        h(ItemDetailView, {
          target: workspace.target.value!,
          detail: workspace.itemDetail.value,
          kpis: workspace.targetKpis.value,
          rows: workspace.detailRows.value,
          sales: workspace.detailSales.value,
          filters: workspace.modFilters.value,
          focusMod: workspace.focusMod.value,
          focusSeries: workspace.focusSeries.value,
          focusValues: workspace.focusValues.value,
          localizer: workspace.localizer.value,
          dayFilter: workspace.selectedDay.value,
          onClose: workspace.clearComparison,
          onFocus: workspace.focusOn,
          onSetFilter: workspace.setModFilter,
          onClearFilters: workspace.clearModFilters,
          onClearDay: () => (workspace.selectedDay.value = null),
          onExportCsv: workspace.exportCsv,
        }),
    });
    app.mount(container);
    await nextTick();

    expect(container.querySelector('[data-ma-detail-median]')).toBeNull();
    expect(container.querySelector('[data-ma-detail-range]')).toBeNull();
    expect(container.querySelector('[data-ma-detail-received]')?.textContent).toContain('130');

    // 篩選後符合筆數格不應顯示換算中位數的「—」
    const haste = all(container, '[data-ma-detail-filter]').find((entry) =>
      entry.textContent?.includes('Haste'),
    )!;
    haste.querySelector<HTMLButtonElement>('[data-ma-detail-filter-require]')!.click();
    await nextTick();
    const matched = container.querySelector('[data-ma-detail-matched]');
    expect(matched?.textContent).toContain('1');
    expect(matched?.textContent).not.toContain('—');
  });
});
