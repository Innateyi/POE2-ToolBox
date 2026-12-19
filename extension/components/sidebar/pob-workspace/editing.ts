import { computed, readonly, shallowRef } from 'vue';
import type { BuildView } from '../pob-build/pob-build-view';

export interface PobEditingDeps {
  rename(buildId: string, name: string): void;
  importCode(code: string, name?: string): Promise<boolean>;
  updateCode(buildId: string, code: string): Promise<boolean>;
}

export interface PobUpdateTarget {
  id: string;
  name: string;
}

/** Workspace 內部的編輯部件：build 重新命名，以及匯入／更新代碼對話框。 */
export function createPobEditing(deps: PobEditingDeps) {
  const renamingId = shallowRef<string | null>(null);
  const renameInput = shallowRef('');

  const startRename = (build: BuildView) => {
    renamingId.value = build.id;
    renameInput.value = build.name;
  };

  const setRenameInput = (value: string) => {
    renameInput.value = value;
  };

  const commitRename = (buildId: string) => {
    if (renamingId.value !== buildId) return;
    deps.rename(buildId, renameInput.value);
    renamingId.value = null;
  };

  const cancelRename = () => {
    renamingId.value = null;
  };

  const isImportOpen = shallowRef(false);
  /** 對話框以「更新代碼」模式開啟時的目標 build */
  const updateTarget = shallowRef<PobUpdateTarget | null>(null);

  const openImport = () => {
    updateTarget.value = null;
    isImportOpen.value = true;
  };

  const openUpdate = (build: BuildView) => {
    updateTarget.value = { id: build.id, name: build.name };
    isImportOpen.value = true;
  };

  const setImportOpen = (open: boolean) => {
    isImportOpen.value = open;
  };

  /** 送出代碼：更新模式換掉目標 build 的代碼，否則新增一份；成功時關閉對話框 */
  const submit = async (code: string, name?: string): Promise<boolean> => {
    const target = updateTarget.value;
    const trimmedName = name?.trim();
    const ok = target
      ? await deps.updateCode(target.id, code)
      : trimmedName
        ? await deps.importCode(code, trimmedName)
        : await deps.importCode(code);
    if (ok) isImportOpen.value = false;
    return ok;
  };

  return {
    renamingId: readonly(renamingId),
    renameInput: readonly(renameInput),
    startRename,
    setRenameInput,
    commitRename,
    cancelRename,
    importDialog: {
      isOpen: readonly(isImportOpen),
      target: readonly(updateTarget),
      mode: computed(() => (updateTarget.value ? 'update' : 'import') as 'update' | 'import'),
      openImport,
      openUpdate,
      setOpen: setImportOpen,
      submit,
    },
  };
}
