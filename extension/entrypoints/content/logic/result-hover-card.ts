/**
 * 官方結果頁的自訂懸停卡（符文覆寫拆解卡、換算價對照卡共用）。
 *
 * 取代延遲且只能放純文字的原生 `title`：掛在 `document.body` 並設 `pointer-events: none`，
 * 確保絕不阻擋使用者點擊官方 `.s[data-field]` 欄位觸發官方排序。
 * 同時只顯示一張；滑鼠移開、捲動或按 Escape 即關閉。卡片內容由各功能自行組成。
 */
import { ensureResultEnhancementStyle } from './result-enhancement-styles';

export const RESULT_HOVER_CARD_CLASS = 'poexd-hover-card';

type CardBuilder = () => HTMLElement | null | undefined;

export interface ResultHoverCardOptions {
  /**
   * 優先放在錨點下方。預設依版型決定：Compact 版型的錨點多在列右上角，優先放左側；
   * 錨點在列底部（例如標價）時應設為 true。
   */
  preferBelow?: boolean;
}

interface CardBinding {
  build: CardBuilder;
  options: ResultHoverCardOptions;
}

const cardBindings = new WeakMap<HTMLElement, CardBinding>();
const dismissTeardowns = new WeakMap<Document, () => void>();

interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export function removeResultHoverCard(doc: Document): void {
  doc.querySelectorAll(`.${RESULT_HOVER_CARD_CLASS}`).forEach((el) => el.remove());
  dismissTeardowns.get(doc)?.();
  dismissTeardowns.delete(doc);
}

function listenForDismiss(doc: Document): void {
  if (dismissTeardowns.has(doc) || typeof doc.addEventListener !== 'function') return;
  const dismiss = () => removeResultHoverCard(doc);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') dismiss();
  };
  doc.addEventListener('scroll', dismiss, true);
  doc.addEventListener('keydown', onKeyDown);
  dismissTeardowns.set(doc, () => {
    doc.removeEventListener('scroll', dismiss, true);
    doc.removeEventListener('keydown', onKeyDown);
  });
}

/**
 * 讓元素在滑鼠移入時顯示懸停卡。可重複呼叫：之後的呼叫只更新卡片內容的產生方式，
 * 不會重複綁定事件；`build` 回傳空值時不顯示。
 */
export function bindResultHoverCard(
  el: HTMLElement,
  build: CardBuilder,
  options: ResultHoverCardOptions = {},
): void {
  cardBindings.set(el, { build, options });
  if (el.dataset.poexdHoverCardBound === '1') return;
  el.dataset.poexdHoverCardBound = '1';
  el.addEventListener('mouseenter', () => {
    const binding = cardBindings.get(el);
    const card = binding?.build();
    if (card && binding) showResultHoverCard(el.ownerDocument, el, card, binding.options);
    else removeResultHoverCard(el.ownerDocument);
  });
  el.addEventListener('mouseleave', () => {
    removeResultHoverCard(el.ownerDocument);
  });
}

/** 取消元素的懸停卡（已綁定的事件保留，但之後移入不再顯示） */
export function unbindResultHoverCard(el: HTMLElement): void {
  cardBindings.delete(el);
}

export function showResultHoverCard(
  doc: Document,
  anchor: HTMLElement,
  card: HTMLElement,
  options: ResultHoverCardOptions = {},
): HTMLElement {
  removeResultHoverCard(doc);
  card.classList.add(RESULT_HOVER_CARD_CLASS);
  card.setAttribute('role', 'tooltip');
  ensureResultEnhancementStyle('hover-card', doc);
  doc.body?.appendChild(card);
  placeHoverCard(doc, anchor, card, options);
  listenForDismiss(doc);
  return card;
}

function overlapArea(
  left: number,
  top: number,
  width: number,
  height: number,
  other: RectLike | null,
): number {
  if (!other || other.width <= 0 || other.height <= 0) return 0;
  const x = Math.max(0, Math.min(left + width, other.right) - Math.max(left, other.left));
  const y = Math.max(0, Math.min(top + height, other.bottom) - Math.max(top, other.top));
  return x * y;
}

function clampCoord(val: number, min: number, max: number): number {
  return max < min ? min : Math.max(min, Math.min(max, val));
}

