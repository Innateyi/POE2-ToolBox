import { onScopeDispose, type Ref } from 'vue';
import { listenPoeEvent } from '@/utils/event-contracts';

export interface SidebarExternalCommandsOptions {
  isCollapsed: Readonly<Ref<boolean>>;
  toggleCollapse: () => void;
  /** 頁面導覽會自己控制側邊欄，進行中不理會快捷鍵 */
  canToggle: () => boolean;
  /** 切到搜尋結果看板；看板分頁沒啟用時回傳 false */
  selectResultBoardTab: () => boolean;
}

/**
 * 側邊欄以外送進來、要展開或收合側邊欄的指令：
 * 官方結果數旁的看板捷徑，以及展開／收合快捷鍵。
 */
export function useSidebarExternalCommands(options: SidebarExternalCommandsOptions): void {
  const { isCollapsed, toggleCollapse, canToggle, selectResultBoardTab } = options;
  const stops = [
    listenPoeEvent('poexd-open-result-board', () => {
      if (!selectResultBoardTab()) return;
      if (isCollapsed.value) toggleCollapse();
    }),
    listenPoeEvent('poexd-toggle-sidebar', () => {
      if (canToggle()) toggleCollapse();
    }),
  ];
  onScopeDispose(() => stops.forEach((stop) => stop()));
}
