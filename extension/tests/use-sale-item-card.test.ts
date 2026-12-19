// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, type App } from 'vue';
import { useSaleItemCard } from '@/components/market-analytics/useSaleItemCard';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';

const record = (itemId: string) => ({ itemId }) as SaleRecord;

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
});

function mount() {
  let card!: ReturnType<typeof useSaleItemCard>;
  const container = document.createElement('div');
  container.innerHTML = `
    <svg><g data-point="a"></g></svg>
    <table><tbody><tr data-row="a"></tr></tbody></table>`;
  document.body.appendChild(container);
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(
    defineComponent({
      setup() {
        card = useSaleItemCard({
          records: () => [record('a')],
          anchorSelector: '[data-row], [data-point]',
        });
        return () => h('span');
      },
    }),
  );
  app.mount(host);
  const at = (selector: string) => ({ currentTarget: container.querySelector(selector) }) as Event;
  return { card: () => card, container, at };
}

describe('useSaleItemCard', () => {
  it('re-pins to another spot of the same sale, and unpins only from the same spot', () => {
    const { card, at } = mount();
    card().togglePin('a', at('[data-row]'));
    expect(card().shown.value?.anchor.tagName.toLowerCase()).toBe('tr');
    card().togglePin('a', at('[data-point]'));
    expect(card().shown.value?.anchor.tagName.toLowerCase()).toBe('g');
    card().togglePin('a', at('[data-point]'));
    expect(card().shown.value).toBeNull();
  });

  it('moves a pinned card whose anchor left the page to another spot, or closes it', () => {
    const { card, container, at } = mount();
    card().togglePin('a', at('[data-point]'));
    container.querySelector('[data-point]')!.remove();
    card().reanchor();
    expect(card().shown.value?.anchor.tagName.toLowerCase()).toBe('tr');
    container.querySelector('[data-row]')!.remove();
    card().reanchor();
    expect(card().shown.value).toBeNull();
  });
});
