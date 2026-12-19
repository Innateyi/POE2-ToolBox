// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h } from 'vue';
import { createInMemoryPreferencesStorage, type PreferencesModule } from '@/utils/preferences';
import { resetI18nStateForTests } from '@/utils/i18n';

let storage = createInMemoryPreferencesStorage();
const modules = new Map<string, PreferencesModule>();

vi.mock('@/utils/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/preferences')>();
  return {
    ...actual,
    getPreferences: vi.fn(async (version: string) => {
      const outcome = await actual.createPreferencesModule(version as any, storage);
      if (outcome.ok) modules.set(version, outcome.value);
      return outcome;
    }),
  };
});

vi.mock('@/entrypoints/market-analytics/App.vue', () => ({
  default: defineComponent({ render: () => h('div', { 'data-ma-app': '' }) }),
}));

const { default: Root } = await import('@/entrypoints/market-analytics/Root.vue');

describe('Market Analytics page root', () => {
  let container: HTMLElement;
  let app: ReturnType<typeof createApp> | undefined;

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    modules.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
  });

  it('shows the module-off notice instead of the ledger when both game versions have it off', async () => {
    storage = createInMemoryPreferencesStorage({
      sidebarModuleMarketAnalytics_poe1: false,
      sidebarModuleMarketAnalytics_poe2: false,
    });
    app = createApp(Root);
    app.mount(container);

    await vi.waitFor(() => expect(container.querySelector('[data-ma-module-off]')).not.toBeNull());
    expect(container.querySelector('[data-ma-app]')).toBeNull();
    expect(container.textContent).toContain('市集統計已關閉');

    await modules.get('poe2')!.update({ sidebarModuleMarketAnalytics: true });
    await vi.waitFor(() => expect(container.querySelector('[data-ma-app]')).not.toBeNull());
    expect(container.querySelector('[data-ma-module-off]')).toBeNull();
  });

  it('shows the ledger when one game version has the module on', async () => {
    storage = createInMemoryPreferencesStorage({ sidebarModuleMarketAnalytics_poe2: false });
    app = createApp(Root);
    app.mount(container);

    await vi.waitFor(() => expect(container.querySelector('[data-ma-app]')).not.toBeNull());
  });
});
