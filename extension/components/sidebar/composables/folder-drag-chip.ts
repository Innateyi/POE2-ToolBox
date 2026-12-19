import type { Point2D } from './dnd-kit-shared';

/** 資料夾拖曳小卡的最大寬度；和 BookmarkPane 的 .group-container[data-dnd-dragging] 樣式一致 */
export const FOLDER_DRAG_CHIP_MAX_WIDTH = 240;
const POINTER_GAP_X = 14;
const POINTER_GAP_Y = 10;
const VIEWPORT_MARGIN = 8;

const SHIFT_X = '--pxd-folder-drag-shift-x';
const SHIFT_Y = '--pxd-folder-drag-shift-y';

/**
 * 拖曳資料夾時插入線是主要的定位依據；把浮動卡片移到指標右下方，讓插入線的起點（代表層級的縮排）
 * 不被遮住。位移以 CSS 變數交給樣式（margin）套用，之後 dnd-kit 依指標位移平移卡片，相對位置不變。
 */
export function applyFolderDragChipOffset(
  element: HTMLElement,
  pointer: Point2D,
  viewportWidth: number = typeof window === 'undefined' ? Infinity : window.innerWidth,
): void {
  const rect = element.getBoundingClientRect();
  const maxLeft = viewportWidth - FOLDER_DRAG_CHIP_MAX_WIDTH - VIEWPORT_MARGIN;
  const left = Math.max(0, Math.min(pointer.x + POINTER_GAP_X, maxLeft));
  const top = pointer.y + POINTER_GAP_Y;
  element.style.setProperty(SHIFT_X, `${Math.round(left - rect.left)}px`);
  element.style.setProperty(SHIFT_Y, `${Math.round(top - rect.top)}px`);
}

export function clearFolderDragChipOffset(element: HTMLElement): void {
  element.style.removeProperty(SHIFT_X);
  element.style.removeProperty(SHIFT_Y);
}
