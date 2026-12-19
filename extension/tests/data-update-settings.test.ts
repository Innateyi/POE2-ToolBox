// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import DataUpdateSettings from '@/components/sidebar/settings/DataUpdateSettings.vue';
import { extensionMessaging } from '@/utils/extension-protocol';

import type { CheckOutcomes } from '@/utils/data-update';

const report = (source: 'bundled' | 'update', needsExtensionUpdate = false) => ({
  enabled: true,
  batches: [
    {
      batch: 'poe1/game',
      source,
      builtAt: '2026-12-10T00:00:00.000Z',
      patch: '3.30.0.6',
      ...(needsExtensionUpdate ? { needsExtensionUpdate: true } : {}),
    },
  ],
});

const checkReport = (
  source: 'bundled' | 'update',
  outcomes: CheckOutcomes,
  needsExtensionUpdate = false,
) => ({
  ...report(source, needsExtensionUpdate),
  outcomes,
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('DataUpdateSettings', () => {
  let container: HTMLElement;
  let app: App | undefined;
  const enabled = ref(true);
  let onReload: ReturnType<typeof vi.fn<() => void>>;

  function mount() {
    onReload = vi.fn<() => void>();
    app = createApp({
      render: () =>
        h(DataUpdateSettings, {
          enabled: enabled.value,
          gameVersion: 'poe1',
          onReload,
          'onUpdate:enabled': (value: boolean) => {
            enabled.value = value;
          },
        }),
    });
    app.mount(container);
  }

  const find = (test: string) => container.querySelector(`[data-test="${test}"]`);

  beforeEach(() => {
    enabled.value = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    container.remove();
    vi.restoreAllMocks();
  });

  it('shows where each batch reads its data from and whether an extension update is needed', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage').mockResolvedValue(report('update', true) as never);

    mount();
    await flush();

    expect(find('data-update-batches')?.textContent).toContain('3.30.0.6');
    expect(find('data-update-needs-extension-update')).not.toBeNull();
    expect(find('data-update-reset-btn')).toBeNull();
    expect(find('data-update-reload')).toBeNull();
  });

  it('runs a forced check from "check now", shows the reload banner on update, and emits reload', async () => {
    const send = vi
      .spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('bundled') as never)
      .mockResolvedValueOnce(
        checkReport('update', { 'poe1/game': { result: 'updated' } }) as never,
      );
    mount();
    await flush();
    expect(find('data-update-reload')).toBeNull();

    (find('data-update-check-btn') as HTMLButtonElement).click();
    await flush();

    expect(send).toHaveBeenLastCalledWith('dataUpdate:checkNow', { gameVersion: 'poe1' });
    expect(find('data-update-reload')).not.toBeNull();
    expect(find('data-update-up-to-date')).toBeNull();

    (find('data-update-reload-btn') as HTMLButtonElement).click();
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('shows an up-to-date status when "check now" finds no newer data', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('bundled') as never)
      .mockResolvedValueOnce(
        checkReport('bundled', { 'poe1/game': { result: 'up-to-date' } }) as never,
      );
    mount();
    await flush();

    (find('data-update-check-btn') as HTMLButtonElement).click();
    await flush();

    expect(find('data-update-up-to-date')).not.toBeNull();
    expect(find('data-update-reload')).toBeNull();
    expect(find('data-update-error')).toBeNull();
  });

  it('shows a check error when mirrors fail during "check now"', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('bundled') as never)
      .mockResolvedValueOnce(
        checkReport('bundled', { 'poe1/game': { result: 'failed', reason: 'timeout' } }) as never,
      );
    mount();
    await flush();

    (find('data-update-check-btn') as HTMLButtonElement).click();
    await flush();

    expect(find('data-update-error')).not.toBeNull();
    expect(find('data-update-up-to-date')).toBeNull();
  });

  it('does not show up-to-date when newer data requires an extension update', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('bundled') as never)
      .mockResolvedValueOnce(
        checkReport(
          'bundled',
          { 'poe1/game': { result: 'skipped', reason: 'needs-extension-update' } },
          true,
        ) as never,
      );
    mount();
    await flush();

    (find('data-update-check-btn') as HTMLButtonElement).click();
    await flush();

    expect(find('data-update-needs-extension-update')).not.toBeNull();
    expect(find('data-update-up-to-date')).toBeNull();
  });

  it('asks the background to reset when turned off and shows reload banner if an update was active', async () => {
    const send = vi
      .spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('update') as never)
      .mockResolvedValueOnce(report('bundled') as never);
    mount();
    await flush();

    enabled.value = false;
    await flush();

    expect(send).toHaveBeenLastCalledWith('dataUpdate:reset');
    expect(find('data-update-check-btn')).toBeNull();
    expect(find('data-update-reload')).not.toBeNull();
  });

  it('does not show reload banner when turned off while already on bundled data', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage').mockResolvedValue(report('bundled') as never);
    mount();
    await flush();

    enabled.value = false;
    await flush();

    expect(find('data-update-reload')).toBeNull();
  });

  it('ignores stale checkNow responses when turned off mid-flight', async () => {
    let resolveCheck!: (value: unknown) => void;
    const pendingCheck = new Promise((resolve) => {
      resolveCheck = resolve;
    });
    vi.spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValueOnce(report('bundled') as never)
      .mockReturnValueOnce(pendingCheck as never)
      .mockResolvedValueOnce(report('bundled') as never);

    mount();
    await flush();

    (find('data-update-check-btn') as HTMLButtonElement).click();
    await nextTick();

    enabled.value = false;
    await flush();

    resolveCheck(checkReport('update', { 'poe1/game': { result: 'updated' } }));
    await flush();

    expect(find('data-update-reload')).toBeNull();
    expect(find('data-update-error')).toBeNull();
  });

  it('shows an error when the background does not answer', async () => {
    vi.spyOn(extensionMessaging, 'sendMessage').mockRejectedValue(new Error('no receiver'));

    mount();
    await flush();

    expect(find('data-update-error')).not.toBeNull();
  });

  it('does not fire dataUpdate:reset when hydrating stored disabled preference, but does on explicit disable afterwards', async () => {
    const send = vi
      .spyOn(extensionMessaging, 'sendMessage')
      .mockResolvedValue(report('bundled') as never);

    const hydrated = ref(false);
    enabled.value = true;
    app = createApp({
      render: () =>
        h(DataUpdateSettings, {
          enabled: enabled.value,
          hydrated: hydrated.value,
          gameVersion: 'poe1',
          onReload: vi.fn(),
          'onUpdate:enabled': (value: boolean) => {
            enabled.value = value;
          },
        }),
    });
    app.mount(container);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('dataUpdate:status');

    // Hydrate stored enableDataUpdate: false in same tick as hydrated -> true
    hydrated.value = true;
    enabled.value = false;
    await flush();

    expect(send).not.toHaveBeenCalledWith('dataUpdate:reset');
    expect(send).toHaveBeenCalledTimes(1);

    // Explicit re-enable then disable triggers status + reset
    enabled.value = true;
    await flush();
    expect(send).toHaveBeenLastCalledWith('dataUpdate:status');

    enabled.value = false;
    await flush();
    expect(send).toHaveBeenLastCalledWith('dataUpdate:reset');
  });

  it('ignores in-flight responses resolved after unmount', async () => {
    let resolveStatus!: (value: unknown) => void;
    const pendingStatus = new Promise((resolve) => {
      resolveStatus = resolve;
    });
    vi.spyOn(extensionMessaging, 'sendMessage').mockReturnValue(pendingStatus as never);

    mount();
    await nextTick();
    app?.unmount();
    app = undefined;

    resolveStatus(report('update'));
    await flush();
    expect(find('data-update-batches')).toBeNull();
  });
});
