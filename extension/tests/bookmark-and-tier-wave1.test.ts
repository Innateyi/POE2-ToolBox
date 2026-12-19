// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';
import TierDropdownHost from '@/components/injected/TierDropdownHost.vue';
import { clearTierSlots, syncTierSlots } from '@/utils/tier-slot-registry';

function compileScopedCss(filePath: string, scopeId = 'data-v-test1234'): string {
  const source = readFileSync(filePath, 'utf8');
  const { descriptor } = parse(source, { filename: filePath });
  return descriptor.styles
    .map(
      (style) =>
        compileStyle({
          source: style.content,
          filename: filePath,
          id: scopeId,
          scoped: Boolean(style.scoped),
        }).code,
    )
    .join('\n');
}

describe('Issue #62: Scoped CSS :deep(), search collapse debounce, and TierDropdownHost purity', () => {
  afterEach(() => {
    vi.useRealTimers();
    clearTierSlots();
  });

  it('compiles BookmarkPane and BookmarkFolderNode scoped CSS so child/grandchild selectors match without parent data-v suffix', () => {
    const paneCss = compileScopedCss('components/sidebar/BookmarkPane.vue', 'data-v-pane');
    expect(paneCss).toContain('.bookmark-pane[data-v-pane] [data-dnd-placeholder]');
    expect(paneCss).toContain('.bookmark-pane[data-v-pane] .bookmark-row-item[data-dnd-dragging]');
    expect(paneCss).toContain(
      '.bookmark-pane[data-v-pane]:has(.drag-trash-zone.drag-hover) .bookmark-row-item[data-dnd-placeholder]',
    );
    expect(paneCss).toMatch(
      /\.bookmark-pane\[data-v-pane\]:has\(\.drag-trash-zone\.drag-hover\)\s+\.group-container\.dragging-subtree-origin:not\(\[data-dnd-dragging\]\) > \.group-header-row/,
    );
    expect(paneCss).not.toContain('.bookmark-row-item[data-dnd-placeholder][data-v-pane]');
    expect(paneCss).not.toContain('.group-header-row[data-v-pane]');

    const folderCss = compileScopedCss(
      'components/sidebar/BookmarkFolderNode.vue',
      'data-v-folder',
    );
    expect(folderCss).toContain(
      '.group-container.drop-indicator-inside > .group-header-row[data-v-folder] .lucide-folder',
    );
    expect(folderCss).not.toContain('.lucide-folder[data-v-folder]');
  });

  it('does not expand collapsed bookmark folders until the 150ms search debounce commits', async () => {
    vi.useFakeTimers();
    const model = createFakeBookmarkModel({
      groups: [
        { id: 'g1', name: 'Currency', order: 0 },
        { id: 'g2', name: 'Belts', order: 1 },
      ],
      bookmarks: [
        {
          id: 'b1',
          groupId: 'g1',
          name: 'Divine Orb',
          url: 'https://example.com/1',
          order: 0,
          searchRecordId: 'sr-1',
        },
        {
          id: 'b2',
          groupId: 'g2',
          name: 'Mageblood',
          url: 'https://example.com/2',
          order: 0,
          searchRecordId: 'sr-2',
        },
      ],
    });
    const workspace = createBookmarkWorkspace(createFakeBookmarkWorkspaceHost(), {
      version: 'poe1',
      model,
    });
    await workspace.start();
    await workspace.tree.collapseAll();
    expect(workspace.tree.isGroupCollapsed('g1')).toBe(true);
    expect(workspace.tree.isGroupCollapsed('g2')).toBe(true);

    // First keystroke: before 150ms debounce, collapsed folders stay collapsed alongside unfiltered dataset
    workspace.tree.search.query.value = 'Mage';
    await nextTick();
    expect(workspace.tree.isGroupCollapsed('g1')).toBe(true);
    expect(workspace.tree.isGroupCollapsed('g2')).toBe(true);
    expect(workspace.tree.filteredGroups.value).toHaveLength(2);

    // After 150ms debounce commits: filtered results and auto-expand update together
    vi.advanceTimersByTime(150);
    await nextTick();
    expect(workspace.tree.filteredGroups.value.map((g) => g.id)).toEqual(['g2']);
    expect(workspace.tree.isGroupCollapsed('g2')).toBe(false);

    workspace.dispose();
  });

  describe('TierDropdownHost pure render & slot pruning', () => {
    let hostContainer: HTMLElement;
    let slotTarget: HTMLElement;
    let app: App | null = null;

    beforeEach(() => {
      clearTierSlots();
      hostContainer = document.createElement('div');
      slotTarget = document.createElement('div');
      document.body.appendChild(hostContainer);
      document.body.appendChild(slotTarget);
    });

    afterEach(() => {
      app?.unmount();
      app = null;
      hostContainer?.remove();
      slotTarget?.remove();
      clearTierSlots();
    });

    it('renders without mutating slotTuningMap and prunes tuning/open state when slots disappear', async () => {
      const demoState = reactive({
        tierMenuSlotKey: null as string | null,
        tierTriggerSlotKey: null as string | null,
        affixMode: false,
        affixHoveredModId: null as string | null,
      });

      const onSelect = vi.fn();
      const slotDesc = {
        key: 'slot-1',
        targetEl: slotTarget,
        items: [
          { id: 't1', type: 'tier' as const, label: 'T1', valMin: '100', valMax: '109' },
          { id: 't2', type: 'tier' as const, label: 'T2', valMin: '90', valMax: '99' },
        ],
        onSelect,
      };
      syncTierSlots([slotDesc]);

      app = createApp({
        render: () => h(TierDropdownHost, { demoState }),
      });
      app.mount(hostContainer);
      await nextTick();

      const trigger = slotTarget.querySelector<HTMLButtonElement>('[data-tier-slot-key="slot-1"]');
      expect(trigger).not.toBeNull();
      expect(trigger?.getAttribute('data-tier-active')).toBeNull();

      // Open menu via demoState, click a tier to populate slotTuningMap and mark slot active
      trigger!.click();
      await nextTick();
      await new Promise((r) => setTimeout(r, 40));
      await nextTick();
      const menuContent = document.body.querySelector<HTMLElement>(
        '[data-slot="dropdown-menu-content"]',
      );
      expect(menuContent).not.toBeNull();
      const tierItem = menuContent!.querySelector<HTMLElement>('[data-slot="tier-row"]');
      expect(tierItem).not.toBeNull();
      tierItem!.click();
      await nextTick();
      expect(onSelect).toHaveBeenCalled();
      expect(trigger?.getAttribute('data-tier-active')).toBe('true');

      // Remove slot-1 and re-add slot-1: pruned tuning must not carry over
      syncTierSlots([]);
      await nextTick();
      expect(slotTarget.querySelector('[data-tier-slot-key="slot-1"]')).toBeNull();

      syncTierSlots([slotDesc]);
      await nextTick();
      const reopenedTrigger = slotTarget.querySelector<HTMLButtonElement>(
        '[data-tier-slot-key="slot-1"]',
      );
      expect(reopenedTrigger?.getAttribute('data-tier-active')).toBeNull();
    });

    it('never calls usePageGuide() inside computed() in TierDropdownHost or FilterPane', () => {
      const tierSource = readFileSync('components/injected/TierDropdownHost.vue', 'utf8');
      const filterSource = readFileSync('components/sidebar/FilterPane.vue', 'utf8');
      expect(tierSource).not.toMatch(/computed\s*\([^)]*usePageGuide\s*\(/);
      expect(filterSource).not.toMatch(/computed\s*\([^)]*usePageGuide\s*\(/);
    });
  });
});
