// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  captureDragOriginSlot,
  restoreToDragOriginSlot,
} from '@/components/sidebar/composables/drag-origin-slot';

function makeList(ids: string[]) {
  const parent = document.createElement('div');
  // Vue v-for fragment 以空文字節點作為起訖錨點
  const start = document.createTextNode('');
  const end = document.createTextNode('');
  parent.append(start);
  const rows = ids.map((id) => {
    const row = document.createElement('div');
    row.setAttribute('data-id', id);
    parent.append(row);
    return row;
  });
  parent.append(end);
  document.body.append(parent);
  return { parent, rows, start, end };
}

const order = (parent: Element) =>
  Array.from(parent.children).map((el) => el.getAttribute('data-id'));

describe('drag origin slot', () => {
  it('restores a row moved into another container back before its original sibling', () => {
    const a = makeList(['a1', 'a2', 'a3']);
    const b = makeList(['b1']);
    const slot = captureDragOriginSlot(a.rows[1]);

    b.parent.insertBefore(a.rows[1], b.end);
    expect(restoreToDragOriginSlot(a.rows[1], slot)).toBe(true);

    expect(order(a.parent)).toEqual(['a1', 'a2', 'a3']);
    expect(order(b.parent)).toEqual(['b1']);
  });

  it('restores the last row before the Vue fragment end anchor, not after it', () => {
    const a = makeList(['a1', 'a2']);
    const slot = captureDragOriginSlot(a.rows[1]);

    a.parent.insertBefore(a.rows[1], a.rows[0]);
    expect(restoreToDragOriginSlot(a.rows[1], slot)).toBe(true);

    expect(order(a.parent)).toEqual(['a1', 'a2']);
    expect(a.parent.lastChild).toBe(a.end);
  });

  it('skips a Feedback placeholder that was captured as the next sibling', () => {
    const a = makeList(['a1', 'a2']);
    const placeholder = document.createElement('div');
    placeholder.setAttribute('data-dnd-placeholder', '');
    a.parent.insertBefore(placeholder, a.rows[1]);
    const slot = captureDragOriginSlot(a.rows[0]);

    placeholder.remove();
    a.parent.insertBefore(a.rows[0], a.end);
    expect(restoreToDragOriginSlot(a.rows[0], slot)).toBe(true);

    expect(order(a.parent)).toEqual(['a1', 'a2']);
  });

  it('reports failure when the original container is gone so the caller can remount', () => {
    const a = makeList(['a1', 'a2']);
    const b = makeList([]);
    const slot = captureDragOriginSlot(a.rows[0]);

    b.parent.append(a.rows[0]);
    a.parent.remove();

    expect(restoreToDragOriginSlot(a.rows[0], slot)).toBe(false);
  });

  it('reports failure when the original anchor moved to another parent', () => {
    const a = makeList(['a1', 'a2']);
    const b = makeList([]);
    const slot = captureDragOriginSlot(a.rows[0]);

    b.parent.append(a.rows[1]);

    expect(restoreToDragOriginSlot(a.rows[0], slot)).toBe(false);
  });

  it('refuses to move an element that is still mid drop animation', () => {
    const a = makeList(['a1', 'a2']);
    const slot = captureDragOriginSlot(a.rows[0]);
    a.rows[0].setAttribute('data-dnd-dragging', '');

    expect(restoreToDragOriginSlot(a.rows[0], slot)).toBe(false);
  });
});
