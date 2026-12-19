// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import PriceConversionCurrencySettings from '@/components/sidebar/settings/PriceConversionCurrencySettings.vue';
import { resetI18nStateForTests } from '@/utils/i18n';
import type { ConversionCurrency } from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';

const flush = async () => {
  for (let i = 0; i < 3; i++) await nextTick();
};

describe('PriceConversionCurrencySettings', () => {
  let container: HTMLElement;
  let app: App | undefined;
  let emitted: ConversionCurrency[];

  function mount(version: PoeVersion, initial: ConversionCurrency) {
    const currency = ref<ConversionCurrency>(initial);
    emitted = [];
    app = createApp({
      render: () =>
        h(PriceConversionCurrencySettings, {
          currency: currency.value,
          version,
          'onUpdate:currency': (value: ConversionCurrency) => {
            emitted.push(value);
            currency.value = value;
          },
        }),
    });
    app.mount(container);
  }

  const items = () =>
    [...container.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')].map((item) => ({
      value: item.getAttribute('value'),
      label: item.textContent?.trim(),
      on: item.getAttribute('data-state') === 'on',
    }));

  const choose = async (value: string) => {
    const item = container.querySelector<HTMLElement>(
      `[data-slot="toggle-group-item"][value="${value}"]`,
    )!;
    item.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    item.click();
    await flush();
  };

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
  });

  it('lists auto plus each main currency of the game version', () => {
    mount('poe2', 'auto');
    expect(items().map(({ value, label }) => [value, label])).toEqual([
      ['auto', '自動'],
      ['exalted', '崇高石'],
      ['chaos', '混沌石'],
      ['divine', '神聖石'],
    ]);
    expect(items().find((item) => item.on)?.value).toBe('auto');
  });

  it('emits the chosen currency and ignores re-clicking the active one', async () => {
    mount('poe1', 'auto');
    await choose('divine');
    expect(emitted).toEqual(['divine']);
    expect(items().find((item) => item.on)?.value).toBe('divine');

    await choose('divine');
    expect(emitted).toEqual(['divine']);
  });

  it('treats a stored Exalted Orb choice as auto in PoE 1', () => {
    mount('poe1', 'exalted');
    expect(items().map((item) => item.value)).toEqual(['auto', 'chaos', 'divine']);
    expect(items().find((item) => item.on)?.value).toBe('auto');
  });
});
