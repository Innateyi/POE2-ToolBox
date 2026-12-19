import { describe, expect, it } from 'vitest';
import { calculateBookmarkReorderPlacements } from '@/components/sidebar/composables/bookmark-reorder-placements';

describe('Pure intent calculation', () => {
  const groups = [
    { id: 'group-1', name: 'Folder 1', order: 0 },
    { id: 'group-2', name: 'Folder 2', order: 1 },
  ];

  it('calculates same-folder bookmark reorder placements (C before A)', () => {
    const bookmarks = [
      { id: 'bm-a', name: 'A', url: '/a', searchRecordId: 'ra', groupId: 'group-1', order: 0 },
      { id: 'bm-b', name: 'B', url: '/b', searchRecordId: 'rb', groupId: 'group-1', order: 1 },
      { id: 'bm-c', name: 'C', url: '/c', searchRecordId: 'rc', groupId: 'group-1', order: 2 },
    ];
    const placements = calculateBookmarkReorderPlacements({
      bookmarks,
      groups,
      draggedBookmarkId: 'bm-c',
      sourceGroupId: 'group-1',
      targetGroupId: 'group-1',
      newIndex: 0,
    });

    expect(placements).toEqual([
      { id: 'bm-c', groupId: 'group-1', order: 0 },
      { id: 'bm-a', groupId: 'group-1', order: 1 },
      { id: 'bm-b', groupId: 'group-1', order: 2 },
    ]);
  });

  it('calculates cross-folder move placements to non-empty target folder', () => {
    const bookmarks = [
      { id: 'bm-1', name: 'One', url: '/1', searchRecordId: 'r1', groupId: 'group-1', order: 0 },
      { id: 'bm-2', name: 'Two', url: '/2', searchRecordId: 'r2', groupId: 'group-2', order: 0 },
    ];
    const placements = calculateBookmarkReorderPlacements({
      bookmarks,
      groups,
      draggedBookmarkId: 'bm-1',
      sourceGroupId: 'group-1',
      targetGroupId: 'group-2',
      newIndex: 0,
    });

    expect(placements).toEqual([
      { id: 'bm-1', groupId: 'group-2', order: 0 },
      { id: 'bm-2', groupId: 'group-2', order: 1 },
    ]);
  });

  it('calculates cross-folder move placements into an empty target folder', () => {
    const bookmarks = [
      { id: 'bm-1', name: 'One', url: '/1', searchRecordId: 'r1', groupId: 'group-1', order: 0 },
    ];
    const placements = calculateBookmarkReorderPlacements({
      bookmarks,
      groups,
      draggedBookmarkId: 'bm-1',
      sourceGroupId: 'group-1',
      targetGroupId: 'group-2',
      newIndex: 0,
    });

    expect(placements).toEqual([{ id: 'bm-1', groupId: 'group-2', order: 0 }]);
  });

  it('returns null on invalid bookmark or group id without throwing', () => {
    const bookmarks = [
      { id: 'bm-1', name: 'One', url: '/1', searchRecordId: 'r1', groupId: 'group-1', order: 0 },
    ];
    expect(
      calculateBookmarkReorderPlacements({
        bookmarks,
        groups,
        draggedBookmarkId: 'non-existent',
        targetGroupId: 'group-2',
        newIndex: 0,
      }),
    ).toBeNull();

    expect(
      calculateBookmarkReorderPlacements({
        bookmarks,
        groups,
        draggedBookmarkId: 'bm-1',
        targetGroupId: 'non-existent-group',
        newIndex: 0,
      }),
    ).toBeNull();
  });
});
