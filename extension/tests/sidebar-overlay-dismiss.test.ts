// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, shallowRef } from 'vue';
import { useSidebarOverlayDismiss } from '@/components/sidebar/composables/useSidebarOverlayDismiss';

function setup(initiallyActive = true) {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const inner = document.createElement('button');
  shadow.appendChild(inner);
  const outside = document.createElement('button');
  document.body.append(host, outside);

  const active = shallowRef(initiallyActive);
  const dismiss = vi.fn();
  const scope = effectScope();
  scope.run(() => useSidebarOverlayDismiss({ active, host: () => host, dismiss }));
  return { shadow, inner, outside, active, dismiss, scope };
}

const pointerDown = (target: Element) =>
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
const pressEscape = (target: Element = document.body) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }),
  );

describe('useSidebarOverlayDismiss', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('closes the floating sidebar when the user presses down on the page', () => {
    const { outside, dismiss, scope } = setup();
    pointerDown(outside);
    expect(dismiss).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it('keeps the sidebar open when the press is inside it', () => {
    const { inner, dismiss, scope } = setup();
    pointerDown(inner);
    expect(dismiss).not.toHaveBeenCalled();
    scope.stop();
  });

  it('closes on Escape unless a dialog or menu inside the sidebar is open', () => {
    const { shadow, inner, dismiss, scope } = setup();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    shadow.appendChild(dialog);
    pressEscape(inner);
    expect(dismiss).not.toHaveBeenCalled();

    dialog.remove();
    pressEscape(inner);
    expect(dismiss).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it('ignores dialogs that stay mounted but hidden', () => {
    const { shadow, inner, dismiss, scope } = setup();
    const hiddenDialog = document.createElement('div');
    hiddenDialog.setAttribute('role', 'dialog');
    hiddenDialog.checkVisibility = () => false;
    shadow.appendChild(hiddenDialog);
    pressEscape(inner);
    expect(dismiss).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it('does nothing while the sidebar is pinned or collapsed, and stops listening on dispose', async () => {
    const { outside, active, dismiss, scope } = setup(false);
    pointerDown(outside);
    pressEscape();
    expect(dismiss).not.toHaveBeenCalled();

    active.value = true;
    await nextTick();
    pointerDown(outside);
    expect(dismiss).toHaveBeenCalledTimes(1);

    scope.stop();
    pointerDown(outside);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
