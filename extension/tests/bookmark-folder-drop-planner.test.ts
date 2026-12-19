import { describe, expect, it } from 'vitest';
import type { BookmarkGroup } from '@/components/sidebar/bookmark-types';
import {
  createFolderDropSession,
  type FolderCardGeometry,
} from '@/components/sidebar/composables/bookmark-folder-drop-planner';
import { resolveFolderDropPlacement } from '@/utils/bookmark-folder-tree';

function makeCard(
  folderId: string,
  depth: number,
  top: number,
  height: number,
  options?: { left?: number; right?: number; headerHeight?: number },
): FolderCardGeometry {
  return {
    folderId,
    depth,
    rect: {
      top,
      bottom: top + height,
      left: options?.left ?? depth * 20,
      right: options?.right ?? 260,
      height,
    },
    headerHeight: options?.headerHeight ?? 40,
  };
}

describe('Bookmark Folder Drop Planner (Per-Drag Session)', () => {
  const sampleFolders: BookmarkGroup[] = [
    { id: 'root-1', name: 'Root 1', order: 0 },
    { id: 'child-1-1', name: 'Child 1.1', order: 0, parentId: 'root-1' },
    {
      id: 'subchild-1-1-1',
      name: 'SubChild 1.1.1',
      order: 0,
      parentId: 'child-1-1',
    },
    { id: 'child-1-2', name: 'Child 1.2', order: 1, parentId: 'root-1' },
    { id: 'root-2', name: 'Root 2', order: 1 },
    { id: 'root-3', name: 'Root 3', order: 2 },
  ];

  // Vertical layout with 8px inter-card gap
  const defaultCards: FolderCardGeometry[] = [
    makeCard('root-1', 0, 0, 40),
    makeCard('child-1-1', 1, 48, 40),
    makeCard('subchild-1-1-1', 2, 96, 40),
    makeCard('child-1-2', 1, 144, 40),
    makeCard('root-2', 0, 192, 40),
    makeCard('root-3', 0, 240, 40),
  ];

  describe('1. Vertical three-zone classification (before / inside / after)', () => {
    it('classifies top edge as before, middle as inside, bottom edge as after regardless of pointer X', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      const card = makeCard('root-2', 0, 192, 40, { headerHeight: 40 }); // edgeHeight = 10

      for (const x of [10, 130, 250]) {
        const beforePlan = session.plan({
          pointer: { x, y: 196 },
          hitFolderId: 'root-2',
          cards: [card],
          collapsedFolderIds: new Set(),
        });
        expect(beforePlan).toEqual({
          dropIntent: { targetFolderId: 'root-2', position: 'before' },
          slotFolderId: 'root-2',
          indicatorPosition: 'before',
          indentSteps: 0,
          shouldAutoExpand: false,
          destinationParentId: null,
          levelStops: null,
        });

        const insidePlan = session.plan({
          pointer: { x, y: 212 },
          hitFolderId: 'root-2',
          cards: [card],
          collapsedFolderIds: new Set(),
        });
        expect(insidePlan).toEqual({
          dropIntent: { targetFolderId: 'root-2', position: 'inside' },
          slotFolderId: 'root-2',
          indicatorPosition: 'inside',
          indentSteps: 0,
          shouldAutoExpand: false,
          destinationParentId: 'root-2',
          levelStops: null,
        });

        const afterPlan = session.plan({
          pointer: { x, y: 228 },
          hitFolderId: 'root-2',
          cards: [card],
          collapsedFolderIds: new Set(),
        });
        expect(afterPlan).toEqual({
          dropIntent: { targetFolderId: 'root-2', position: 'after' },
          slotFolderId: 'root-2',
          indicatorPosition: 'after',
          indentSteps: 0,
          shouldAutoExpand: false,
          destinationParentId: null,
          levelStops: null,
        });
      }
    });

    it('adapts edge zone height for tall expanded cards with direct bookmarks', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      // Tall card (height 160) with 40px header -> edgeHeight = min(10, 53) = 10
      const tallCard = makeCard('root-2', 0, 200, 160, { headerHeight: 40 });

      expect(
        session.plan({
          pointer: { x: 100, y: 210 },
          hitFolderId: 'root-2',
          cards: [tallCard],
          collapsedFolderIds: new Set(),
        })?.indicatorPosition,
      ).toBe('before');

      expect(
        session.plan({
          pointer: { x: 100, y: 215 },
          hitFolderId: 'root-2',
          cards: [tallCard],
          collapsedFolderIds: new Set(),
        })?.indicatorPosition,
      ).toBe('inside');

      expect(
        session.plan({
          pointer: { x: 100, y: 350 },
          hitFolderId: 'root-2',
          cards: [tallCard],
          collapsedFolderIds: new Set(),
        })?.indicatorPosition,
      ).toBe('after');
    });

    it('targets nested folders cleanly for before and inside without horizontal offsets', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      const nestedCard = makeCard('child-1-2', 1, 144, 40);

      const beforePlan = session.plan({
        pointer: { x: 100, y: 146 },
        hitFolderId: 'child-1-2',
        cards: [nestedCard],
        collapsedFolderIds: new Set(),
      });
      expect(beforePlan?.dropIntent).toEqual({
        targetFolderId: 'child-1-2',
        position: 'before',
      });
      expect(beforePlan?.indentSteps).toBe(0);

      const insidePlan = session.plan({
        pointer: { x: 100, y: 164 },
        hitFolderId: 'child-1-2',
        cards: [nestedCard],
        collapsedFolderIds: new Set(),
      });
      expect(insidePlan?.dropIntent).toEqual({
        targetFolderId: 'child-1-2',
        position: 'inside',
      });
      expect(insidePlan?.indentSteps).toBe(0);
    });
  });

  describe('2. Inter-card gap corridor & list-edge snapping', () => {
    it('snaps to before first card when pointer is slightly above it (<= 16px)', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      const cards = [makeCard('root-1', 0, 20, 40), makeCard('root-2', 0, 68, 40)];

      const snapped = session.plan({
        pointer: { x: 100, y: 10 },
        hitFolderId: null,
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(snapped?.dropIntent).toEqual({
        targetFolderId: 'root-1',
        position: 'before',
      });

      const tooFarAbove = session.plan({
        pointer: { x: 100, y: 0 },
        hitFolderId: null,
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(tooFarAbove).toBeNull();
    });

    it('snaps to upper card after or lower card before across the vertical gap midpoint', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      // Gap between child-1-2 (bottom 184) and root-2 (top 192): midpoint = 188
      const upperHalf = session.plan({
        pointer: { x: 100, y: 186 },
        hitFolderId: null,
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(upperHalf?.dropIntent).toEqual({
        targetFolderId: 'child-1-2',
        position: 'after',
      });

      const lowerHalf = session.plan({
        pointer: { x: 100, y: 190 },
        hitFolderId: null,
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(lowerHalf?.dropIntent).toEqual({
        targetFolderId: 'root-2',
        position: 'before',
      });
    });

    it('snaps to last root folder after when pointer is pulled > 8px below a nested last card', () => {
      const folders: BookmarkGroup[] = [
        { id: 'root-1', name: 'Root 1', order: 0 },
        { id: 'root-2', name: 'Root 2', order: 1 },
        { id: 'child-2-1', name: 'Child 2.1', order: 0, parentId: 'root-2' },
      ];
      const cards: FolderCardGeometry[] = [
        makeCard('root-1', 0, 0, 40),
        makeCard('root-2', 0, 48, 40),
        makeCard('child-2-1', 1, 96, 40), // bottom = 136
      ];
      const session = createFolderDropSession(folders, 'root-1');

      // Within 8px below last child -> stays after child-2-1
      const nearBottom = session.plan({
        pointer: { x: 100, y: 141 },
        hitFolderId: null,
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(nearBottom?.dropIntent).toEqual({
        targetFolderId: 'child-2-1',
        position: 'after',
      });
      expect(nearBottom?.indentSteps).toBe(0);

      // More than 8px (and <= 24px) below last child -> promotes to after last root (root-2),
      // with visual slot on child-2-1 and indentSteps = -1
      const outdentedBottom = session.plan({
        pointer: { x: 100, y: 150 },
        hitFolderId: null,
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(outdentedBottom?.dropIntent).toEqual({
        targetFolderId: 'root-2',
        position: 'after',
      });
      expect(outdentedBottom?.slotFolderId).toBe('child-2-1');
      expect(outdentedBottom?.indentSteps).toBe(-1);

      // 清單尾端的空白處再往下也一樣：放到根層最後
      const farBelow = session.plan({
        pointer: { x: 100, y: 400 },
        hitFolderId: null,
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(farBelow?.dropIntent).toEqual({ targetFolderId: 'root-2', position: 'after' });
      expect(farBelow?.indentSteps).toBe(-1);
    });
  });

  describe('3. Expanded-subtree visual slot resolution & negative indentSteps', () => {
    it('turns after on an expanded parent into before its first visible child, at the pointer', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');

      // 展開的 root-1 下緣：緊接在下方的是第一個子資料夾 child-1-1，插入線畫在指標所在處，
      // 不跳到子樹結尾（child-1-2 底部）
      const planAfterRoot1 = session.plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'root-1',
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(planAfterRoot1).toEqual({
        dropIntent: { targetFolderId: 'child-1-1', position: 'before' },
        slotFolderId: 'child-1-1',
        indicatorPosition: 'before',
        indentSteps: 0,
        shouldAutoExpand: false,
        destinationParentId: 'root-1',
        levelStops: null,
      });

      // 巢狀的 child-1-1 下緣同理：變成 subchild-1-1-1 之前
      const planAfterChild11 = session.plan({
        pointer: { x: 100, y: 86 },
        hitFolderId: 'child-1-1',
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(planAfterChild11?.dropIntent).toEqual({
        targetFolderId: 'subchild-1-1-1',
        position: 'before',
      });
      expect(planAfterChild11?.slotFolderId).toBe('subchild-1-1-1');
      expect(planAfterChild11?.indentSteps).toBe(0);
    });

    it('treats after-parent as a no-op when the dragged folder is already its first child', () => {
      // 拖曳 child-1-1（root-1 的第一個子資料夾）：停在 root-1 下緣等於放回原位，
      // 不可把插入線畫到隔著佔位的 child-1-2 上
      const session = createFolderDropSession(sampleFolders, 'child-1-1');
      const plan = session.plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'root-1',
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(plan).toBeNull();
    });

    it('decides the first-child no-op from the rendered child order (ties by order)', () => {
      // 兩個子資料夾 order 相同：畫面上 tie-a 在前、tie-b 在後。拖曳 tie-b 時停在 parent 下緣
      // 是「tie-a 之前」，屬於真正的移動，不可當成放回原位
      const folders: BookmarkGroup[] = [
        { id: 'parent', name: 'P', order: 0 },
        { id: 'tie-a', name: 'A', order: 0, parentId: 'parent' },
        { id: 'tie-b', name: 'B', order: 0, parentId: 'parent' },
      ];
      const cards = [makeCard('parent', 0, 0, 40), makeCard('tie-a', 1, 48, 40)];
      const fromSecond = createFolderDropSession(folders, 'tie-b').plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'parent',
        cards,
        collapsedFolderIds: new Set(),
      });
      expect(fromSecond?.dropIntent).toEqual({
        targetFolderId: 'tie-a',
        position: 'before',
      });

      const fromFirst = createFolderDropSession(folders, 'tie-a').plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'parent',
        cards: [makeCard('parent', 0, 0, 40), makeCard('tie-b', 1, 96, 40)],
        collapsedFolderIds: new Set(),
      });
      expect(fromFirst).toBeNull();
    });

    it('still places after the last visible descendant at the deepest level', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      // child-1-2 沒有子資料夾：下緣仍是 child-1-2 之後，插入線在它底部
      const planAfterChild12 = session.plan({
        pointer: { x: 100, y: 182 },
        hitFolderId: 'child-1-2',
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(planAfterChild12).toEqual({
        dropIntent: { targetFolderId: 'child-1-2', position: 'after' },
        slotFolderId: 'child-1-2',
        indicatorPosition: 'after',
        indentSteps: 0,
        shouldAutoExpand: false,
        destinationParentId: 'root-1',
        levelStops: null,
      });
    });

    it('resolves the gap under an expanded parent to before its first child', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      // root-1 底部 40 與 child-1-1 頂部 48 之間的間隙上半部
      const plan = session.plan({
        pointer: { x: 100, y: 42 },
        hitFolderId: null,
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(plan?.dropIntent).toEqual({
        targetFolderId: 'child-1-1',
        position: 'before',
      });
      expect(plan?.slotFolderId).toBe('child-1-1');
      expect(plan?.indicatorPosition).toBe('before');
    });

    it('uses target itself as slot with indentSteps 0 when parent is collapsed', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');

      const planAfterCollapsedRoot1 = session.plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'root-1',
        cards: [makeCard('root-1', 0, 0, 40)],
        collapsedFolderIds: new Set(['root-1']),
      });
      expect(planAfterCollapsedRoot1?.slotFolderId).toBe('root-1');
      expect(planAfterCollapsedRoot1?.indentSteps).toBe(0);
    });
  });

  describe('4. Transient auto-expand & mid-session cache invalidation', () => {
    it('signals shouldAutoExpand on collapsed inside zone and refreshes visible tree after expansion', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');

      // While root-1 is collapsed: hovering inside triggers auto-expand
      const collapsedInside = session.plan({
        pointer: { x: 100, y: 20 },
        hitFolderId: 'root-1',
        cards: [makeCard('root-1', 0, 0, 40)],
        collapsedFolderIds: new Set(['root-1']),
      });
      expect(collapsedInside?.shouldAutoExpand).toBe(true);

      // Hovering before/after on collapsed root-1 does NOT auto-expand
      const collapsedAfter = session.plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'root-1',
        cards: [makeCard('root-1', 0, 0, 40)],
        collapsedFolderIds: new Set(['root-1']),
      });
      expect(collapsedAfter?.shouldAutoExpand).toBe(false);
      expect(collapsedAfter?.slotFolderId).toBe('root-1');

      // Once root-1 is transiently expanded (removed from collapsedFolderIds),
      // the same session immediately sees its descendants without creating a new session
      const expandedAfter = session.plan({
        pointer: { x: 100, y: 38 },
        hitFolderId: 'root-1',
        cards: defaultCards,
        collapsedFolderIds: new Set(),
      });
      expect(expandedAfter?.shouldAutoExpand).toBe(false);
      expect(expandedAfter?.slotFolderId).toBe('child-1-1');
      expect(expandedAfter?.indicatorPosition).toBe('before');
      expect(expandedAfter?.indentSteps).toBe(0);
    });
  });

  describe('5. Fail-closed validation & canonical placement parity', () => {
    it('exposes draggedSubtreeIds and rejects self, descendants, and invisible targets', () => {
      const session = createFolderDropSession(sampleFolders, 'root-1');

      expect(session.draggedSubtreeIds).toEqual(
        new Set(['root-1', 'child-1-1', 'subchild-1-1-1', 'child-1-2']),
      );

      // Self
      expect(
        session.plan({
          pointer: { x: 100, y: 20 },
          hitFolderId: 'root-1',
          cards: defaultCards,
          collapsedFolderIds: new Set(),
        }),
      ).toBeNull();

      // Descendant
      expect(
        session.plan({
          pointer: { x: 100, y: 68 },
          hitFolderId: 'child-1-1',
          cards: defaultCards,
          collapsedFolderIds: new Set(),
        }),
      ).toBeNull();

      // Target hidden under a collapsed ancestor
      const sessionFromRoot3 = createFolderDropSession(sampleFolders, 'root-3');
      expect(
        sessionFromRoot3.plan({
          pointer: { x: 100, y: 68 },
          hitFolderId: 'child-1-1',
          cards: defaultCards,
          collapsedFolderIds: new Set(['root-1']),
        }),
      ).toBeNull();
    });

    it('fails closed when canonical resolveFolderDropPlacement rejects the candidate move', () => {
      // 1. Missing draggedFolderId reaches resolveFolderDropPlacement and fails closed
      const missingDraggedSession = createFolderDropSession(sampleFolders, 'non-existent-folder');
      expect(
        missingDraggedSession.plan({
          pointer: { x: 100, y: 20 },
          hitFolderId: 'root-1',
          cards: defaultCards,
          collapsedFolderIds: new Set(),
        }),
      ).toBeNull();

      // 2. Cross-gameVersion nesting is rejected by canMoveFolder inside resolveFolderDropPlacement
      const mixedVersionFolders = [
        { id: 'poe1-root', name: 'PoE 1 Root', order: 0, gameVersion: 'poe1' },
        { id: 'poe2-root', name: 'PoE 2 Root', order: 1, gameVersion: 'poe2' },
      ] as unknown as BookmarkGroup[];
      const mixedCards = [makeCard('poe1-root', 0, 0, 40), makeCard('poe2-root', 0, 48, 40)];
      const crossVersionSession = createFolderDropSession(mixedVersionFolders, 'poe1-root');

      expect(
        crossVersionSession.plan({
          pointer: { x: 100, y: 68 },
          hitFolderId: 'poe2-root',
          cards: mixedCards,
          collapsedFolderIds: new Set(),
        }),
      ).toBeNull();
    });

    it('every non-null plan produces a dropIntent accepted by resolveFolderDropPlacement', () => {
      const session = createFolderDropSession(sampleFolders, 'root-3');
      const queries = [
        { pointer: { x: 100, y: 4 }, hitFolderId: 'root-1' },
        { pointer: { x: 100, y: 20 }, hitFolderId: 'root-1' },
        { pointer: { x: 100, y: 38 }, hitFolderId: 'root-1' },
        { pointer: { x: 100, y: 68 }, hitFolderId: 'child-1-1' },
        { pointer: { x: 100, y: 186 }, hitFolderId: null },
        { pointer: { x: 100, y: 190 }, hitFolderId: null },
      ];

      for (const q of queries) {
        const plan = session.plan({
          pointer: q.pointer,
          hitFolderId: q.hitFolderId,
          cards: defaultCards,
          collapsedFolderIds: new Set(),
        });
        expect(plan).not.toBeNull();
        const placement = resolveFolderDropPlacement(sampleFolders, 'root-3', plan!.dropIntent);
        expect(placement.ok).toBe(true);
      }
    });
  });

  describe('6. Mixed-depth junction: horizontal pointer picks the depth', () => {
    // R1 > C1 > S1 之後接根層 R2：S1 與 R2 之間的交界可放在第 0、1、2 層
    const folders: BookmarkGroup[] = [
      { id: 'r1', name: 'R1', order: 0 },
      { id: 'c1', name: 'C1', order: 0, parentId: 'r1' },
      { id: 's1', name: 'S1', order: 0, parentId: 'c1' },
      { id: 'r2', name: 'R2', order: 1 },
      { id: 'r3', name: 'R3', order: 2 },
    ];
    const cards: FolderCardGeometry[] = [
      makeCard('r1', 0, 0, 40),
      makeCard('c1', 1, 48, 40),
      makeCard('s1', 2, 96, 40), // left 40, bottom 136
      makeCard('r2', 0, 144, 40),
      makeCard('r3', 0, 192, 40),
    ];
    const plan = (
      pointer: { x: number; y: number },
      hitFolderId: string | null = null,
      indentStep: number | null = 20,
    ) =>
      createFolderDropSession(folders, 'r3').plan({
        pointer,
        hitFolderId,
        cards: hitFolderId ? cards.filter((c) => c.folderId === hitFolderId) : cards,
        collapsedFolderIds: new Set(),
        indentStep: indentStep ?? undefined,
      });

    it('keeps the deepest level while the pointer stays over the last nested card', () => {
      expect(plan({ x: 100, y: 138 })).toMatchObject({
        dropIntent: { targetFolderId: 's1', position: 'after' },
        slotFolderId: 's1',
        indentSteps: 0,
      });
    });

    it('steps out one level per indent the pointer moves left into the indentation', () => {
      expect(plan({ x: 30, y: 138 })).toEqual({
        dropIntent: { targetFolderId: 'c1', position: 'after' },
        slotFolderId: 's1',
        indicatorPosition: 'after',
        indentSteps: -1,
        shouldAutoExpand: false,
        destinationParentId: 'r1',
        levelStops: { depths: [0, 1, 2], selected: 1, slotDepth: 2, zoneWidth: 20 },
      });
      expect(plan({ x: 5, y: 138 })).toMatchObject({
        dropIntent: { targetFolderId: 'r1', position: 'after' },
        slotFolderId: 's1',
        indentSteps: -2,
      });
    });

    it('also applies to the lower half of the gap and the top edge of the shallower card', () => {
      expect(plan({ x: 30, y: 142 })?.dropIntent).toEqual({
        targetFolderId: 'c1',
        position: 'after',
      });
      expect(plan({ x: 30, y: 147 }, 'r2')?.dropIntent).toEqual({
        targetFolderId: 'c1',
        position: 'after',
      });
      // 交界處完全由水平位置決定：指標在右側就是最內層，不論在間隙上半部或下半部
      expect(plan({ x: 100, y: 142 })?.dropIntent).toEqual({
        targetFolderId: 's1',
        position: 'after',
      });
      expect(plan({ x: 100, y: 147 }, 'r2')?.dropIntent).toEqual({
        targetFolderId: 's1',
        position: 'after',
      });
    });

    it('moves monotonically outward as the pointer moves left across the junction', () => {
      for (const y of [138, 142]) {
        const depths = [200, 100, 45, 30, 15, 5].map((x) => {
          const target = plan({ x, y })?.dropIntent.targetFolderId;
          return { r1: 0, c1: 1, s1: 2 }[target as 'r1' | 'c1' | 's1'];
        });
        expect(depths).toEqual([2, 2, 2, 1, 0, 0]);
      }
    });

    it('keeps deep junctions within half of the list so the right half always means innermost', () => {
      // 第 0–8 層的鏈之後接根層：9 個可選層級
      const chain: BookmarkGroup[] = Array.from({ length: 9 }, (_, depth) => ({
        id: `d${depth}`,
        name: `D${depth}`,
        order: 0,
        parentId: depth === 0 ? undefined : `d${depth - 1}`,
      }));
      chain.push({ id: 'tail', name: 'Tail', order: 1 }, { id: 'moving', name: 'M', order: 2 });
      const chainCards = chain
        .filter((f) => f.id !== 'moving')
        .map((f, index) =>
          makeCard(f.id, f.id === 'tail' ? 0 : index, index * 48, 40, {
            left: f.id === 'tail' ? 0 : index * 8,
          }),
        );
      const planChain = (x: number) =>
        createFolderDropSession(chain, 'moving').plan({
          pointer: { x, y: 8 * 48 + 42 },
          hitFolderId: null,
          cards: chainCards,
          collapsedFolderIds: new Set(),
          indentStep: 8,
        });

      // 清單寬 260：整段最多 130px，指標在中間（130）就是最內層
      expect(planChain(130)?.dropIntent).toEqual({ targetFolderId: 'd8', position: 'after' });
      expect(planChain(5)?.dropIntent).toEqual({ targetFolderId: 'd0', position: 'after' });
      expect(planChain(130)?.levelStops?.depths).toHaveLength(9);
    });

    it('resolves the bottom edge of a nested card when the pointer is left of it', () => {
      // S1 的下緣區（126–136），指標在 S1 左側縮排區，命中測試沒有打到任何卡片
      expect(plan({ x: 25, y: 132 })?.dropIntent).toEqual({
        targetFolderId: 'c1',
        position: 'after',
      });
      // 中段不是插入位置，維持不顯示
      expect(plan({ x: 25, y: 116 })).toBeNull();
    });

    it('never goes shallower than the card below the junction', () => {
      // C1 > S1 之後接 C2（第 1 層）：交界最外只能到第 1 層
      const nested: BookmarkGroup[] = [
        { id: 'r1', name: 'R1', order: 0 },
        { id: 'c1', name: 'C1', order: 0, parentId: 'r1' },
        { id: 's1', name: 'S1', order: 0, parentId: 'c1' },
        { id: 'c2', name: 'C2', order: 1, parentId: 'r1' },
        { id: 'r9', name: 'R9', order: 1 },
      ];
      const result = createFolderDropSession(nested, 'r9').plan({
        pointer: { x: 5, y: 138 },
        hitFolderId: null,
        cards: [
          makeCard('r1', 0, 0, 40),
          makeCard('c1', 1, 48, 40),
          makeCard('s1', 2, 96, 40),
          makeCard('c2', 1, 144, 40),
        ],
        collapsedFolderIds: new Set(),
        indentStep: 20,
      });
      expect(result).toMatchObject({
        dropIntent: { targetFolderId: 'c1', position: 'after' },
        indentSteps: -1,
      });
    });

    it('steps out below the last nested card at the end of the list', () => {
      const tail: BookmarkGroup[] = [
        { id: 'r0', name: 'R0', order: 0 },
        { id: 'r1', name: 'R1', order: 1 },
        { id: 'c1', name: 'C1', order: 0, parentId: 'r1' },
      ];
      const result = createFolderDropSession(tail, 'r0').plan({
        pointer: { x: 5, y: 139 },
        hitFolderId: null,
        cards: [makeCard('r0', 0, 0, 40), makeCard('r1', 0, 48, 40), makeCard('c1', 1, 96, 40)],
        collapsedFolderIds: new Set(),
        indentStep: 20,
      });
      expect(result).toMatchObject({
        dropIntent: { targetFolderId: 'r1', position: 'after' },
        slotFolderId: 'c1',
        indentSteps: -1,
      });
    });

    it('offers level stops from the shallower card side of the junction too', () => {
      expect(plan({ x: 5, y: 147 }, 'r2')).toMatchObject({
        dropIntent: { targetFolderId: 'r1', position: 'after' },
        slotFolderId: 's1',
        indentSteps: -2,
        levelStops: { depths: [0, 1, 2], selected: 0, slotDepth: 2, zoneWidth: 20 },
        destinationParentId: null,
      });
    });

    it('names the folder the dragged folder will land in', () => {
      expect(plan({ x: 30, y: 138 })?.destinationParentId).toBe('r1');
      expect(plan({ x: 5, y: 138 })?.destinationParentId).toBeNull();
      expect(plan({ x: 100, y: 138 })?.destinationParentId).toBe('c1');
      expect(plan({ x: 100, y: 116 }, 's1')).toMatchObject({
        dropIntent: { targetFolderId: 's1', position: 'inside' },
        destinationParentId: 's1',
        levelStops: null,
      });
    });

    it('keeps each level zone at least 20px wide when the real indent is narrow', () => {
      // 實機縮排每層只有 8px：卡片左緣 0／8／16，感應區仍是每層 20px（0–20、20–40、40+）
      const narrow = cards.map((c) => ({
        ...c,
        rect: { ...c.rect, left: c.depth * 8 },
      }));
      const planNarrow = (x: number) =>
        createFolderDropSession(folders, 'r3').plan({
          pointer: { x, y: 138 },
          hitFolderId: null,
          cards: narrow,
          collapsedFolderIds: new Set(),
          indentStep: 8,
        });
      expect(planNarrow(10)?.dropIntent.targetFolderId).toBe('r1');
      expect(planNarrow(30)).toMatchObject({
        dropIntent: { targetFolderId: 'c1', position: 'after' },
        indentSteps: -1,
      });
      expect(planNarrow(45)?.dropIntent.targetFolderId).toBe('s1');
    });

    it('ignores the horizontal position when the indent step is unknown', () => {
      expect(plan({ x: 30, y: 138 }, null, null)?.dropIntent).toEqual({
        targetFolderId: 's1',
        position: 'after',
      });
    });
  });
});
