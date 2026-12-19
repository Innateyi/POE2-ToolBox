// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { pobPageLocation } from '@/components/sidebar/pob-workspace/fake-host';
import { createPobWorkspace } from '@/components/sidebar/pob-workspace/workspace';
import { createPobBuildStore } from '@/utils/pob-build-store';
import { encodeQueryToGzipBase64Url } from '@/utils/trade-url-codec';
import {
  createPobWorkspaceDeps,
  flushPromises,
  pobBuildXml,
  pobRowByLabel,
  toPobCode,
} from './helpers/pob-workspace-fixtures';

async function setup() {
  const deps = createPobWorkspaceDeps();
  const workspace = createPobWorkspace(deps.host, {
    version: 'poe1',
    store: deps.store,
    dataLoader: deps.dataLoader,
    bookmarks: deps.bookmarks,
    timers: deps.timers,
  });
  expect(await workspace.editing.importDialog.submit(toPobCode(pobBuildXml()))).toBe(true);
  const build = () => workspace.builds.all.value[0];
  const plate = () => pobRowByLabel(build(), 'Plate Vest');
  /** 固定開啟胸甲的預覽並修改草稿 */
  const draftPlate = () => {
    workspace.preview.toggle(build().id, plate().key, 'anchor');
    workspace.preview.updateDraft((draft) => ({ ...draft, pseudo: !plate().pseudo }));
    expect(workspace.preview.isDraftModified.value).toBe(true);
  };
  /** 另一個分頁：同一份本機儲存、各自的 Workspace */
  const openOtherTab = async () => {
    const other = createPobWorkspace(deps.host, {
      version: 'poe1',
      store: createPobBuildStore('poe1', { storage: deps.storage }),
      dataLoader: deps.dataLoader,
      bookmarks: deps.bookmarks,
      timers: deps.timers,
    });
    await other.start();
    return other;
  };
  return { ...deps, workspace, build, plate, draftPlate, openOtherTab };
}

