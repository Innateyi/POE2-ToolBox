// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCrossFolderFlip } from '@/components/sidebar/composables/bookmark-drag-flip';

type Tops = Map<Element, number>;

function stubTop(element: HTMLElement, tops: Tops) {
  element.getBoundingClientRect = () => {
    const top = tops.get(element) ?? 0;
    return { top, bottom: top + 40, left: 0, right: 300, width: 300, height: 40 } as DOMRect;
  };
}

function createCard(groupId: string, rowIds: string[]) {
  const card = document.createElement('div');
  card.className = 'group-container';
  card.setAttribute('data-group-id', groupId);
  const wrapper = document.createElement('div');
  wrapper.className = 'bookmark-list-wrapper';
  card.appendChild(wrapper);
  const rows = rowIds.map((id) => {
    const row = document.createElement('div');
    row.className = 'bookmark-row-item';
    row.setAttribute('data-id', id);
    wrapper.appendChild(row);
    return row;
  });
  return { card, wrapper, rows };
}

describe('createCrossFolderFlip', () => {
  let animateCalls: Array<{ element: Element; keyframes: Keyframe[] }>;

  beforeEach(() => {
    document.body.innerHTML = '';
    animateCalls = [];
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value(this: Element, keyframes: Keyframe[]) {
        animateCalls.push({ element: this, keyframes });
        return { cancel: vi.fn() } as unknown as Animation;
      },
    });
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('slides cards that shifted and animates rows relative to their card', () => {
    const root = document.createElement('div');
    const a = createCard('a', ['a1', 'a2']);
    const b = createCard('b', ['b1']);
    const far = createCard('far', ['f1']);
    root.append(a.card, b.card, far.card);
    document.body.appendChild(root);

    const tops: Tops = new Map();
    for (const el of [a.card, ...a.rows, b.card, ...b.rows, far.card, ...far.rows]) {
      stubTop(el, tops);
    }
    // 搬移前：a 有兩列，b 在下方
    tops.set(a.card, 0).set(a.rows[0], 40).set(a.rows[1], 80);
    tops.set(b.card, 140).set(b.rows[0], 180);

    let frame: (() => void) | null = null;
    const flip = createCrossFolderFlip({
      resolveRoot: () => root,
      isNear: (el) => el !== far.card,
      transition: { duration: 200, easing: 'ease' },
      requestFrame: (cb) => {
        frame = cb;
        return 1;
      },
      cancelFrame: vi.fn(),
    });

    flip.capture();
    // 同一影格內再次 capture 不覆蓋第一次的位置
    tops.set(a.card, 999);
    flip.capture();
    tops.set(a.card, 0);

    // 佔位列 a2 搬到 b 的第一列：a 變矮，b 往上 40px
    b.wrapper.prepend(a.rows[1]);
    tops.set(a.rows[1], 140);
    tops.set(b.card, 100).set(b.rows[0], 180);

    expect(frame).not.toBeNull();
    frame!();

    const byElement = new Map(animateCalls.map((call) => [call.element, call.keyframes]));
    // b 卡片從舊位置（下方 40px）滑上來
    expect(byElement.get(b.card)).toEqual([{ translate: '0px 40px' }, { translate: '0px 0px' }]);
    // 位置不變的卡片與遠離視窗的卡片不動
    expect(byElement.has(a.card)).toBe(false);
    expect(byElement.has(far.card)).toBe(false);
    // 佔位列：畫面上要從舊位置 80 出發；新版面 140 加上卡片起始位移 +40，所以相對卡片從 -100px 開始
    expect(byElement.get(a.rows[1])).toEqual([
      { translate: '0px -100px' },
      { translate: '0px 0px' },
    ]);
    // b1 畫面位置不變（180），但卡片從 +40 出發，所以相對卡片從 -40px 開始（看起來是被佔位列往下推）
    expect(byElement.get(b.rows[0])).toEqual([
      { translate: '0px -40px' },
      { translate: '0px 0px' },
    ]);
    // 沒有移動的列不建立動畫
    expect(byElement.has(a.rows[0])).toBe(false);
  });

  it('drops a pending capture when cancelled', () => {
    const root = document.createElement('div');
    const a = createCard('a', ['a1']);
    root.append(a.card);
    const cancelFrame = vi.fn();
    const flip = createCrossFolderFlip({
      resolveRoot: () => root,
      isNear: () => true,
      transition: { duration: 200, easing: 'ease' },
      requestFrame: () => 7,
      cancelFrame,
    });

    flip.capture();
    flip.cancel();

    expect(cancelFrame).toHaveBeenCalledWith(7);
  });
});
