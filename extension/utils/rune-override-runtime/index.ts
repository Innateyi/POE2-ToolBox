/**
 * 頁面層級的 PoE 2 符文覆寫（Rune Override）執行期（ADR-0027）。
 *
 * 同一個分頁內的結果頁、搜尋結果看板與釘選物品共用同一份執行期：
 * - 只在 PoE 2 且第一次 `activate()` 時才載入資料與訂閱設定（PoE 1 或未啟用時完全不動作）
 * - 載入期間使用者已修改的群組（武器／防具／權杖）不會被稍後到達的儲存值覆蓋
 * - 規格表與通貨交易所 ID 對照到達時通知所有訂閱者重算
 * - 修改即時在本分頁共享並寫入儲存；不監聽其他分頁的寫入（不做跨分頁即時同步）
 * - 「符文覆寫」模組開關（enableItemNormalizer）即時跟隨
 */
import {
  DEFAULT_UI_RUNE_SELECTION,
  materializeRuneSelection,
  parsePersistedRuneSelection,
  serializeRuneSelection,
  type PoE2SocketablesArtifact,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { PoeVersion } from '@/utils/trade-context';
import { createChromeRuneOverrideHost } from './chrome-host';
import type { RuneOverrideHost } from './host';

export type { RuneOverrideHost } from './host';

export interface RuneOverrideRuntimeState {
  readonly selection: RuneOverrideSelection;
  readonly socketables?: PoE2SocketablesArtifact;
  readonly currencyExchangeIds?: Readonly<Record<string, string>>;
  readonly enabled: boolean;
}

export interface RuneOverrideRuntime {
  getState(): RuneOverrideRuntimeState;
  subscribe(listener: (state: RuneOverrideRuntimeState) => void): () => void;
  /** 啟用執行期（可重複呼叫，只會載入一次）；PoE 1 不動作 */
  activate(): void;
  updateSelection(patch: Partial<RuneOverrideSelection>): void;
  dispose(): void;
}

type SelectionGroup = keyof RuneOverrideSelection;

export function createRuneOverrideRuntime(options: {
  version: PoeVersion;
  host: RuneOverrideHost;
}): RuneOverrideRuntime {
  const { version, host } = options;
  const supported = version === 'poe2';
  const listeners = new Set<(state: RuneOverrideRuntimeState) => void>();
  const touched = new Set<SelectionGroup>();
  let state: RuneOverrideRuntimeState = { selection: DEFAULT_UI_RUNE_SELECTION, enabled: false };
  let activated = false;
  let disposed = false;
  let unsubscribeEnabled: (() => void) | undefined;

  const persist = () => {
    void host.saveSelection(serializeRuneSelection(state.selection)).catch(() => undefined);
  };

  const setState = (patch: Partial<RuneOverrideRuntimeState>) => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener(state);
  };

  const hydrateSelection = async () => {
    const stored = parsePersistedRuneSelection(await host.loadSelection().catch(() => null));
    if (disposed || !stored) return;
    const saved = materializeRuneSelection(stored);
    const merged: RuneOverrideSelection = {
      weaponRune: touched.has('weaponRune') ? state.selection.weaponRune : saved.weaponRune,
      armourRune: touched.has('armourRune') ? state.selection.armourRune : saved.armourRune,
      sceptreRune: touched.has('sceptreRune') ? state.selection.sceptreRune : saved.sceptreRune,
    };
    setState({ selection: merged });
    // 載入前已修改過的群組曾以預設值寫入其餘群組；合併後重新寫入，保住其餘群組的已存選擇
    if (touched.size > 0) persist();
  };

  const loadArtifacts = async () => {
    const [socketables, currencyExchangeIds] = await Promise.all([
      host.loadSocketables().catch(() => undefined),
      host.loadCurrencyExchangeIds().catch(() => undefined),
      host.loadTradeDictionaries().catch(() => undefined),
    ]);
    if (disposed) return;
    const patch: { -readonly [K in keyof RuneOverrideRuntimeState]?: RuneOverrideRuntimeState[K] } =
      {};
    if (socketables) patch.socketables = socketables;
    if (currencyExchangeIds && Object.keys(currencyExchangeIds).length > 0) {
      patch.currencyExchangeIds = currencyExchangeIds;
    }
    // 交易字典到達後在地化名稱比對可能改變，因此即使沒有新資料也通知重算
    setState(patch);
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activate() {
      if (!supported || activated || disposed) return;
      activated = true;
      // enabled 只採用偏好設定回報的值，避免模組已關閉時先短暫顯示覆寫結果
      unsubscribeEnabled = host.subscribeEnabled((enabled) => {
        if (!disposed && enabled !== state.enabled) setState({ enabled });
      });
      void hydrateSelection();
      void loadArtifacts();
    },
    updateSelection(patch) {
      if (!supported || disposed) return;
      for (const group of Object.keys(patch) as SelectionGroup[]) {
        if (patch[group]) touched.add(group);
      }
      setState({ selection: { ...state.selection, ...patch } });
      persist();
    },
    dispose() {
      disposed = true;
      unsubscribeEnabled?.();
      unsubscribeEnabled = undefined;
      listeners.clear();
    },
  };
}

const pageRuntimes = new Map<PoeVersion, RuneOverrideRuntime>();

/** 本頁（同一個 JS world）共用的執行期；結果頁與側邊欄預設都使用這一份 */
export function getPageRuneOverrideRuntime(version: PoeVersion): RuneOverrideRuntime {
  let runtime = pageRuntimes.get(version);
  if (!runtime) {
    runtime = createRuneOverrideRuntime({ version, host: createChromeRuneOverrideHost(version) });
    pageRuntimes.set(version, runtime);
  }
  return runtime;
}
