/**
 * 測試與開發用的記憶體內 Rune Override host。
 *
 * 預設所有載入立即完成；`deferSelection`／`deferCatalog` 可讓測試控制資料到達的時機。
 */
import type { PersistedRuneSelection, PoE2SocketablesArtifact } from '@/utils/poe2-item-normalizer';
import type { RuneOverrideHost } from './host';

type HostCall =
  | 'loadSelection'
  | 'loadSocketables'
  | 'loadCurrencyExchangeIds'
  | 'loadTradeDictionaries';

export interface FakeRuneOverrideHostState {
  stored: unknown;
  enabled: boolean;
  saved: PersistedRuneSelection[];
  calls: HostCall[];
  enabledSubscribers: number;
}

export interface FakeRuneOverrideHost extends RuneOverrideHost {
  readonly state: FakeRuneOverrideHostState;
  setEnabled(enabled: boolean): void;
  resolveSelection(): void;
  resolveCatalog(
    socketables?: PoE2SocketablesArtifact,
    currencyExchangeIds?: Readonly<Record<string, string>>,
  ): void;
}

export function createFakeRuneOverrideHost(
  init: {
    stored?: unknown;
    enabled?: boolean;
    socketables?: PoE2SocketablesArtifact;
    currencyExchangeIds?: Readonly<Record<string, string>>;
    deferSelection?: boolean;
    deferCatalog?: boolean;
  } = {},
): FakeRuneOverrideHost {
  const state: FakeRuneOverrideHostState = {
    stored: init.stored ?? null,
    enabled: init.enabled ?? true,
    saved: [],
    calls: [],
    enabledSubscribers: 0,
  };
  const enabledListeners = new Set<(enabled: boolean) => void>();
  const selectionGate = Promise.withResolvers<void>();
  const catalogGate = Promise.withResolvers<{
    socketables?: PoE2SocketablesArtifact;
    currencyExchangeIds?: Readonly<Record<string, string>>;
  }>();
  if (!init.deferSelection) selectionGate.resolve();
  if (!init.deferCatalog) {
    catalogGate.resolve({
      socketables: init.socketables,
      currencyExchangeIds: init.currencyExchangeIds,
    });
  }

  return {
    state,
    async loadSelection() {
      state.calls.push('loadSelection');
      // 與真實儲存一致：讀取在呼叫當下發出，之後的寫入不影響這次結果
      const snapshot = state.stored;
      await selectionGate.promise;
      return snapshot;
    },
    async saveSelection(selection) {
      state.saved.push(selection);
      state.stored = selection;
    },
    subscribeEnabled(listener) {
      enabledListeners.add(listener);
      state.enabledSubscribers = enabledListeners.size;
      listener(state.enabled);
      return () => {
        enabledListeners.delete(listener);
        state.enabledSubscribers = enabledListeners.size;
      };
    },
    async loadSocketables() {
      state.calls.push('loadSocketables');
      return (await catalogGate.promise).socketables;
    },
    async loadCurrencyExchangeIds() {
      state.calls.push('loadCurrencyExchangeIds');
      return (await catalogGate.promise).currencyExchangeIds;
    },
    async loadTradeDictionaries() {
      state.calls.push('loadTradeDictionaries');
      await catalogGate.promise;
    },
    setEnabled(enabled) {
      state.enabled = enabled;
      for (const listener of [...enabledListeners]) listener(enabled);
    },
    resolveSelection: () => selectionGate.resolve(),
    resolveCatalog: (socketables, currencyExchangeIds) =>
      catalogGate.resolve({ socketables, currencyExchangeIds }),
  };
}
