import type { Ref } from 'vue';
import type { FolderDropIntent } from '@/utils/bookmark-folder-tree';

export const HOVER_EXPAND_DELAY_MS = 500;

export interface HoverExpandOptions {
  /** 拖曳中暫時展開的資料夾；以新 Set 取代而非原地修改，呼叫端可能擁有這個集合 */
  transientIds: Ref<Set<string>>;
  onExpand?: (folderId: string) => void;
  delayMs?: number;
}

export interface HoverExpand {
  /** 懸停到某個收合資料夾：同一個資料夾重複呼叫不會重新計時 */
  schedule: (folderId: string) => void;
  cancel: () => void;
}

/** 拖曳懸停在收合資料夾上一段時間後暫時展開它；只影響本次拖曳，不寫入儲存。 */
export function createHoverExpand(options: HoverExpandOptions): HoverExpand {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let targetId: string | null = null;

  const cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    targetId = null;
  };

  const schedule = (folderId: string) => {
    if (targetId === folderId) return;
    cancel();
    targetId = folderId;
    timer = setTimeout(() => {
      timer = null;
      if (targetId !== folderId) return;
      options.transientIds.value = new Set([...options.transientIds.value, folderId]);
      options.onExpand?.(folderId);
    }, options.delayMs ?? HOVER_EXPAND_DELAY_MS);
  };

  return { schedule, cancel };
}

/** 收合狀態扣除拖曳中暫時展開的資料夾 */
export function resolveEffectiveCollapsedIds(
  collapsedIds: ReadonlySet<string> | undefined,
  transientIds: ReadonlySet<string>,
): Set<string> {
  const effective = new Set<string>();
  for (const id of collapsedIds ?? []) {
    if (!transientIds.has(id)) effective.add(id);
  }
  return effective;
}

export type CompletedDrop =
  | { kind: 'bookmark'; targetGroupId: string }
  | { kind: 'folder'; intent: FolderDropIntent };

/**
 * 放下的項目所在的資料夾及其祖先中，屬於本次拖曳暫時展開的那些。
 * 拖曳結束會收回暫時展開；這些資料夾要改成正式展開，否則剛放進去的項目立刻被收起來看不到。
 */
export function resolveTransientFoldersToKeep(
  groups: readonly { id: string; parentId?: string }[],
  transientIds: ReadonlySet<string>,
  drop: CompletedDrop,
): string[] {
  if (transientIds.size === 0) return [];
  const parentOf = new Map(groups.map((group) => [group.id, group.parentId]));
  let folderId: string | undefined =
    drop.kind === 'bookmark'
      ? drop.targetGroupId
      : drop.intent.position === 'inside'
        ? drop.intent.targetFolderId
        : parentOf.get(drop.intent.targetFolderId);
  const keep: string[] = [];
  const visited = new Set<string>();
  while (folderId && !visited.has(folderId)) {
    visited.add(folderId);
    if (transientIds.has(folderId)) keep.push(folderId);
    folderId = parentOf.get(folderId);
  }
  return keep;
}
