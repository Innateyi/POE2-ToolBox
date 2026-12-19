// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installNumberInputWheelGuard } from '@/entrypoints/content/logic/number-input-wheel-guard';

const wheel = (target: EventTarget) => {
  const event = new WheelEvent('wheel', {
    bubbles: true,
    composed: true,
    cancelable: true,
    deltaY: 100,
  });
  target.dispatchEvent(event);
  return event;
};

describe('number input wheel guard', () => {
  let enabled: boolean;
  let cleanup: () => void;

  beforeEach(() => {
    enabled = true;
    document.body.innerHTML = `
      <input id="min" type="number" class="form-control minmax" value="10">
      <input id="other" type="number" value="5">
      <input id="text" type="text" value="abc">`;
    cleanup = installNumberInputWheelGuard(() => enabled);
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  const input = (id: string) => document.getElementById(id) as HTMLInputElement;

  it('blurs the focused number input so the wheel scrolls instead of stepping the value', () => {
    input('min').focus();
    const event = wheel(input('min'));
    // happy-dom 不會步進數值，所以只能驗證失焦（Chrome 只對聚焦中的欄位步進）
    expect(document.activeElement).not.toBe(input('min'));
    // 不取消事件，頁面才能照常原生捲動
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps native behaviour when the preference is off', () => {
    enabled = false;
    input('min').focus();
    wheel(input('min'));
    expect(document.activeElement).toBe(input('min'));
  });

  it('leaves focus alone when the wheel is over an unfocused number input', () => {
    input('min').focus();
    wheel(input('other'));
    expect(document.activeElement).toBe(input('min'));
  });

  it('ignores non-number inputs', () => {
    input('text').focus();
    wheel(input('text'));
    expect(document.activeElement).toBe(input('text'));
  });

  it('covers number inputs inside the extension shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<input type="number" value="3">';
    const shadowInput = shadow.querySelector('input') as HTMLInputElement;
    shadowInput.focus();
    expect(shadow.activeElement).toBe(shadowInput);
    wheel(shadowInput);
    expect(shadow.activeElement).not.toBe(shadowInput);
  });

  it('stops guarding after cleanup', () => {
    cleanup();
    input('min').focus();
    wheel(input('min'));
    expect(document.activeElement).toBe(input('min'));
    cleanup = () => undefined;
  });
});