describe('PoB Workspace', () => {
  describe('搜尋草稿與已存條件', () => {
    it('存回草稿：條件寫進本機，草稿清掉', async () => {
      const { workspace, plate, draftPlate, stored } = await setup();
      draftPlate();

      workspace.preview.saveDraft();
      await flushPromises();

      expect(workspace.preview.isDraftModified.value).toBe(false);
      expect(stored()[0].searchSelections[plate().key]).toBeDefined();
      expect(plate().searchCustomized).toBe(true);
    });

    it('移除項目後再放回：先前未存的草稿不會復活', async () => {
      const { workspace, build, plate, draftPlate } = await setup();
      draftPlate();
      const key = plate().key;

      workspace.actions.removeEntry(build().id, key);
      await flushPromises();
      workspace.actions.restoreRemoved(build().id);
      await flushPromises();
      workspace.preview.toggle(build().id, key, 'anchor');

      expect(workspace.preview.isDraftModified.value).toBe(false);
    });

    it('更新代碼後：該 build 先前未存的草稿全部作廢', async () => {
      const { workspace, build, plate, draftPlate } = await setup();
      draftPlate();
      const key = plate().key;

      workspace.editing.importDialog.openUpdate(build());
      expect(await workspace.editing.importDialog.submit(toPobCode(pobBuildXml(98)))).toBe(true);

      // 胸甲仍在新代碼裡，預覽維持開啟
      expect(workspace.preview.active.value?.row.key).toBe(key);
      expect(workspace.preview.isDraftModified.value).toBe(false);
    });

    it('目前頁面不是可存回的搜尋時，存回失敗且草稿保留', async () => {
      const { workspace, host, build, plate, draftPlate } = await setup();
      draftPlate();
      host.state.location = pobPageLocation('https://www.pathofexile.com/trade/search/Standard');

      expect(workspace.actions.saveCurrentSearch(build().id, plate())).toBe(false);
      expect(host.state.toasts.at(-1)?.tone).toBe('error');
      expect(workspace.preview.isDraftModified.value).toBe(true);
    });

    it('刪除 build：確認後才刪，該 build 的草稿一併清掉；取消則保留', async () => {
      const { workspace, host, build, draftPlate, stored } = await setup();
      draftPlate();
      const target = build();

      host.state.confirmAnswer = false;
      expect(await workspace.actions.deleteBuild(target)).toBe(false);
      expect(workspace.builds.all.value).toHaveLength(1);
      expect(workspace.preview.isDraftModified.value).toBe(true);

      host.state.confirmAnswer = true;
      expect(await workspace.actions.deleteBuild(target)).toBe(true);
      await flushPromises();
      expect(host.state.confirms).toHaveLength(2);
      expect(workspace.builds.all.value).toHaveLength(0);
      expect(stored()).toHaveLength(0);
    });
  });

  describe('匯入對話框與重新命名', () => {
    it('代碼無效時對話框保持開啟並顯示錯誤；成功匯入後關閉', async () => {
      const { workspace } = await setup();
      workspace.editing.importDialog.openImport();
      expect(workspace.editing.importDialog.mode.value).toBe('import');

      expect(await workspace.editing.importDialog.submit('not-a-code')).toBe(false);
      expect(workspace.editing.importDialog.isOpen.value).toBe(true);
      expect(workspace.builds.errorKey.value).toBe('pobBuild.error.invalid');

      expect(
        await workspace.editing.importDialog.submit(toPobCode(pobBuildXml()), ' 我的 RF '),
      ).toBe(true);
      expect(workspace.editing.importDialog.isOpen.value).toBe(false);
      expect(workspace.builds.all.value[0].name).toBe('我的 RF');
    });

    it('重新命名：確認後寫回名稱；取消則不變', async () => {
      const { workspace, build, stored } = await setup();
      const original = build().name;
      workspace.editing.startRename(build());
      workspace.editing.setRenameInput('改過的名字');
      workspace.editing.cancelRename();
      workspace.editing.commitRename(build().id);
      expect(build().name).toBe(original);

      workspace.editing.startRename(build());
      workspace.editing.setRenameInput('改過的名字');
      workspace.editing.commitRename(build().id);
      await flushPromises();
      expect(workspace.editing.renamingId.value).toBeNull();
      expect(build().name).toBe('改過的名字');
      expect(stored()[0].name).toBe('改過的名字');
    });
  });

  describe('生命週期與偏好', () => {
    it('start 還原本機 build 後結束載入；dispose 釋放書籤橋接', async () => {
      const deps = await setup();
      const reopened = createPobWorkspace(deps.host, {
        version: 'poe1',
        store: deps.store,
        dataLoader: deps.dataLoader,
        bookmarks: deps.bookmarks,
        timers: deps.timers,
      });
      expect(reopened.builds.isLoading.value).toBe(true);

      await reopened.start();
      expect(reopened.builds.isLoading.value).toBe(false);
      expect(reopened.builds.all.value).toHaveLength(1);
      expect(deps.host.state.initialPageLoadWaits).toBe(1);

      reopened.dispose();
      expect(deps.bookmarks.disposed).toBe(true);
    });

    it('線上搜尋模組關閉時，送主控台的入口跟著關閉', async () => {
      const { workspace } = await setup();
      expect(workspace.builds.liveSearchEnabled.value).toBe(true);
      workspace.setPreferences({ sidebarModuleLiveSearch: false });
      expect(workspace.builds.liveSearchEnabled.value).toBe(false);
    });
  });

  describe('搜尋框', () => {
    it('輸入防抖後才篩選；關閉搜尋框立即清空並還原清單', async () => {
      const { workspace, timers } = await setup();
      workspace.builds.search.open();
      workspace.builds.search.setQuery('xoph');
      expect(workspace.builds.isFiltering.value).toBe(false);

      timers.advanceBy(150);
      expect(workspace.builds.isFiltering.value).toBe(true);
      const rows = workspace.builds.visible.value[0].groups.flatMap((group) => group.rows);
      expect(rows.map((row) => row.label)).toEqual(["Xoph's Heart"]);

      workspace.builds.search.close();
      expect(workspace.builds.search.isVisible.value).toBe(false);
      expect(workspace.builds.search.query.value).toBe('');
      expect(workspace.builds.isFiltering.value).toBe(false);
    });
  });

  describe('跨分頁同步', () => {
    it('另一個分頁移除了這一項：同步後這裡的草稿作廢', async () => {
      const { workspace, build, plate, draftPlate, openOtherTab } = await setup();
      const other = await openOtherTab();
      draftPlate();
      const key = plate().key;

      other.actions.removeEntry(build().id, key);
      await flushPromises();
      expect(workspace.builds.all.value[0].removedCount).toBe(1);
      workspace.actions.restoreRemoved(build().id);
      await flushPromises();
      workspace.preview.toggle(build().id, key, 'anchor');

      expect(workspace.preview.isDraftModified.value).toBe(false);
    });

    it('另一個分頁更新了代碼：同步後這份 build 的草稿全部作廢', async () => {
      const { workspace, build, draftPlate, openOtherTab } = await setup();
      const other = await openOtherTab();
      draftPlate();

      other.editing.importDialog.openUpdate(other.builds.all.value[0]);
      expect(await other.editing.importDialog.submit(toPobCode(pobBuildXml(98)))).toBe(true);
      await flushPromises();

      expect(workspace.preview.active.value?.buildId).toBe(build().id);
      expect(workspace.preview.isDraftModified.value).toBe(false);
    });

    it('另一個分頁把目前頁面的搜尋存回同一項：同步後這裡的草稿作廢', async () => {
      const { workspace, host, build, plate, draftPlate, openOtherTab } = await setup();
      const other = await openOtherTab();
      draftPlate();
      const code = await encodeQueryToGzipBase64Url({ type: 'Plate Vest' });
      host.state.location = pobPageLocation(
        `https://www.pathofexile.com/trade/search/Standard/${code}`,
      );

      expect(other.actions.saveCurrentSearch(build().id, plate())).toBe(true);
      await flushPromises();

      expect(plate().searchOverride).toBe(true);
      expect(workspace.preview.isDraftModified.value).toBe(false);
    });

    it('另一個分頁只勾了完成：已存條件沒變，這裡的草稿保留', async () => {
      const { workspace, build, plate, draftPlate, openOtherTab } = await setup();
      const other = await openOtherTab();
      draftPlate();

      other.actions.toggleDone(build().id, plate().key);
      await flushPromises();

      expect(plate().done).toBe(true);
      expect(workspace.preview.isDraftModified.value).toBe(true);
    });
  });

  describe('項目選單', () => {
    it('較早開啟的選單晚回來的書籤資料夾，不會蓋掉目前選單', async () => {
      const { workspace, bookmarks, build, plate } = await setup();
      const amulet = pobRowByLabel(build(), "Xoph's Heart");
      let resolveFirst!: (folders: Array<{ id: string; name: string; depth: number }>) => void;
      bookmarks.nextFolders = () => new Promise((resolve) => (resolveFirst = resolve));
      workspace.menus.setRowMenuOpen(build().id, plate().key, true);
      bookmarks.nextFolders = async () => [{ id: 'g2', name: 'Rings', depth: 0 }];
      workspace.menus.setRowMenuOpen(build().id, amulet.key, true);
      await flushPromises();

      resolveFirst([{ id: 'g1', name: 'Stale', depth: 0 }]);
      await flushPromises();

      expect(workspace.menus.isRowMenuOpen(build().id, amulet.key)).toBe(true);
      expect(workspace.menus.isRowMenuOpen(build().id, plate().key)).toBe(false);
      expect(workspace.menus.bookmarkFolders.value).toEqual([
        { id: 'g2', name: 'Rings', depth: 0 },
      ]);
    });
  });
});
