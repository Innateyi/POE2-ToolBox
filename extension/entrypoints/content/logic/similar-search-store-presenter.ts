/**
 * Synthetic Store Presenter：找相似（ADR-0020）把批次寫進官方 store 的唯一路徑。
 *
 * 每一批結果經 Cross-World RPC 變成官方 store 裡的一個合成 search（`localId` = 前綴 + 批次 key）。
 * 這裡負責組 RPC 請求、「先原地重排、失敗再完整寫入」的退路、使用者自己那個 search 的 `localId`、
 * 最後經官方確認顯示中的批次（committed key），以及 Decision 8 的合成批次啟用旗標。
 * 樂觀更新與失敗回滾留在工作階段；這裡只回報官方是否確認。
 */
import type { RpcOutcome } from '@/utils/cross-world-rpc';
import type { ResultFieldSort, SimilarBatch } from '@/utils/similar-item-search';
import {
  SIMILAR_SEARCH_LOCAL_ID_PREFIX,
  type SimilarBatchItem,
  type SimilarOfficialSort,
  type SimilarShowBatchRequest,
} from '@/utils/similar-search-rpc';
import type { PoeVersion } from '@/utils/trade-context';
import type { SimilarSearchStorePort } from './similar-search-host';

/** 使用者自己的搜尋（不是合成批次）的分頁 key */
export const HOME_BATCH_KEY = 'home';

/** 沒有官方欄位排序：寫空物件讓官方不顯示排序箭頭 */
const NO_OFFICIAL_SORT: SimilarOfficialSort = {};

export const officialSortOf = (fieldSort: ResultFieldSort | undefined): SimilarOfficialSort =>
  fieldSort ? { [fieldSort.field]: fieldSort.direction } : NO_OFFICIAL_SORT;

export const localIdOf = (key: string): string => `${SIMILAR_SEARCH_LOCAL_ID_PREFIX}${key}`;

export class SyntheticStorePresenter {
  private homeLocalId?: string;
  /** 這次執行第一個官方 search id；依 Similarity 排序的那一批沒有自己的 id，用它換藏身處 token */
  private runSearchId?: string;
  private committed: string = HOME_BATCH_KEY;

  constructor(
    private readonly version: PoeVersion,
    private readonly store: SimilarSearchStorePort,
  ) {}

  /** 最後一次經官方確認顯示中的分頁 key（失敗回滾基準與 Decision 8 守衛） */
  get committedKey(): string {
    return this.committed;
  }

  /** 記下官方顯示中的分頁，但不同步啟用旗標（呼叫端接著會更新面板狀態，由它同步） */
  commit(key: string): void {
    this.committed = key;
  }

  /** 官方確認顯示這個分頁：記下並立即同步啟用旗標 */
  confirm(key: string, viewActive: boolean): void {
    this.committed = key;
    this.syncActive(viewActive);
  }

  /** 新的一次執行：忘掉上一次的官方 search id */
  beginRun(): void {
    this.runSearchId = undefined;
  }

  /** 批次的官方 search id：結果看板要略過它（官方會用它換藏身處 token） */
  noteSearchId(searchId: string | undefined): void {
    if (!searchId) return;
    this.runSearchId ??= searchId;
    this.store.visibility.markSearchId(searchId);
  }

  /** 寫入官方 store 之前先暫停結果看板同步過濾，避免 MutationObserver 藏掉新列 */
  markActive(): void {
    this.store.visibility.setActive(true);
  }

  /**
   * 同步合成批次啟用旗標（ADR-0020 Decision 8）：
   * 切進合成批次時立即生效（`viewActive`）；切回使用者搜尋時要等官方確認（committed key 為 home）才恢復。
   */
  syncActive(viewActive: boolean): void {
    this.store.visibility.setActive(this.committed !== HOME_BATCH_KEY || viewActive);
  }

