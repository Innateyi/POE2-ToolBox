/**
 * 跨資料夾拖曳書籤時的版面位移動畫（FLIP）。
 *
 * dnd-kit 只替索引有變的書籤列做位移動畫；佔位列移到另一個資料夾時，中間的資料夾卡片（標題、邊框）
 * 會因上方卡片變矮或變高而瞬間跳位，和同資料夾內平滑交換的手感不一致。這裡在搬移前記下捲動視窗
 * 附近資料夾卡片與書籤列的位置，搬移後在下一次繪製前，讓卡片整張從舊位置滑到新位置；卡片內的
 * 書籤列（含 dnd-kit 自己的動畫）改成相對卡片的位移，避免和卡片的位移疊加。
 */

export interface DragFlipTransition {
  duration: number;
  easing: string;
}

export interface CrossFolderFlipOptions {
  resolveRoot: () => ParentNode | null;
  isNear: (element: Element) => boolean;
  transition: DragFlipTransition;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
}

export interface CrossFolderFlip {
  /** 在佔位列跨資料夾搬移之前呼叫；同一影格內重複呼叫只保留第一次的位置 */
  capture: () => void;
  cancel: () => void;
}

const CARD_SELECTOR = '.group-container[data-group-id]';
const LEAF_SELECTOR = '.bookmark-row-item, .compact-drop-zone';
const MIN_DELTA_PX = 0.5;

interface Snapshot {
  cards: Map<HTMLElement, number>;
  leaves: Map<HTMLElement, number>;
}

function parseTranslateY(value: string): number {
  if (!value || value === 'none') return 0;
  const parts = value.trim().split(/\s+/);
  return parts.length > 1 ? parseFloat(parts[1]) || 0 : 0;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function translateKeyframes(fromY: number): Keyframe[] {
  return [{ translate: `0px ${fromY}px` }, { translate: '0px 0px' }];
}

/** 剛建立（還沒跑過一個影格）的動畫才是這次搬移觸發的 */
const FRESH_ANIMATION_MS = 32;

type ForeignTranslate =
  | { kind: 'none' }
  | { kind: 'fresh'; effect: KeyframeEffect }
  | { kind: 'running' };

/** 元素上由別人（dnd-kit）建立、作用在 translate 的最新一個動畫 */
function findForeignTranslate(element: Element): ForeignTranslate {
  let latest: Animation | null = null;
  for (const animation of element.getAnimations()) {
    if (animation.playState === 'finished') continue;
    const effect = animation.effect;
    if (
      effect instanceof KeyframeEffect &&
      effect.getKeyframes().some((frame) => 'translate' in frame)
    ) {
      latest = animation;
    }
  }
  if (!latest) return { kind: 'none' };
  const elapsed = Number(latest.currentTime ?? 0);
  return latest.pending || elapsed < FRESH_ANIMATION_MS
    ? { kind: 'fresh', effect: latest.effect as KeyframeEffect }
    : { kind: 'running' };
}

export function createCrossFolderFlip(options: CrossFolderFlipOptions): CrossFolderFlip {
  const requestFrame = options.requestFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle));
  const ownAnimations = new WeakMap<Element, Animation>();
  let pending: Snapshot | null = null;
  let frame: number | null = null;

  const animate = (element: HTMLElement, fromY: number) => {
    const animation = element.animate(translateKeyframes(fromY), {
      duration: options.transition.duration,
      easing: options.transition.easing,
    });
    ownAnimations.set(element, animation);
  };

  const play = () => {
    frame = null;
    const snapshot = pending;
    pending = null;
    if (!snapshot) return;

    // 1. 先停掉上一輪自己的動畫，讓之後量到的是實際版面位置（批次寫入，避免讀寫交錯造成多次排版）
    for (const element of [...snapshot.cards.keys(), ...snapshot.leaves.keys()]) {
      ownAnimations.get(element)?.cancel();
      ownAnimations.delete(element);
    }

    // 2. 一次讀完所有位置
    const cardDeltas = new Map<HTMLElement, number>();
    for (const [card, before] of snapshot.cards) {
      if (!card.isConnected) continue;
      cardDeltas.set(card, before - card.getBoundingClientRect().top);
    }
    const leafPlans: Array<{ element: HTMLElement; fromY: number; fresh: KeyframeEffect | null }> =
      [];
    for (const [leaf, before] of snapshot.leaves) {
      if (!leaf.isConnected || leaf.hasAttribute('data-dnd-dragging')) continue;
      const foreign = findForeignTranslate(leaf);
      // 先前搬移留下、仍在播放的 dnd-kit 動畫是相對位移，隨卡片一起移動即可，不另外處理
      if (foreign.kind === 'running') continue;
      // 動畫中的元素：getBoundingClientRect 含目前的 translate，扣掉才是版面位置
      const animatedY =
        foreign.kind === 'fresh' ? parseTranslateY(getComputedStyle(leaf).translate) : 0;
      const layoutTop = leaf.getBoundingClientRect().top - animatedY;
      const card = leaf.closest<HTMLElement>(CARD_SELECTOR);
      const cardDelta = (card && cardDeltas.get(card)) || 0;
      leafPlans.push({
        element: leaf,
        fromY: before - layoutTop - cardDelta,
        fresh: foreign.kind === 'fresh' ? foreign.effect : null,
      });
    }

    // 3. 寫入動畫：卡片整張位移，卡片內的列改成相對卡片的位移
    for (const [card, delta] of cardDeltas) {
      if (Math.abs(delta) >= MIN_DELTA_PX) animate(card, delta);
    }
    for (const { element, fromY, fresh } of leafPlans) {
      if (fresh) {
        // 沿用 dnd-kit 的動畫（不 cancel，以免它的 finished promise 被拒絕），只改起點
        fresh.setKeyframes(translateKeyframes(fromY));
      } else if (Math.abs(fromY) >= MIN_DELTA_PX) {
        animate(element, fromY);
      }
    }
  };

  const capture = () => {
    if (pending || prefersReducedMotion()) return;
    const root = options.resolveRoot();
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const cards = new Map<HTMLElement, number>();
    const leaves = new Map<HTMLElement, number>();
    for (const card of root.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
      if (card.hasAttribute('data-dnd-placeholder') || !options.isNear(card)) continue;
      if (typeof card.animate !== 'function') return;
      cards.set(card, card.getBoundingClientRect().top);
      for (const leaf of card.querySelectorAll<HTMLElement>(LEAF_SELECTOR)) {
        if (leaf.hasAttribute('data-dnd-dragging')) continue;
        leaves.set(leaf, leaf.getBoundingClientRect().top);
      }
    }
    if (cards.size === 0) return;
    pending = { cards, leaves };
    frame = requestFrame(play);
  };

  const cancel = () => {
    if (frame !== null) cancelFrame(frame);
    frame = null;
    pending = null;
  };

  return { capture, cancel };
}
