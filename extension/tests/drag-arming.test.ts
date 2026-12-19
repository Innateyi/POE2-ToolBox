// @vitest-environment happy-dom
import { effectScope, nextTick, shallowRef } from 'vue';
import { describe, expect, it } from 'vitest';
import { useDragArming } from '@/components/sidebar/composables/useDragArming';

function pointer(type: string, init: PointerEventInit = {}) {
  return new PointerEvent(type, { bubbles: true, composed: true, button: 0, ...init });
}

describe('useDragArming', () => {
  const setup = () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="bookmark-row-item"><span class="name">B</span></div>
      <button class="folder-drag-handle"><svg></svg></button>
      <div class="other"></div>`;
    document.body.replaceChildren(root);
    const rootRef = shallowRef<HTMLElement | null>(root);
    const scope = effectScope();
    const { isArmed } = scope.run(() => useDragArming(rootRef))!;
    return { root, rootRef, scope, isArmed };
  };

  it('arms on a primary press over a draggable element and disarms on release', () => {
    const { root, scope, isArmed } = setup();
    root.querySelector('.name')!.dispatchEvent(pointer('pointerdown'));
    expect(isArmed.value).toBe(true);
    window.dispatchEvent(pointer('pointerup'));
    expect(isArmed.value).toBe(false);

    root.querySelector('svg')!.dispatchEvent(pointer('pointerdown'));
    expect(isArmed.value).toBe(true);
    window.dispatchEvent(pointer('pointercancel'));
    expect(isArmed.value).toBe(false);
    scope.stop();
  });

  it('ignores presses elsewhere or with other buttons', () => {
    const { root, scope, isArmed } = setup();
    root.querySelector('.other')!.dispatchEvent(pointer('pointerdown'));
    root.querySelector('.name')!.dispatchEvent(pointer('pointerdown', { button: 2 }));
    expect(isArmed.value).toBe(false);
    scope.stop();
  });

  it('follows the root element and stops listening when disposed', async () => {
    const { root, rootRef, scope, isArmed } = setup();
    rootRef.value = null;
    await nextTick();
    root.querySelector('.name')!.dispatchEvent(pointer('pointerdown'));
    expect(isArmed.value).toBe(false);

    rootRef.value = root;
    await nextTick();
    root.querySelector('.name')!.dispatchEvent(pointer('pointerdown'));
    expect(isArmed.value).toBe(true);
    scope.stop();
    expect(isArmed.value).toBe(false);
    root.querySelector('.name')!.dispatchEvent(pointer('pointerdown'));
    expect(isArmed.value).toBe(false);
  });
});
