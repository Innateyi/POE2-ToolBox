import { effectScope } from 'vue';
import { describe, expect, it } from 'vitest';
import { useRuneOverride } from '@/components/sidebar/composables/useRuneOverride';
import { DEFAULT_UI_RUNE_SELECTION, FALLBACK_POE2_SOCKETABLES } from '@/utils/poe2-item-normalizer';
import { createRuneOverrideRuntime } from '@/utils/rune-override-runtime';
import { createFakeRuneOverrideHost } from '@/utils/rune-override-runtime/fake-host';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Rune Override page runtime (issue #110)', () => {
  it('does nothing on PoE 1: no loads, no subscriptions, disabled', async () => {
    const host = createFakeRuneOverrideHost();
    const runtime = createRuneOverrideRuntime({ version: 'poe1', host });
    runtime.activate();
    runtime.updateSelection({ weaponRune: { type: 'none' } });
    await flush();
    expect(host.state.calls).toEqual([]);
    expect(host.state.enabledSubscribers).toBe(0);
    expect(runtime.getState().enabled).toBe(false);
  });

  it('stays inert until activated, then loads once however often it is activated', async () => {
    const host = createFakeRuneOverrideHost();
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    await flush();
    expect(host.state.calls).toEqual([]);
    expect(runtime.getState().enabled).toBe(false);

    runtime.activate();
    runtime.activate();
    await flush();
    expect([...host.state.calls].sort()).toEqual([
      'loadCurrencyExchangeIds',
      'loadSelection',
      'loadSocketables',
      'loadTradeDictionaries',
    ]);
    expect(host.state.enabledSubscribers).toBe(1);
    expect(runtime.getState().enabled).toBe(true);
  });

  it('notifies subscribers when the catalog arrives later', async () => {
    const host = createFakeRuneOverrideHost({ deferCatalog: true });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    const seen: unknown[] = [];
    runtime.subscribe((state) => seen.push(state.socketables));
    runtime.activate();
    await flush();
    expect(runtime.getState().socketables).toBeUndefined();

    host.resolveCatalog(FALLBACK_POE2_SOCKETABLES, { divine: 'divine' });
    await flush();
    expect(runtime.getState().socketables).toBe(FALLBACK_POE2_SOCKETABLES);
    expect(runtime.getState().currencyExchangeIds).toEqual({ divine: 'divine' });
    expect(seen.at(-1)).toBe(FALLBACK_POE2_SOCKETABLES);
  });

  it('keeps a group the user edited before the saved selection arrived', async () => {
    const host = createFakeRuneOverrideHost({
      stored: { weaponKey: 'fire_flat', weaponTier: 'greater', armourKey: 'ward_flat' },
      deferSelection: true,
    });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    runtime.activate();
    runtime.updateSelection({ weaponRune: { type: 'none', tier: 'perfect' } });

    host.resolveSelection();
    await flush();
    expect(runtime.getState().selection.weaponRune).toEqual({ type: 'none', tier: 'perfect' });
    expect(runtime.getState().selection.armourRune).toEqual({ type: 'flat_ward', tier: 'perfect' });
    // 載入前那次寫入帶的是預設防具；合併後重新寫入，下次開頁仍是已存的符文保護
    expect(host.state.saved.at(-1)).toMatchObject({ weaponKey: 'none', armourKey: 'ward_flat' });
  });

  it('starts from the saved selection, migrating legacy keys', async () => {
    const host = createFakeRuneOverrideHost({ stored: { weaponKey: 'auto_phys' } });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    runtime.activate();
    await flush();
    expect(runtime.getState().selection.weaponRune.type).toBe('phys_percent');
    expect(runtime.getState().selection.armourRune).toEqual(DEFAULT_UI_RUNE_SELECTION.armourRune);
  });

  it('shares an edit with every subscriber in the tab and writes it through', async () => {
    const host = createFakeRuneOverrideHost();
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    runtime.activate();
    await flush();
    const results: string[] = [];
    const board: string[] = [];
    runtime.subscribe((s) => results.push(s.selection.armourRune.type));
    runtime.subscribe((s) => board.push(s.selection.armourRune.type));

    runtime.updateSelection({ armourRune: { type: 'block_percent', tier: 'perfect' } });
    expect(results).toEqual(['block_percent']);
    expect(board).toEqual(['block_percent']);
    expect(host.state.saved.at(-1)).toMatchObject({ armourKey: 'block_15' });
  });

  it('ignores writes made by other tabs after hydration', async () => {
    const host = createFakeRuneOverrideHost({ stored: { armourKey: 'def_pct' } });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    runtime.activate();
    await flush();
    host.state.stored = { armourKey: 'ward_pct' };
    await flush();
    expect(runtime.getState().selection.armourRune.type).toBe('def_percent');
  });

  it('follows the enableItemNormalizer preference live', async () => {
    const host = createFakeRuneOverrideHost();
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    const seen: boolean[] = [];
    runtime.subscribe((s) => seen.push(s.enabled));
    runtime.activate();
    await flush();
    host.setEnabled(false);
    expect(runtime.getState().enabled).toBe(false);
    host.setEnabled(true);
    expect(seen.slice(-2)).toEqual([false, true]);

    runtime.dispose();
    expect(host.state.enabledSubscribers).toBe(0);
  });

  it('never reports enabled when the module is switched off, even before the preference arrives', async () => {
    const host = createFakeRuneOverrideHost({ enabled: false });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    const seen: boolean[] = [];
    runtime.subscribe((s) => seen.push(s.enabled));
    runtime.activate();
    await flush();
    expect(seen).not.toContain(true);
    expect(runtime.getState().enabled).toBe(false);
  });
});

describe('useRuneOverride sidebar adapter (issue #110)', () => {
  it('stays completely inert when active is false', async () => {
    const host = createFakeRuneOverrideHost();
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    const scope = effectScope();
    const state = scope.run(() => useRuneOverride('poe2', { active: false, runtime }))!;
    await flush();

    expect(host.state.calls).toEqual([]);
    expect(host.state.enabledSubscribers).toBe(0);
    expect(state.enabled.value).toBe(false);

    // 即使執行期被其他介面啟用，active: false 的側邊欄仍保持停用
    runtime.activate();
    await flush();
    expect(state.enabled.value).toBe(false);
    scope.stop();
  });

  it('tracks live preference, selection, and catalog updates, and unsubscribes on scope dispose', async () => {
    const host = createFakeRuneOverrideHost({ deferCatalog: true });
    const runtime = createRuneOverrideRuntime({ version: 'poe2', host });
    const scope = effectScope();
    const state = scope.run(() => useRuneOverride('poe2', { runtime }))!;
    await flush();

    expect(state.enabled.value).toBe(true);
    expect(state.socketables.value).toBeUndefined();

    host.resolveCatalog(FALLBACK_POE2_SOCKETABLES, { divine: 'divine' });
    await flush();
    expect(state.socketables.value).toBe(FALLBACK_POE2_SOCKETABLES);
    expect(state.currencyExchangeIds.value).toEqual({ divine: 'divine' });

    runtime.updateSelection({ armourRune: { type: 'block_percent', tier: 'perfect' } });
    expect(state.selection.value.armourRune.type).toBe('block_percent');

    host.setEnabled(false);
    expect(state.enabled.value).toBe(false);

    scope.stop();
    host.setEnabled(true);
    runtime.updateSelection({ armourRune: { type: 'none', tier: 'perfect' } });
    expect(state.enabled.value).toBe(false);
    expect(state.selection.value.armourRune.type).toBe('block_percent');
  });
});
