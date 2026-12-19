import { readonly, shallowRef, watch, type Ref } from 'vue';
import type { BoardFilterState } from '@/utils/result-board/board-filter-store';
import {
  isBoardLoadPreset,
  triggerBoardLoad,
  type BoardLoadPreset,
} from '@/utils/result-board/board-load-preset';
import type { ResultBoardPrefKey, ResultBoardWorkspaceHost } from './host';

export interface BoardPrefsInput {
  host: ResultBoardWorkspaceHost;
  filters: Readonly<Ref<BoardFilterState>>;
  isDisposed: () => boolean;
}

/**
 * 看板三項本機偏好（批次載入量、隱藏已售出、側邊欄搜尋列）：建立時讀取一次，
 * 使用者在讀回前已自行選擇的鍵不被覆寫（單一競態保護），之後的變更直接寫回 host。
 */
export function createBoardPrefs(input: BoardPrefsInput) {
  const { host, filters, isDisposed } = input;
  const { board, storage } = host;
  const store = board.filters;

  const stored: Partial<Record<ResultBoardPrefKey, unknown>> = {};
  /** 目前這次讀取開始後使用者已寫入的鍵：讀回時不得覆寫（唯一的競態保護） */
  let writtenSinceLoad = new Set<ResultBoardPrefKey>();
  let loadGeneration = 0;
  let sidebarAttached = false;

  const searchVisible = shallowRef(false);

  function write(key: ResultBoardPrefKey, value: unknown): void {
    writtenSinceLoad.add(key);
    stored[key] = value;
    storage.savePref(key, value);
  }

  /** 側邊欄打開時套用已儲存的隱藏已售出與搜尋列狀態（官方直接模式下保留官方面板的設定） */
  function applySidebarPrefs(): void {
    if (typeof stored.hideSold === 'boolean' && filters.value.officialFilterMode !== 'direct') {
      store.setHideSold(stored.hideSold, 'sidebar');
    }
    searchVisible.value = stored.searchVisible === true || filters.value.keyword.trim().length > 0;
  }

  /** 讀取儲存的偏好：建立時讀一次（官方橫條需要批次載入量），每次打開側邊欄再讀一次以反映其他分頁的變更 */
  function hydrate(): void {
    const generation = ++loadGeneration;
    const written = (writtenSinceLoad = new Set());
    void storage
      .loadPrefs()
      .then((data) => {
        if (isDisposed() || generation !== loadGeneration) return;
        for (const key of Object.keys(data) as ResultBoardPrefKey[]) {
          if (!written.has(key)) stored[key] = data[key];
        }
        if (!written.has('loadPreset') && isBoardLoadPreset(stored.loadPreset)) {
          store.setLoadPreset(stored.loadPreset);
        }
        if (sidebarAttached) applySidebarPrefs();
      })
      .catch(() => {});
  }

  hydrate();

  // 有關鍵字時搜尋列一定要看得到（例如從官方面板輸入後才打開側邊欄）
  watch(
    () => filters.value.keyword.trim().length > 0,
    (hasKeyword) => {
      if (hasKeyword) searchVisible.value = true;
    },
  );

  function selectPreset(preset: BoardLoadPreset): void {
    store.setLoadPreset(preset);
    write('loadPreset', preset);
    triggerBoardLoad(board, preset);
  }

  function setHideSold(value: boolean): void {
    store.setHideSold(value, 'sidebar');
    write('hideSold', value);
  }

  function setSearchVisible(visible: boolean): void {
    searchVisible.value = visible;
    write('searchVisible', visible);
  }

  return {
    searchVisible: readonly(searchVisible),
    selectPreset,
    setHideSold,
    setSearchVisible,
    onSidebarAttached(attached: boolean): void {
      sidebarAttached = attached;
      if (!attached) return;
      applySidebarPrefs();
      hydrate();
    },
  };
}
