// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import Sidebar from '@/components/Sidebar.vue';
import SidebarPane from '@/components/sidebar/layout/SidebarPane.vue';
import { cleanupTrackedVueResources, flushPromises, mountVue } from './helpers/vue-test';

vi.mock('@/components/sidebar/BookmarkPane.vue', () => ({
  default: defineComponent({ name: 'StubBookmarkPane', setup: () => () => h('div') }),
}));
vi.mock('@/components/sidebar/FilterPane.vue', () => ({
  default: defineComponent({ name: 'StubFilterPane', setup: () => () => h('div') }),
}));
vi.mock('@/components/sidebar/HistoryPane.vue', () => ({
  default: defineComponent({ name: 'StubHistoryPane', setup: () => () => h('div') }),
}));
vi.mock('@/components/sidebar/SettingsPane.vue', () => ({
  default: defineComponent({ name: 'StubSettingsPane', setup: () => () => h('div') }),
}));

vi.mock('@/utils/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/preferences')>();
  return {
    ...actual,
    getPreferences: vi.fn(async (version: 'poe1' | 'poe2') =>
      actual.createPreferencesModule(version, actual.createInMemoryPreferencesStorage()),
    ),
  };
});

describe('Unified Responsive Design Contract: Header & Toolbars', () => {
  const bookmarkPaneSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf8');
  const historyPaneSource = readFileSync('components/sidebar/HistoryPane.vue', 'utf8');
  const statGroupToolbarSource = readFileSync(
    'components/sidebar/stat-group-templates/StatGroupTemplateToolbar.vue',
    'utf8',
  );
  const pobBuildPaneSource =
    readFileSync('components/sidebar/pob-build/PobBuildPane.vue', 'utf8') +
    readFileSync('components/sidebar/pob-build/PobBuildToolbar.vue', 'utf8');
  const searchEntrySettingsPopoverSource = readFileSync(
    'components/sidebar/SearchEntrySettingsPopover.vue',
    'utf8',
  );
  const toggleIndexSource = readFileSync('components/ui/toggle/index.ts', 'utf8');
  const mainCssSource = readFileSync('assets/main.css', 'utf8');

  beforeEach(() => {
    vi.stubGlobal('chrome', {
      runtime: {
        getURL: vi.fn((p: string) => p),
        getManifest: vi.fn(() => ({ version: '2.3.4' })),
      },
      storage: {
        local: {
          get: vi.fn(async () => ({ isCollapsed: false, activeTab: 'bookmark' })),
          set: vi.fn(async () => {}),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    });
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.unstubAllGlobals();
  });

  describe('1. Sidebar Top Header & Tab Title (Item 1)', () => {
    it('renders mounted Sidebar header with @container inline-size, dynamic manifest version, and non-wrapping active-tab-title', async () => {
      const { container } = mountVue(Sidebar);
      await flushPromises();

      const sidebarContent = container.querySelector<HTMLElement>('.sidebar-content')!;
      expect(sidebarContent).not.toBeNull();
      expect(sidebarContent.className).toContain('@container');
      expect(sidebarContent.className).toContain('min-w-0');
      expect(sidebarContent.style.containerType).toBe('inline-size');

      const headerLeft = container.querySelector<HTMLElement>('.header-left')!;
      expect(headerLeft.className).toContain('min-w-0');
      expect(headerLeft.className).toContain('overflow-hidden');

      const title = container.querySelector<HTMLElement>('.pxd-header-title')!;
      const version = container.querySelector<HTMLElement>('.pxd-header-version')!;
      expect(title.textContent?.trim()).toBe('PoeXD');
      expect(version.textContent?.trim()).toBe('v2.3.4');

      const tabTitle = container.querySelector<HTMLElement>('.active-tab-title')!;
      expect(tabTitle.className).toContain('whitespace-nowrap');
      expect(tabTitle.className).toContain('truncate');
      expect(tabTitle.getAttribute('title')).toBe(tabTitle.textContent?.trim());
    });

    it('defines container queries in main.css to hide version and title on small container widths', () => {
      expect(mainCssSource).toMatch(
        /@container\s*\(max-width:\s*320px\)\s*\{\s*\.pxd-header-version\s*\{\s*display:\s*none\s*!important;\s*\}\s*\}/,
      );
      expect(mainCssSource).toMatch(
        /@container\s*\(max-width:\s*250px\)\s*\{\s*\.pxd-header-title\s*\{\s*display:\s*none\s*!important;\s*\}\s*\}/,
      );
    });
  });

  describe('2. SidebarPane Container & Fixed Slot Boundary (Items 1 & 2)', () => {
    it('renders mounted SidebarPane with @container inline-size and constrained fixed slot', async () => {
      const { container } = mountVue(SidebarPane, {
        slots: {
          fixed: () => h('div', { 'data-test': 'fixed-toolbar' }, 'Toolbar'),
          scroll: () => h('div', { 'data-test': 'scroll-body' }, 'Body'),
        },
      });
      await flushPromises();

      const pane = container.querySelector<HTMLElement>('[data-slot="sidebar-pane"]')!;
      expect(pane).not.toBeNull();
      expect(pane.className).toContain('@container');
      expect(pane.style.containerType).toBe('inline-size');

      const fixedSlot = container.querySelector<HTMLElement>('[data-slot="sidebar-pane-fixed"]')!;
      expect(fixedSlot).not.toBeNull();
      expect(fixedSlot.className).toContain('min-w-0');
      expect(fixedSlot.className).toContain('w-full');
      expect(fixedSlot.className).toContain('pt-[var(--pxd-space-md)]');
      expect(fixedSlot.className).toContain('pb-0');
    });
  });

  describe('3. BookmarkPane Top Controls Toolbar (Item 2)', () => {
    it('constrains top toolbar row with w-full max-w-full min-w-0 and allows primary button to shrink', () => {
      expect(bookmarkPaneSource).toMatch(
        /class="flex items-center gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\] w-full max-w-full min-w-0"/,
      );
      expect(bookmarkPaneSource).toMatch(
        /<Button[^>]*class="min-w-0 flex-1 font-bold"[\s\S]*?<FolderPlus \/>/,
      );
    });

    it('provides FolderPlus icon and pxd-toolbar-btn-text label without redundant ml-1.5', () => {
      expect(bookmarkPaneSource).toMatch(
        /<FolderPlus \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
    });

    it('provides ChevronsUpDown icon and pxd-toolbar-btn-text label without redundant ml-1.5', () => {
      expect(bookmarkPaneSource).toMatch(
        /<ChevronsUpDown \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
    });
  });

  describe('4. History, PoB Build, and Affix Group Top Controls (Item 3)', () => {
    it('HistoryPane: constrains top row with search input and keeps recording toggle + Clear All inside the ⋮ menu', () => {
      expect(historyPaneSource).toMatch(
        /class="flex items-center justify-between gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\] w-full min-w-0"/,
      );
      expect(historyPaneSource).toContain('data-history-search');
      expect(historyPaneSource).toContain('data-history-action="toggle-recording"');
      expect(historyPaneSource).toMatch(
        /<DropdownMenuItem[\s\S]*?<Trash2 class="text-destructive" \/>[\s\S]*?<\/DropdownMenuItem>/,
      );
    });

    it('PobBuildPane: constrains toolbar, keeps primary button shrinkable, avoids redundant ml-1.5, and marks icon button shrink-0', () => {
      expect(pobBuildPaneSource).toMatch(
        /<Button[^>]*class="min-w-0 flex-1 font-bold"[\s\S]*?data-pob-build-add/,
      );
      expect(pobBuildPaneSource).toMatch(
        /<Plus \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
      expect(pobBuildPaneSource).toMatch(
        /<ChevronsDownUp \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
      expect(pobBuildPaneSource).toMatch(
        /size="icon-sm"[\s\S]*?class="shrink-0"[\s\S]*?data-pob-build-search-toggle/,
      );
    });

    it('StatGroupTemplateToolbar: constrains toolbar, equips Save Current with BookmarkPlus and Undo with Undo2 and responsive labels', () => {
      expect(statGroupToolbarSource).toMatch(
        /class="flex items-center gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\] w-full max-w-full min-w-0"/,
      );
      expect(statGroupToolbarSource).toMatch(
        /<Button[^>]*class="min-w-0 flex-1 font-bold"[\s\S]*?data-test="stat-group-template-save-current"/,
      );
      expect(statGroupToolbarSource).toMatch(
        /<BookmarkPlus \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
      expect(statGroupToolbarSource).toMatch(
        /<Undo2 \/>[\s\S]*?<span class="pxd-toolbar-btn-text truncate">/,
      );
      expect(statGroupToolbarSource).toMatch(
        /size="icon-sm"[\s\S]*?class="shrink-0"[\s\S]*?data-test="stat-group-template-search-toggle"/,
      );
      expect(statGroupToolbarSource).toMatch(
        /size="icon-sm"[\s\S]*?class="shrink-0"[\s\S]*?data-test="stat-group-template-menu"/,
      );
    });

    it('assets/main.css: defines scale-aware em container query hiding pxd-toolbar-btn-text on small widths', () => {
      expect(mainCssSource).toMatch(
        /@container\s*\(max-width:\s*23em\)\s*\{\s*\.pxd-toolbar-btn-text\s*\{\s*display:\s*none\s*!important;\s*\}\s*\}/,
      );
    });
  });

  describe('5. Search Entry Click Action & Toggle Variants (Item 4)', () => {
    it('toggleVariants defines whitespace-nowrap to prevent text wrapping inside toggles', () => {
      expect(toggleIndexSource).toContain('whitespace-nowrap');
    });

    it('SearchEntrySettingsPopover searchEntryClickAction ToggleGroupItem has whitespace-nowrap, overflow-hidden, and truncate', () => {
      expect(searchEntrySettingsPopoverSource).toMatch(
        /<ToggleGroupItem[\s\S]*?class="flex-1 px-1 whitespace-nowrap overflow-hidden"[\s\S]*?<span class="truncate block w-full text-center">/,
      );
    });
  });

  describe('6. Unified Spacing Contract: 3 Vertical Gaps Across Panes', () => {
    it('Gap 2 (Controls toolbar bottom to separator): Bookmark, History, and StatGroup all use pb-[var(--pxd-space-md)] and mb-only Separator', () => {
      // BookmarkPane
      expect(bookmarkPaneSource).toMatch(
        /class="flex items-center gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\]/,
      );
      expect(bookmarkPaneSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
      expect(bookmarkPaneSource).not.toMatch(/<Separator class="my-\[var\(--pxd-space-md\)\]"/);

      // HistoryPane
      expect(historyPaneSource).toMatch(
        /class="flex items-center justify-between gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\]/,
      );
      expect(historyPaneSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
      expect(historyPaneSource).not.toMatch(/<Separator class="my-\[var\(--pxd-space/);

      // StatGroupTemplateToolbar
      expect(statGroupToolbarSource).toMatch(
        /class="flex items-center gap-\[var\(--pxd-space-sm\)\] pb-\[var\(--pxd-space-md\)\]/,
      );
      expect(statGroupToolbarSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
      expect(statGroupToolbarSource).not.toMatch(/<Separator class="my-\[var\(--pxd-space/);
    });

    it('Gap 3 (Separator to content area): Bookmark, History, and StatGroup all space content with var(--pxd-space-md)', () => {
      // Separators have mb-[var(--pxd-space-md)]
      expect(bookmarkPaneSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
      expect(bookmarkPaneSource).toMatch(/bookmark-accordion-list[^"]*pt-0/);
      expect(bookmarkPaneSource).not.toMatch(
        /bookmark-accordion-list[^"]*pt-\[var\(--pxd-space-xs\)\]/,
      );

      expect(historyPaneSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
      expect(statGroupToolbarSource).toMatch(/<Separator class="mb-\[var\(--pxd-space-md\)\]" \/>/);
    });
  });
});
