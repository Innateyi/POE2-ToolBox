// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { effectScope, shallowRef } from 'vue';
import { useSidebarExternalCommands } from '@/components/sidebar/composables/useSidebarExternalCommands';
import { dispatchPoeEvent } from '@/utils/event-contracts';

function setup({ collapsed = true, guideIdle = true, boardVisible = true } = {}) {
  const isCollapsed = shallowRef(collapsed);
  const toggleCollapse = vi.fn(() => {
    isCollapsed.value = !isCollapsed.value;
  });
  const selectResultBoardTab = vi.fn(() => boardVisible);
  const scope = effectScope();
  scope.run(() =>
    useSidebarExternalCommands({
      isCollapsed,
      toggleCollapse,
      canToggle: () => guideIdle,
      selectResultBoardTab,
    }),
  );
  return { isCollapsed, toggleCollapse, selectResultBoardTab, stop: () => scope.stop() };
}

describe('useSidebarExternalCommands', () => {
  it('toggles the sidebar on the hotkey command, both ways', () => {
    const { isCollapsed, stop } = setup();
    dispatchPoeEvent('poexd-toggle-sidebar');
    expect(isCollapsed.value).toBe(false);
    dispatchPoeEvent('poexd-toggle-sidebar');
    expect(isCollapsed.value).toBe(true);
    stop();
  });

  it('ignores the hotkey while the page guide controls the sidebar', () => {
    const { toggleCollapse, stop } = setup({ guideIdle: false });
    dispatchPoeEvent('poexd-toggle-sidebar');
    expect(toggleCollapse).not.toHaveBeenCalled();
    stop();
  });

  it('opens the result board and expands only when the board tab is available', () => {
    const shown = setup();
    dispatchPoeEvent('poexd-open-result-board');
    expect(shown.selectResultBoardTab).toHaveBeenCalled();
    expect(shown.isCollapsed.value).toBe(false);
    // 已展開時不再收合
    dispatchPoeEvent('poexd-open-result-board');
    expect(shown.isCollapsed.value).toBe(false);
    shown.stop();

    const hidden = setup({ boardVisible: false });
    dispatchPoeEvent('poexd-open-result-board');
    expect(hidden.toggleCollapse).not.toHaveBeenCalled();
    hidden.stop();
  });

  it('stops listening when its scope ends', () => {
    const { toggleCollapse, stop } = setup();
    stop();
    dispatchPoeEvent('poexd-toggle-sidebar');
    expect(toggleCollapse).not.toHaveBeenCalled();
  });
});
