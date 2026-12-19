// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { trackMountedApp } from './helpers/vue-test';
import BookmarkImportDiffNode from '@/components/sidebar/BookmarkImportDiffNode.vue';
import {
  planBookmarkTransferImport,
  type BookmarkTransferPayloadV2,
} from '@/utils/bookmark-transfer';

const URL_A = 'https://www.pathofexile.com/trade/search/Standard/H4sIa';
const URL_B = 'https://www.pathofexile.com/trade/search/Standard/H4sIb';

const current = {
  groups: [{ id: 'g1', name: 'Rings', order: 0, icon: 'item:chaos', color: 'red' }],
  bookmarks: [{ id: 'b1', name: 'Old', url: URL_A, groupId: 'g1', order: 0 }],
};

function folderPayload(appearance: { icon?: string; color?: string }): BookmarkTransferPayloadV2 {
  return {
    kind: 'poexd-bookmarks',
    schemaVersion: 2,
    gameVersion: 'poe1',
    scope: 'folder',
    folders: [
      {
        name: 'Rings',
        ...appearance,
        bookmarks: [{ name: 'New', url: URL_B }],
        folders: [{ name: 'Sub', icon: 'lucide:star', bookmarks: [{ name: 'S', url: URL_A }] }],
      },
    ],
  };
}

describe('Bookmark import plan folder appearance', () => {
  it('carries the resulting icon and colour on created and retained plan nodes', () => {
    const plan = planBookmarkTransferImport(folderPayload({}), current, 'poe1', 'merge');
    const [root] = plan.tree;
    expect(root).toMatchObject({ status: 'retain', icon: 'item:chaos', color: 'red' });
    expect(root).not.toHaveProperty('appearanceChanged');
    expect(root.folders[0]).toMatchObject({ name: 'Sub', status: 'create', icon: 'lucide:star' });
  });

  it('keeps the target folder appearance on replace when the import has none', () => {
    const plan = planBookmarkTransferImport(folderPayload({}), current, 'poe1', 'replace');
    expect(plan.prepared.groups.find((g) => g.id === 'g1')).toMatchObject({
      icon: 'item:chaos',
      color: 'red',
    });
    expect(plan.tree[0]).toMatchObject({ icon: 'item:chaos', color: 'red' });
  });

  it('overrides only the appearance fields the import provides on replace', () => {
    const plan = planBookmarkTransferImport(
      folderPayload({ icon: 'item:divine' }),
      current,
      'poe1',
      'replace',
    );
    expect(plan.prepared.groups.find((g) => g.id === 'g1')).toMatchObject({
      icon: 'item:divine',
      color: 'red',
    });
    expect(plan.tree[0]).toMatchObject({
      icon: 'item:divine',
      color: 'red',
      appearanceChanged: true,
    });
  });

  it('flags a merge that only fills in a missing icon so the preview shows it', () => {
    const plain = { ...current, groups: [{ id: 'g1', name: 'Rings', order: 0 }] };
    const payload = folderPayload({ icon: 'item:divine' });
    payload.folders[0] = {
      name: 'Rings',
      icon: 'item:divine',
      bookmarks: [{ name: 'Old', url: URL_A }],
    };
    const plan = planBookmarkTransferImport(payload, plain, 'poe1', 'merge');
    expect(plan.summary.createdBookmarksCount).toBe(0);
    expect(plan.tree[0]).toMatchObject({ icon: 'item:divine', appearanceChanged: true });
  });

  it('renders the folder icon in the preview tree', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BookmarkImportDiffNode, {
          node: { name: 'Fav', icon: 'lucide:star', status: 'create', folders: [], bookmarks: [] },
          gameVersion: 'poe1',
        }),
    });
    app.mount(host);
    trackMountedApp(app, host);
    await nextTick();
    expect(host.querySelector('.folder-diff-header svg.lucide-star')).not.toBeNull();
  });

  it('keeps appearance-only changes visible when showing only changes', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BookmarkImportDiffNode, {
          node: {
            name: 'Rings',
            icon: 'lucide:star',
            appearanceChanged: true,
            status: 'retain',
            folders: [],
            bookmarks: [],
          },
          showOnlyChanged: true,
        }),
    });
    app.mount(host);
    trackMountedApp(app, host);
    await nextTick();
    expect(host.textContent).toContain('Rings');
    expect(host.textContent).toContain('更新圖示');
  });
});
