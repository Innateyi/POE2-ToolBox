/**
 * 頁面 Rune Override 執行期與瀏覽器環境之間的介面（host seam）。
 *
 * 執行期只透過這個介面讀寫持久化選擇、訂閱「符文覆寫」模組開關與載入靜態資料；
 * 正式環境使用 `createChromeRuneOverrideHost`，測試使用記憶體內的 `createFakeRuneOverrideHost`。
 */
import type { PersistedRuneSelection, PoE2SocketablesArtifact } from '@/utils/poe2-item-normalizer';

export interface RuneOverrideHost {
  /** 讀取已儲存的原始選擇（未解析；無資料時回傳 null） */
  loadSelection(): Promise<unknown>;
  /** 寫入目前選擇（只寫，不廣播給其他分頁） */
  saveSelection(selection: PersistedRuneSelection): Promise<void>;
  /** 訂閱 `enableItemNormalizer`；回傳取消訂閱函式 */
  subscribeEnabled(listener: (enabled: boolean) => void): () => void;
  loadSocketables(): Promise<PoE2SocketablesArtifact | undefined>;
  loadCurrencyExchangeIds(): Promise<Readonly<Record<string, string>> | undefined>;
  /** 預載交易字典（供在地化增幅名稱比對）；完成即可，不回傳資料 */
  loadTradeDictionaries(): Promise<void>;
}