function findRowTitleRect(anchor: HTMLElement): RectLike | null {
  const row = anchor.closest?.('.row');
  if (!row) return null;
  // 對應官方 DOM 契約（e2e/official-page-contract.ts: row-item-header）
  const titleEl = row.querySelector<HTMLElement>('.item-popup__header-line');
  if (!titleEl || typeof titleEl.getBoundingClientRect !== 'function') return null;
  const r = titleEl.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

function findProtectedAnchorRect(anchor: HTMLElement, fallback: RectLike): RectLike {
  const fieldEl = anchor.closest?.('[data-field]');
  if (!fieldEl || typeof fieldEl.getBoundingClientRect !== 'function') return fallback;
  const r = fieldEl.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : fallback;
}

/** 卡片可用的水平範圍：視窗內且不超出結果區（避免蓋到停靠在旁的側邊欄） */
function resolveHorizontalBounds(anchor: HTMLElement, vw: number, margin: number) {
  const results = anchor.closest?.('.results');
  const r =
    results && typeof results.getBoundingClientRect === 'function'
      ? results.getBoundingClientRect()
      : null;
  if (!r || r.width <= 0) return { minX: margin, maxX: vw - margin };
  return { minX: Math.max(margin, r.left), maxX: Math.min(vw - margin, r.right) };
}

/** 依序嘗試錨點周圍的位置，挑不蓋錨點欄位、不超出可用範圍、不蓋該列標題的那一個 */
function placeHoverCard(
  doc: Document,
  anchor: HTMLElement,
  card: HTMLElement,
  options: ResultHoverCardOptions,
): void {
  const rect =
    typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null;
  if (!rect) return;
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? 1280;
  const vh = win?.innerHeight ?? 800;
  const margin = 8;
  const vGap = 8;
  const hGap = 12;
  const width = card.offsetWidth || 280;
  const height = card.offsetHeight || 180;
  const anchorBox = findProtectedAnchorRect(anchor, rect);
  const titleRect = findRowTitleRect(anchor);
  const { minX, maxX } = resolveHorizontalBounds(anchor, vw, margin);
  const preferSide = !options.preferBelow && Boolean(anchor.closest?.('.results.compact'));
  const nearRightEdge = anchorBox.right > maxX - width;

  const belowLeft = clampCoord(
    nearRightEdge ? anchorBox.right - width : anchorBox.left,
    minX,
    maxX - width,
  );
  const sideTop = clampCoord(anchorBox.top - 8, margin, vh - height - margin);

  const candidates = preferSide
    ? [
        // Compact 版型錨點在列右上角：優先放錨點左側，避開右邊界與標題
        { left: anchorBox.left - width - hGap, top: sideTop },
        { left: belowLeft, top: anchorBox.bottom + vGap },
        { left: anchorBox.right + hGap, top: sideTop },
        { left: belowLeft, top: anchorBox.top - height - vGap },
      ]
    : [
        // Default 版型或錨點在列底部（例如標價）：優先放下方，再放右側（避開左側物品卡片本體與標題）
        { left: belowLeft, top: anchorBox.bottom + vGap },
        { left: anchorBox.right + hGap, top: sideTop },
        { left: anchorBox.left - width - hGap, top: sideTop },
        { left: belowLeft, top: anchorBox.top - height - vGap },
      ];

  let best = candidates[0];
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    const overflowX = Math.max(0, minX - c.left) + Math.max(0, c.left + width - maxX);
    const overflowY = Math.max(0, margin - c.top) + Math.max(0, c.top + height - (vh - margin));
    const clampedLeft = clampCoord(c.left, minX, maxX - width);
    const clampedTop = clampCoord(c.top, margin, vh - height - margin);
    const anchorHit = overlapArea(clampedLeft, clampedTop, width, height, anchorBox);
    const titleHit = overlapArea(clampedLeft, clampedTop, width, height, titleRect);

    // 權重：不蓋該欄位與錨點 > 不超出可用範圍 > 不蓋該行標題 > 維持偏好方向順序
    const score =
      (anchorHit > 0 ? 1e9 + anchorHit : 0) +
      (overflowX + overflowY > 0 ? 1e6 + (overflowX + overflowY) * 100 : 0) +
      (titleHit > 0 ? 1e3 + titleHit : 0) +
      i;

    if (score < bestScore) {
      bestScore = score;
      best = { left: clampedLeft, top: clampedTop };
    }
  }

  card.style.left = `${Math.round(best.left)}px`;
  card.style.top = `${Math.round(best.top)}px`;
}
