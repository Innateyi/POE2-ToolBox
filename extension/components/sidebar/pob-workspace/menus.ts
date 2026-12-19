import { readonly, shallowRef } from 'vue';
import type { PobBookmarkFolder } from '../pob-build/pob-bookmark-bridge';

const rowId = (buildId: string, key: string) => `${buildId}\u0000${key}`;

/**
 * Workspace 內部的選單部件：項目的「更多動作」選單（含書籤資料夾）、build 的操作選單與整體搜尋設定。
 * 每次開啟項目選單都重新讀資料夾，書籤面板的變動才會反映；較早送出的讀取晚回來時（含同列重開）不覆蓋目前的選單。
 */
export function createPobMenus(listBookmarkFolders: () => Promise<PobBookmarkFolder[]>) {
  const openRowId = shallowRef<string | null>(null);
  const openBuildMenuId = shallowRef<string | null>(null);
  const openSettingsId = shallowRef<string | null>(null);
  /** 書籤資料夾；null 表示載入中 */
  const bookmarkFolders = shallowRef<PobBookmarkFolder[] | null>(null);
  let rowMenuToken = 0;

  const isRowMenuOpen = (buildId: string, key: string) => openRowId.value === rowId(buildId, key);

  const setRowMenuOpen = (buildId: string, key: string, open: boolean) => {
    const id = rowId(buildId, key);
    if (!open) {
      if (openRowId.value === id) {
        rowMenuToken += 1;
        openRowId.value = null;
      }
      return;
    }
    const token = ++rowMenuToken;
    openRowId.value = id;
    bookmarkFolders.value = null;
    void listBookmarkFolders()
      .then((folders) => {
        if (token === rowMenuToken && openRowId.value === id) {
          bookmarkFolders.value = folders;
        }
      })
      .catch(() => {
        if (token === rowMenuToken && openRowId.value === id) {
          bookmarkFolders.value = [];
        }
      });
  };

  const isBuildMenuOpen = (buildId: string) => openBuildMenuId.value === buildId;

  const setBuildMenuOpen = (buildId: string, open: boolean) => {
    if (open) openBuildMenuId.value = buildId;
    else if (openBuildMenuId.value === buildId) openBuildMenuId.value = null;
  };

  const isSettingsOpen = (buildId: string) => openSettingsId.value === buildId;

  const setSettingsOpen = (buildId: string, open: boolean) => {
    if (open) openSettingsId.value = buildId;
    else if (openSettingsId.value === buildId) openSettingsId.value = null;
  };

  /** 標題的懸停操作在選單或設定開啟時保持顯示 */
  const isHeaderActive = (buildId: string) => isBuildMenuOpen(buildId) || isSettingsOpen(buildId);

  const dispose = () => {
    rowMenuToken += 1;
    openRowId.value = null;
    openBuildMenuId.value = null;
    openSettingsId.value = null;
  };

  return {
    bookmarkFolders: readonly(bookmarkFolders),
    isRowMenuOpen,
    setRowMenuOpen,
    isBuildMenuOpen,
    setBuildMenuOpen,
    isSettingsOpen,
    setSettingsOpen,
    isHeaderActive,
    dispose,
  };
}
