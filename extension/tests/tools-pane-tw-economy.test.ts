// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import ToolsPane from '@/components/sidebar/ToolsPane.vue';
import { extensionMessaging } from '@/utils/extension-protocol';
import { setActiveDisplayLocale } from '@/utils/i18n';

vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: {
    sendMessage: vi.fn(),
    onMessage: vi.fn(() => () => {}),
  },
}));

describe('ToolsPane Taiwan realm currency exchange', () => {
  let container: HTMLDivElement;
  let app: App | null = null;
  const originalLocation = window.location;

  beforeEach(() => {
    setActiveDisplayLocale('zh-TW');
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    Object.defineProperty(globalThis, 'chrome', {
      value: { runtime: { getManifest: () => ({ version: '1.15.1' }) } },
      configurable: true,
    });
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    container.remove();
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      configurable: true,
    });
  });

  it('requests garena-tw economy metadata and shows the Taiwan official Currency Exchange source', async () => {
    delete (window as any).location;
    (window as any).location = {
      hostname: 'pathofexile.tw',
      pathname: '/trade/search/%E5%B7%AB%E5%BD%B1%E5%AF%86%E6%9C%83',
      href: 'https://pathofexile.tw/trade/search/%E5%B7%AB%E5%BD%B1%E5%AF%86%E6%9C%83',
    };

    const now = Date.now();
    (extensionMessaging.sendMessage as any).mockImplementation(async (type: string) => {
      if (type === 'economy:getRateMetadata') {
        return {
          updatedAt: now - 5 * 60 * 1000,
          source: 'cache' as const,
          ttl: 60 * 60 * 1000,
          hasData: true,
          isExpired: false,
        };
      }
      if (type === 'economy:fetchCurrencyRates') {
        return {
          success: true,
          data: { primary: 'chaos', rates: { chaos: 1, divine: 230 } },
          metadata: {
            updatedAt: now,
            source: 'network' as const,
            ttl: 60 * 60 * 1000,
            hasData: true,
            isExpired: false,
          },
        };
      }
      return {};
    });

    app = createApp(ToolsPane);
    app.mount(container);
    await nextTick();
    await nextTick();

    expect(extensionMessaging.sendMessage).toHaveBeenCalledWith('economy:getRateMetadata', {
      version: 'poe1',
      league: '巫影密會',
      realm: 'garena-tw',
    });
    expect(container.textContent).toContain('官方通貨交易所（台服每小時彙整）· 快取有效 60 分鐘');

    const updateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('立即更新'),
    ) as HTMLButtonElement;
    expect(updateBtn.disabled).toBe(false);
    updateBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    await nextTick();

    expect(extensionMessaging.sendMessage).toHaveBeenCalledWith('economy:fetchCurrencyRates', {
      version: 'poe1',
      league: '巫影密會',
      realm: 'garena-tw',
      force: true,
    });
  });
});
