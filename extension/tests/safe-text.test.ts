// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import BookmarkFolderNode from '@/components/sidebar/BookmarkFolderNode.vue';
import { BOOKMARK_PANE_CONTEXT_KEY } from '@/components/sidebar/bookmark-tree';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import { readBookmarkNodeSource } from './helpers/bookmark-node-source';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';
import { flushPromises, mountVue, runInScope, trackCleanup } from './helpers/vue-test';

describe('Shadow DOM anti-translation & BookmarkPane clean template', () => {
  const sidebarLayoutSource = readFileSync('entrypoints/content/logic/sidebar-layout.ts', 'utf8');
  const bookmarkPaneSource = readFileSync('components/sidebar/BookmarkPane.vue', 'utf8');
  const bookmarkNodeSource = readBookmarkNodeSource();

  it('declares createShadowRootUi to encapsulate the entire sidebar in Shadow DOM', () => {
    expect(sidebarLayoutSource).toContain('createShadowRootUi');
    expect(sidebarLayoutSource).toContain("name: 'poexd-sidebar-container'");
    expect(sidebarLayoutSource).toContain('display: block !important;');
  });

  it('keeps BookmarkPane and BookmarkFolderNode free of redundant nested SafeText wrappers', () => {
    expect(bookmarkPaneSource).not.toContain('SafeText');
    expect(bookmarkNodeSource).not.toContain('SafeText');
  });

  it('renders folder and bookmark names as escaped text nodes inside ShadowRoot, unreachable by light-DOM TreeWalker', async () => {
    const folderName = 'Boss <script>alert(1)</script> Maps';
    const bookmarkName = 'Mirror <b>Tier</b> Search';

    const { result: workspace } = runInScope(() =>
      createBookmarkWorkspace(createFakeBookmarkWorkspaceHost(), {
        version: 'poe1',
        model: createFakeBookmarkModel({
          groups: [{ id: 'g1', name: folderName, order: 0 }],
          bookmarks: [
            {
              id: 'b1',
              name: bookmarkName,
              url: 'https://www.pathofexile.com/trade/search/Standard/abc',
              groupId: 'g1',
              searchRecordId: 'abc',
              order: 0,
            },
          ],
        }),
      }),
    );
    trackCleanup(() => workspace.dispose());
    await workspace.start();

    const lightBanner = document.createElement('div');
    lightBanner.textContent = 'Light DOM Search Results';
    document.body.appendChild(lightBanner);
    trackCleanup(() => lightBanner.remove());

    const node = workspace.tree.visibleFolderNodes.value[0];
    expect(node).toBeDefined();

    const Host = defineComponent({
      setup() {
        return () => h(BookmarkFolderNode, { node });
      },
    });

    const { container, shadowRoot } = mountVue(Host, {
      shadowPortal: true,
      shadowHostId: 'poexd-sidebar-container',
      provide: [[BOOKMARK_PANE_CONTEXT_KEY, workspace]],
    });
    await flushPromises();

    // 1. Rendered inside ShadowRoot with safe text interpolation (no injected HTML elements)
    expect(shadowRoot).not.toBeNull();
    expect(container.textContent).toContain(folderName);
    expect(container.textContent).toContain(bookmarkName);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();

    // 2. Real browser TreeWalker over document.body sees light DOM text but cannot penetrate ShadowRoot
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const lightTexts: string[] = [];
    let current = walker.nextNode();
    while (current) {
      const value = current.nodeValue?.trim();
      if (value) lightTexts.push(value);
      current = walker.nextNode();
    }

    expect(lightTexts).toContain('Light DOM Search Results');
    expect(lightTexts.some((text) => text.includes(folderName))).toBe(false);
    expect(lightTexts.some((text) => text.includes(bookmarkName))).toBe(false);
  });
});
