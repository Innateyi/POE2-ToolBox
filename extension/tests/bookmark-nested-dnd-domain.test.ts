// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import {
  createBookmarkCollectionModule,
  type BookmarkCollectionState,
  type BookmarkFolder,
} from '@/utils/bookmark-collection';
import { resolveFolderDropPlacement, type FolderDropIntent } from '@/utils/bookmark-folder-tree';
import { createBookmarkModel } from '@/components/sidebar/bookmark-model';
import { calculateBookmarkReorderPlacements } from '@/components/sidebar/composables/bookmark-reorder-placements';

import type { BookmarkClient } from '@/utils/bookmark-messaging';

describe('Bookmark Nested DnD: folder move domain & placement', () => {
  const sampleFolders: BookmarkFolder[] = [
    { id: 'root-1', gameVersion: 'poe1', name: 'Root 1', order: 0 },
    { id: 'root-2', gameVersion: 'poe1', name: 'Root 2', order: 1 },
    { id: 'root-3', gameVersion: 'poe1', name: 'Root 3', order: 2 },
    { id: 'child-1-1', gameVersion: 'poe1', name: 'Child 1.1', order: 0, parentId: 'root-1' },
    { id: 'child-1-2', gameVersion: 'poe1', name: 'Child 1.2', order: 1, parentId: 'root-1' },
    {
      id: 'subchild-1-1-1',
      gameVersion: 'poe1',
      name: 'SubChild 1.1.1',
      order: 0,
      parentId: 'child-1-1',
    },
  ];

  it('1. same-parent before: reorders sibling in place and normalizes sibling orders', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-1', position: 'before' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-3', intent);

    expect(result.ok).toBe(true);
    expect(result.targetParentId).toBeUndefined();
    // Expected order: root-3 (0), root-1 (1), root-2 (2)
    const map = new Map(result.placements!.map((p) => [p.id, p]));
    expect(map.get('root-3')?.order).toBe(0);
    expect(map.get('root-1')?.order).toBe(1);
    expect(map.get('root-2')?.order).toBe(2);
    // Unrelated children should not be touched
    expect(map.has('child-1-1')).toBe(false);
  });

  it('2. same-parent after: reorders sibling in place and normalizes sibling orders', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-3', position: 'after' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-1', intent);

    expect(result.ok).toBe(true);
    expect(result.targetParentId).toBeUndefined();
    // Expected order: root-2 (0), root-3 (1), root-1 (2)
    const map = new Map(result.placements!.map((p) => [p.id, p]));
    expect(map.get('root-2')?.order).toBe(0);
    expect(map.get('root-3')?.order).toBe(1);
    expect(map.get('root-1')?.order).toBe(2);
  });

  it('3. root A inside root B: moves A to become child of B and updates both sibling sets', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-2', position: 'inside' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-1', intent);

    expect(result.ok).toBe(true);
    expect(result.targetParentId).toBe('root-2');
    const map = new Map(result.placements!.map((p) => [p.id, p]));

    // Target siblings under root-2: root-1 is added as child
    expect(map.get('root-1')).toEqual({ id: 'root-1', parentId: 'root-2', order: 0 });

    // Source siblings under root: root-2 and root-3 normalized
    expect(map.get('root-2')).toEqual({ id: 'root-2', parentId: undefined, order: 0 });
    expect(map.get('root-3')).toEqual({ id: 'root-3', parentId: undefined, order: 1 });

    // Internal subtree of root-1 remains untouched
    expect(map.has('child-1-1')).toBe(false);
    expect(map.has('subchild-1-1-1')).toBe(false);
  });

  it('4. child moved to another parent: updates target siblings and re-indexes source siblings', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-2', position: 'inside' };
    const result = resolveFolderDropPlacement(sampleFolders, 'child-1-1', intent);

    expect(result.ok).toBe(true);
    expect(result.targetParentId).toBe('root-2');
    const map = new Map(result.placements!.map((p) => [p.id, p]));

    // Target child placement
    expect(map.get('child-1-1')).toEqual({ id: 'child-1-1', parentId: 'root-2', order: 0 });

    // Source sibling remaining under root-1 re-indexed
    expect(map.get('child-1-2')).toEqual({ id: 'child-1-2', parentId: 'root-1', order: 0 });

    // Subtree of child-1-1 (subchild-1-1-1) is untouched
    expect(map.has('subchild-1-1-1')).toBe(false);
  });

  it('5. child moved back to root via before/after a root folder', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-2', position: 'before' };
    const result = resolveFolderDropPlacement(sampleFolders, 'child-1-1', intent);

    expect(result.ok).toBe(true);
    expect(result.targetParentId).toBeUndefined();
    const map = new Map(result.placements!.map((p) => [p.id, p]));

    // Placed before root-2 among root folders
    expect(map.get('root-1')?.order).toBe(0);
    expect(map.get('child-1-1')?.order).toBe(1);
    expect(map.get('child-1-1')?.parentId).toBeUndefined();
    expect(map.get('root-2')?.order).toBe(2);
    expect(map.get('root-3')?.order).toBe(3);

    // Source siblings under root-1 re-indexed
    expect(map.get('child-1-2')).toEqual({ id: 'child-1-2', parentId: 'root-1', order: 0 });
  });

  it('6. preserves arbitrary-depth subtree hierarchy unchanged during ancestor move', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-3', position: 'inside' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-1', intent);

    expect(result.ok).toBe(true);
    // Placements should strictly touch root siblings and root-3 children, NOT descendants of root-1
    const placements = result.placements!;
    const touchedIds = new Set(placements.map((p) => p.id));
    expect(touchedIds.has('root-1')).toBe(true);
    expect(touchedIds.has('child-1-1')).toBe(false);
    expect(touchedIds.has('child-1-2')).toBe(false);
    expect(touchedIds.has('subchild-1-1-1')).toBe(false);
  });

  it('7. rejects drop inside self', () => {
    const intent: FolderDropIntent = { targetFolderId: 'root-1', position: 'inside' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-1', intent);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Cannot drop folder onto itself');
  });

  it('8. rejects ancestor drop inside its own descendant (direct and indirect cycle)', () => {
    // Direct child inside
    const directChildIntent: FolderDropIntent = { targetFolderId: 'child-1-1', position: 'inside' };
    const directResult = resolveFolderDropPlacement(sampleFolders, 'root-1', directChildIntent);
    expect(directResult.ok).toBe(false);
    expect(directResult.reason).toContain('descendant');

    // Deep grandchild inside
    const deepGrandchildIntent: FolderDropIntent = {
      targetFolderId: 'subchild-1-1-1',
      position: 'inside',
    };
    const deepResult = resolveFolderDropPlacement(sampleFolders, 'root-1', deepGrandchildIntent);
    expect(deepResult.ok).toBe(false);
    expect(deepResult.reason).toContain('descendant');
  });

  it('9. rejects ancestor drop before/after descendant that would make parent inside subtree', () => {
    // Dropping root-1 before subchild-1-1-1 implies new parentId = child-1-1, which is a descendant of root-1
    const intent: FolderDropIntent = { targetFolderId: 'subchild-1-1-1', position: 'before' };
    const result = resolveFolderDropPlacement(sampleFolders, 'root-1', intent);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('descendant');
  });

  it('10. fails closed on nonexistent dragged or target folder', () => {
    expect(
      resolveFolderDropPlacement(sampleFolders, 'unknown', {
        targetFolderId: 'root-1',
        position: 'inside',
      }).ok,
    ).toBe(false);
    expect(
      resolveFolderDropPlacement(sampleFolders, 'root-1', {
        targetFolderId: 'unknown',
        position: 'inside',
      }).ok,
    ).toBe(false);
  });

  it('11. executes move-folder atomically in BookmarkCollectionModule with dropIntent', () => {
    const module = createBookmarkCollectionModule({
      schemaVersion: 3,
      folders: [
        { id: 'f-a', gameVersion: 'poe1', name: 'A', order: 0 },
        { id: 'f-b', gameVersion: 'poe1', name: 'B', order: 1 },
        { id: 'f-c', gameVersion: 'poe1', name: 'C', order: 2 },
      ],
      bookmarks: [],
    });

    const prepared = module.prepare({
      type: 'move-folder',
      gameVersion: 'poe1',
      folderId: 'f-c',
      dropIntent: { targetFolderId: 'f-a', position: 'before' },
    });

    expect(prepared.changed).toBe(true);
    const updated = prepared.state.folders.slice().sort((a, b) => a.order - b.order);
    expect(updated.map((f) => f.id)).toEqual(['f-c', 'f-a', 'f-b']);
    expect(updated.map((f) => f.order)).toEqual([0, 1, 2]);
  });

  it('12. BookmarkModel performs optimistic folder move projection and retains subtree', async () => {
    let committedState: BookmarkCollectionState | null = null;
    let liveView = {
      groups: [
        { id: 'f-1', name: 'Folder 1', order: 0 },
        { id: 'f-2', name: 'Folder 2', order: 1 },
        { id: 'f-sub', name: 'Sub Folder', order: 0, parentId: 'f-1' },
      ],
      bookmarks: [
        { id: 'bm-1', name: 'Item', url: 'https://...', groupId: 'f-sub', order: 0, createdAt: 1 },
      ],
    };

    const client: BookmarkClient = {
      readCollection: vi.fn(async () => ({
        ok: true,
        value: structuredClone(liveView),
      })),
      moveFolder: vi.fn(async (id, targetParentId, order, dropIntent) => {
        if (dropIntent) {
          const res = resolveFolderDropPlacement(liveView.groups, id, dropIntent);
          if (res.ok && res.placements) {
            const pMap = new Map(res.placements.map((p) => [p.id, p]));
            liveView.groups = liveView.groups.map((g) => {
              const p = pMap.get(g.id);
              return p ? { ...g, parentId: p.parentId, order: p.order } : g;
            });
          }
        }
        return { ok: true, changed: true };
      }),
      subscribe: vi.fn(() => () => {}),
    } as unknown as BookmarkClient;

    const model = createBookmarkModel(client);
    await model.connect();

    expect(model.state.value.groups.length).toBe(3);

    // Optimistically move f-1 inside f-2
    await model.execute({
      type: 'move-folder',
      folderId: 'f-1',
      dropIntent: { targetFolderId: 'f-2', position: 'inside' },
    });

    const groups = model.state.value.groups;
    const f1 = groups.find((g) => g.id === 'f-1')!;
    const f2 = groups.find((g) => g.id === 'f-2')!;
    const fSub = groups.find((g) => g.id === 'f-sub')!;

    expect(f1.parentId).toBe('f-2');
    expect(f2.parentId).toBeUndefined();
    expect(fSub.parentId).toBe('f-1'); // Internal subtree identity strictly preserved
    expect(model.state.value.bookmarks[0].groupId).toBe('f-sub'); // Bookmark ownership unchanged
  });

  it('13. calculates bookmark reorder placements across nested folders properly', () => {
    const groups = [
      { id: 'g-root', name: 'Root', order: 0 },
      { id: 'g-nested', name: 'Nested', order: 1, parentId: 'g-root' },
    ];
    const bookmarks = [
      {
        id: 'bm-1',
        name: 'Item 1',
        url: 'https://...',
        searchRecordId: 'sr-1',
        groupId: 'g-root',
        order: 0,
        createdAt: 1,
      },
      {
        id: 'bm-2',
        name: 'Item 2',
        url: 'https://...',
        searchRecordId: 'sr-2',
        groupId: 'g-root',
        order: 1,
        createdAt: 2,
      },
    ];

    // Drag bm-1 into empty nested folder g-nested
    const placements = calculateBookmarkReorderPlacements({
      bookmarks,
      groups,
      draggedBookmarkId: 'bm-1',
      sourceGroupId: 'g-root',
      targetGroupId: 'g-nested',
      newIndex: 0,
    });

    expect(placements).not.toBeNull();
    const movedBm = placements!.find((p) => p.id === 'bm-1');
    expect(movedBm?.groupId).toBe('g-nested');
    const remainingBm = placements!.find((p) => p.id === 'bm-2');
    expect(remainingBm?.groupId).toBe('g-root');
  });
});
