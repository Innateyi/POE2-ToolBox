import { nextTick } from 'vue';
import { Feedback, type DragDropManager } from '@dnd-kit/dom';
import { isSortable } from '@dnd-kit/dom/sortable';

export function ensureHappyDomAnimations() {
  if (typeof document !== 'undefined' && typeof document.getAnimations !== 'function') {
    Object.defineProperty(document, 'getAnimations', {
      configurable: true,
      value: () => [],
    });
  }
  if (typeof Element !== 'undefined' && typeof Element.prototype.getAnimations !== 'function') {
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    });
  }
}

export async function flushDndTicks(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await nextTick();
    await Promise.resolve();
  }
}

export async function startDnd(
  manager: DragDropManager,
  id: string,
  coordinates: { x: number; y: number } = { x: 50, y: 100 },
) {
  ensureHappyDomAnimations();
  const source = manager.registry.draggables.get(id);
  if (!source) {
    throw new Error(`Draggable "${id}" is not registered in DragDropManager`);
  }
  manager.actions.start({ source, coordinates });
  await flushDndTicks();
  return source;
}

export function moveDnd(manager: DragDropManager, coordinates: { x: number; y: number }) {
  manager.actions.move({ to: coordinates });
}

export async function stopDnd(
  manager: DragDropManager,
  options: { canceled?: boolean; preserveDropAnimation?: boolean } = {},
) {
  if (!options.preserveDropAnimation) {
    const feedback = manager.registry.plugins.get(Feedback);
    if (feedback && feedback.dropAnimation === undefined) {
      feedback.dropAnimation = null;
    }
  }
  manager.actions.stop({ canceled: options.canceled ?? false });
  await flushDndTicks();
}

export function setSortablePlacement(
  manager: DragDropManager,
  draggableId: string,
  placement: { group?: string; index?: number },
) {
  const source = manager.registry.draggables.get(draggableId) ?? null;
  if (!isSortable(source)) {
    throw new Error(`Draggable "${draggableId}" is not a Sortable`);
  }
  if (placement.group !== undefined) {
    source.sortable.group = placement.group;
  }
  if (placement.index !== undefined) {
    source.sortable.index = placement.index;
  }
  return source;
}

export function registeredDraggableIds(manager: DragDropManager): string[] {
  return Array.from(manager.registry.draggables).map((d) => String(d.id));
}

export function registeredDroppableIds(manager: DragDropManager): string[] {
  return Array.from(manager.registry.droppables).map((d) => String(d.id));
}