  /**
   * 完整寫入一批（新增或取代同 key 的合成 search）。
   * 執行中寫入新批次時傳 `recordHomeIf`：成功且它回報這次寫入仍有效時，
   * 記下官方原本顯示的使用者自己 search 的 `localId`（回到我的搜尋用）；重排與重建不記。
   */
  async show(
    batch: SimilarBatch,
    league: string,
    options: { sort?: SimilarOfficialSort; recordHomeIf?(): boolean } = {},
  ): Promise<boolean> {
    const request = this.showRequest(batch, league, options.sort ?? NO_OFFICIAL_SORT);
    const outcome = await this.store.rpc.show(request);
    if (!outcome.ok) return false;
    const previous = outcome.data.previousLocalId;
    if (
      options.recordHomeIf?.() === true &&
      this.homeLocalId === undefined &&
      previous &&
      !previous.startsWith(SIMILAR_SEARCH_LOCAL_ID_PREFIX)
    ) {
      this.homeLocalId = previous;
    }
    return true;
  }

  /**
   * 改變一批的順序或官方排序箭頭：先原地重排，不支援或失敗時退回完整寫入。
   * `stillCurrent` 回報呼叫端這次寫入是否已被更新的操作取代，取代時回傳 `stale` 且不再退回；
   * `canFallBack` 為 false 時（例如使用者已切到別的分頁）不退回完整寫入，避免把官方顯示搶回來。
   */
  async rewrite(
    batch: SimilarBatch,
    league: string,
    sort: SimilarOfficialSort,
    guards: { stillCurrent(): boolean; canFallBack?(): boolean },
  ): Promise<boolean | 'stale'> {
    const reorder = this.store.rpc.reorder;
    let ok = false;
    if (reorder && batch.results.length > 0) {
      const outcome = await reorder({
        localId: localIdOf(batch.key),
        resultIds: batch.results.map((result) => result.id),
        sort,
      });
      if (!guards.stillCurrent()) return 'stale';
      ok = outcome.ok;
    }
    if (ok || guards.canFallBack?.() === false) return ok;
    const shown = await this.show(batch, league, { sort });
    return guards.stillCurrent() ? shown : 'stale';
  }

  /** 讓官方顯示指定分頁；home 還沒記下使用者自己的 search 時回傳 undefined（沒有可切換的目標） */
  activate(key: string): Promise<RpcOutcome<null>> | undefined {
    const localId = key === HOME_BATCH_KEY ? this.homeLocalId : localIdOf(key);
    return localId ? this.store.rpc.activate(localId) : undefined;
  }

  /** 移除這些批次的合成 search，並切回使用者自己的 search */
  async removeBatches(keys: readonly string[]): Promise<void> {
    const home = this.homeLocalId;
    this.homeLocalId = undefined;
    if (keys.length === 0) return;
    await this.store.rpc.restore({
      localIds: keys.map(localIdOf),
      ...(home ? { homeLocalId: home } : {}),
    });
  }

  /** 官方搜尋已取代顯示中的合成 search：只移除剩下的批次，不切換顯示 */
  async discardBatches(keys: readonly string[]): Promise<void> {
    this.homeLocalId = undefined;
    if (keys.length > 0) await this.store.rpc.restore({ localIds: keys.map(localIdOf) });
  }

  /** 卸載：官方顯示視為回到使用者自己的搜尋，結果看板恢復 */
  dispose(): void {
    this.committed = HOME_BATCH_KEY;
    this.store.visibility.setActive(false);
  }

  private showRequest(
    batch: SimilarBatch,
    league: string,
    sort: SimilarOfficialSort,
  ): SimilarShowBatchRequest {
    return {
      localId: localIdOf(batch.key),
      realm: this.version === 'poe2' ? 'poe2' : 'pc',
      league,
      searchId: batch.searchId ?? this.runSearchId ?? batch.key,
      items: batch.results.map((result) => result.entry as unknown as SimilarBatchItem),
      total: batch.total,
      inexact: batch.inexact,
      sort,
    };
  }
}
