// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  bindResultHoverCard,
  removeResultHoverCard,
} from '@/entrypoints/content/logic/result-hover-card';

function makeAnchor(): HTMLElement {
  const anchor = document.createElement('span');
  document.body.appendChild(anchor);
  return anchor;
}

function makeCard(text: string): HTMLElement {
  const card = document.createElement('div');
  card.className = 'test-card';
  card.textContent = text;
  return card;
}

const cards = () => Array.from(document.querySelectorAll('.poexd-hover-card'));

afterEach(() => {
  removeResultHoverCard(document);
  document.body.replaceChildren();
  document.head.replaceChildren();
});

describe('result hover card', () => {
  it('shows one card on hover and removes it on mouseleave', () => {
    const anchor = makeAnchor();
    bindResultHoverCard(anchor, () => makeCard('A'));

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    expect(cards()).toHaveLength(1);
    const [card] = cards();
    expect(card.getAttribute('role')).toBe('tooltip');
    expect(card.classList.contains('test-card')).toBe(true);
    expect(card.parentElement).toBe(document.body);
    expect((card as HTMLElement).style.left).toMatch(/px$/);
    expect(document.getElementById('poexd-hover-card-style')).not.toBeNull();

    anchor.dispatchEvent(new MouseEvent('mouseleave'));
    expect(cards()).toHaveLength(0);
  });

  it('keeps only the newest card when another anchor is hovered', () => {
    const first = makeAnchor();
    const second = makeAnchor();
    bindResultHoverCard(first, () => makeCard('A'));
    bindResultHoverCard(second, () => makeCard('B'));

    first.dispatchEvent(new MouseEvent('mouseenter'));
    second.dispatchEvent(new MouseEvent('mouseenter'));
    expect(cards().map((card) => card.textContent)).toEqual(['B']);
  });

  it('closes on page scroll and on Escape', () => {
    const anchor = makeAnchor();
    bindResultHoverCard(anchor, () => makeCard('A'));

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    document.dispatchEvent(new Event('scroll'));
    expect(cards()).toHaveLength(0);

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(cards()).toHaveLength(0);
  });

  it('uses the latest builder without binding twice, and skips empty content', () => {
    const anchor = makeAnchor();
    bindResultHoverCard(anchor, () => makeCard('old'));
    bindResultHoverCard(anchor, () => makeCard('new'));

    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    expect(cards().map((card) => card.textContent)).toEqual(['new']);

    bindResultHoverCard(anchor, () => null);
    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    expect(cards()).toHaveLength(0);
  });

  describe('placement', () => {
    function rect(left: number, top: number, width: number, height: number): DOMRect {
      return {
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      };
    }

    function makeCompactAnchor(anchorLeft: number): HTMLElement {
      const results = document.createElement('div');
      results.className = 'results compact';
      results.getBoundingClientRect = () => rect(400, 0, 800, 600);
      const anchor = document.createElement('span');
      anchor.getBoundingClientRect = () => rect(anchorLeft, 300, 80, 20);
      results.appendChild(anchor);
      document.body.appendChild(results);
      return anchor;
    }

    const placed = () => {
      const card = document.querySelector<HTMLElement>('.poexd-hover-card')!;
      return { left: card.style.left, top: card.style.top };
    };

    it('puts the card left of a compact-layout anchor by default', () => {
      const anchor = makeCompactAnchor(800);
      bindResultHoverCard(anchor, () => makeCard('A'));
      anchor.dispatchEvent(new MouseEvent('mouseenter'));
      // 寬度在測試環境取預設 280：800 - 280 - 12
      expect(placed()).toEqual({ left: '508px', top: '292px' });
    });

    it('puts the card below the anchor when asked to', () => {
      const anchor = makeCompactAnchor(500);
      bindResultHoverCard(anchor, () => makeCard('A'), { preferBelow: true });
      anchor.dispatchEvent(new MouseEvent('mouseenter'));
      expect(placed()).toEqual({ left: '500px', top: '328px' });
    });

    it('keeps the card inside the results area, away from a docked sidebar', () => {
      const anchor = makeCompactAnchor(420);
      bindResultHoverCard(anchor, () => makeCard('A'));
      anchor.dispatchEvent(new MouseEvent('mouseenter'));
      // 左側放不下（會跑到結果區左緣 400 之外），改放下方
      expect(placed()).toEqual({ left: '420px', top: '328px' });
    });
  });
});
