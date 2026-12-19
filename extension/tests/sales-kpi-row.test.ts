// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import SalesKpiRow from '@/components/market-analytics/SalesKpiRow.vue';
import type { SalesKpis } from '@/components/market-analytics/sales-workspace/sales-projections';
import { resetI18nStateForTests } from '@/utils/i18n';
import { UNTRANSLATED_SALE_TEXT } from '@/utils/market-analytics/sale-text-localizer';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

const highestRecord: SaleRecord = {
  gameVersion: 'poe1',
  realm: 'international',
  league: 'Keepers',
  account: 'Exile#1234',
  itemId: 'h',
  soldAt: 0,
  capturedAt: 0,
  item: { name: 'Headhunter', typeLine: 'Leather Belt', rarity: 'Unique' },
  price: { amount: 300, currency: 'chaos' },
};

let app: App | undefined;
beforeEach(() => resetI18nStateForTests('en'));
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
});

async function mount(kpis: SalesKpis, onJump = vi.fn()) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  app = createApp({
    render: () => h(SalesKpiRow, { kpis, localizer: UNTRANSLATED_SALE_TEXT, onJump }),
  });
  app.mount(container);
  await nextTick();
  return container;
}

describe('SalesKpiRow', () => {
  it('shows the converted total and every currency actually received', async () => {
    const onJump = vi.fn();
    const container = await mount(
      {
        count: 4,
        total: 4.5,
        median: 1.25,
        average: 1.5,
        highest: { record: highestRecord, value: 1.5 },
        excluded: 1,
        perCurrency: [
          { currency: 'divine', amount: 3, count: 2, value: 3 },
          { currency: 'chaos', amount: 300, count: 1, value: 1.5 },
          { currency: 'exalted', amount: 50, count: 1 },
        ],
      },
      onJump,
    );

    expect(container.querySelector('[data-ma-kpi="revenue"]')?.textContent).toContain('4.5');
    const received = [...container.querySelectorAll<HTMLElement>('[data-ma-kpi-currency]')];
    expect(received.map((chip) => chip.dataset.maKpiCurrency)).toEqual([
      'divine',
      'chaos',
      'exalted',
    ]);
    expect(received[1].textContent).toContain('300');
    expect(container.querySelector('[data-ma-kpi-excluded]')).not.toBeNull();
    expect(container.querySelector('[data-ma-kpi="median"]')).not.toBeNull();

    container.querySelector<HTMLButtonElement>('[data-ma-kpi="highest"]')!.click();
    expect(onJump).toHaveBeenCalledWith('h');
    expect(container.textContent).toContain('Headhunter');
  });

  it('leads with the currencies received and hides converted figures when nothing converts', async () => {
    const container = await mount({
      count: 2,
      excluded: 2,
      perCurrency: [
        { currency: 'chaos', amount: 150, count: 1 },
        { currency: 'divine', amount: 2, count: 1 },
      ],
    });

    expect(container.querySelector('[data-ma-kpi="received"]')?.textContent).toContain('150');
    expect(container.querySelector('[data-ma-kpi="median"]')).toBeNull();
    expect(container.querySelector('[data-ma-kpi="highest"]')).toBeNull();
    expect(container.querySelector('[data-ma-kpi-excluded]')).toBeNull();
  });
});
