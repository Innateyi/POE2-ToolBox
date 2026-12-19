import { onMounted, onUnmounted } from 'vue';
import { createPobBuildStore } from '@/utils/pob-build-store';
import { getPoeVersion } from '@/utils/trade-context';
import { createPobBookmarkBridge } from '../pob-build/pob-bookmark-bridge';
import { defaultPobDataLoader } from '../pob-build/pob-data-loader';
import { createChromePobWorkspaceHost } from './chrome-host';
import type { PobWorkspaceHost } from './host';
import { createPobWorkspace, type PobWorkspace, type PobWorkspaceOptions } from './workspace';

export interface UsePobWorkspaceOptions extends Partial<PobWorkspaceOptions> {
  host?: PobWorkspaceHost;
}

/** 薄的 Vue lifecycle 包裝：建立正式環境 Workspace、掛載時還原、卸載時釋放。 */
export function usePobWorkspace<TAnchor = unknown>(
  options: UsePobWorkspaceOptions = {},
): PobWorkspace<TAnchor> {
  const version = options.version ?? getPoeVersion();
  const workspace = createPobWorkspace<TAnchor>(options.host ?? createChromePobWorkspaceHost(), {
    version,
    store: options.store ?? createPobBuildStore(version),
    dataLoader: options.dataLoader ?? defaultPobDataLoader,
    bookmarks: options.bookmarks ?? createPobBookmarkBridge(version),
    timers: options.timers,
  });

  onMounted(() => {
    void workspace.start();
  });
  onUnmounted(() => {
    workspace.dispose();
  });

  return workspace;
}
