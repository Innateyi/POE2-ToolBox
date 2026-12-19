import {
  getResultBoardRuntime,
  type ResultBoardRuntime,
} from '@/entrypoints/content/logic/result-board-runtime';
import { getPoeVersion } from '@/utils/trade-context';
import {
  createChromeResultBoardWorkspaceHost,
  type ChromeResultBoardWorkspaceHostOptions,
} from './chrome-host';
import { createResultBoardWorkspace, type ResultBoardWorkspace } from './workspace';

export type { ResultBoardWorkspaceHost } from './host';
export { createResultBoardWorkspace, type ResultBoardWorkspace } from './workspace';

const pageWorkspaces = new WeakMap<ResultBoardRuntime, ResultBoardWorkspace>();

/**
 * 本頁共用的 Result Board Workspace（每個 `ResultBoardRuntime` 一份）。
 * 側邊欄看板與官方快速篩選宿主都由這裡取得同一份；`options` 只在第一次建立時生效。
 */
export function getResultBoardWorkspace(
  runtime: ResultBoardRuntime = getResultBoardRuntime(),
  options: ChromeResultBoardWorkspaceHostOptions = {},
): ResultBoardWorkspace {
  let workspace = pageWorkspaces.get(runtime);
  if (!workspace) {
    const version = getPoeVersion();
    workspace = createResultBoardWorkspace(
      createChromeResultBoardWorkspaceHost(runtime, version, options),
      { version },
    );
    pageWorkspaces.set(runtime, workspace);
  }
  return workspace;
}

/** 頁面卸載時結束 Workspace 的響應範圍與所有訂閱 */
export function disposeResultBoardWorkspace(
  runtime: ResultBoardRuntime = getResultBoardRuntime(),
): void {
  pageWorkspaces.get(runtime)?.dispose();
  pageWorkspaces.delete(runtime);
}
