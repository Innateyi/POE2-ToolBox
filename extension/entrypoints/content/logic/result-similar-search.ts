/**
 * 找相似（ADR-0020）在官方結果列上的兩件事：
 * - 「相似」按鈕：只出現在可以找相似的稀有裝備上，按下時交給工作階段開啟面板。
 * - 顯示找相似的批次時，每列加上 Similarity 標章，詞綴行標記達到原數值／在容忍度內／加工後達到／缺少；
 *   PoE 1 需要加工的物品在標章後附簡短加工標籤，懸停顯示 Craft Plan 的步驟與成本。
 */
import {
  craftPlanDetailLines,
  craftPlanShortLabel,
} from '@/utils/similar-item-search/craft-plan-text';
import { t } from '@/utils/i18n';
import {
  draftKeysOfStatId,
  isSimilarSearchEligible,
  similarityPercent,
  type CraftPlan,
  type SimilarBatch,
  type SimilarSearchDraft,
  type SimilarityMark,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';
import type { TradeResultCache } from '@/utils/trade-result-cache';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import {
  RESULT_LEFT_ACTION_BUTTON_CLASS,
  ensureResultEnhancementStyle,
  removeResultEnhancementStyle,
} from './result-enhancement-styles';
import {
  collectResultRows,
  mountLeftAction,
  removeLeftActionsByClass,
  resolveRowId,
} from './result-left-actions';
import {
  RESULT_SIMILAR_BADGE_CLASS,
  RESULT_SIMILAR_BUTTON_CLASS,
  RESULT_SIMILAR_MARK_ATTR,
} from './similar-search-styles';

export type SimilarSearchOpener = (resultId: string, row: Element) => void;

const STAT_FIELD_SELECTOR = '[data-field^="stat."]';
const PROPERTY_FIELD_IDS = new Set([
  'ar',
  'ev',
  'es',
  'ward',
  'dps',
  'pdps',
  'edps',
  'damage',
  'aps',
  'crit',
]);
const PROPERTY_FIELD_SELECTOR = [...PROPERTY_FIELD_IDS]
  .map((field) => `[data-field="${field}"]`)
  .join(', ');
const HIGH_SIMILARITY = 0.95;
const MID_SIMILARITY = 0.75;
/** 全部條件達標（100%）且平均高出達這個百分比以上時，於標章補顯示 `(+XX%)` */
const MIN_EXCESS_PERCENT = 5;

export class ResultSimilarButtonAdapter {
  private opener?: SimilarSearchOpener;
  /** 偏好設定 `enableResultSimilarSearch`；關閉時不顯示按鈕，但保留 opener 供重新開啟 */
  private enabled = true;

  constructor(
    private readonly version: PoeVersion,
    private readonly doc: Document,
    private readonly cache: TradeResultCache,
  ) {}

  /** 設定按下按鈕時的動作；未設定時不顯示按鈕 */
  setOpener(opener: SimilarSearchOpener | undefined): void {
    this.opener = opener;
    this.sync();
  }

  /** 套用偏好設定的開關；opener 與開關都成立才顯示按鈕 */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.sync();
  }

  refresh(): void {
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.apply(root);
  }

  apply(container: Element): void {
    if (!this.isActive()) return;
    let injected = false;
    for (const row of collectResultRows(container)) {
      const id = resolveRowId(row);
      if (!id || row.querySelector(`.${RESULT_SIMILAR_BUTTON_CLASS}`)) continue;
      if (!isSimilarSearchEligible(this.cache.get(id)?.item, this.version)) continue;
      mountLeftAction(row, this.createButton(id, row), this.doc);
      injected = true;
    }
    if (injected) ensureResultEnhancementStyle('similar-search-button', this.doc);
  }

  refreshLocale(): void {
    this.doc.querySelectorAll(`.${RESULT_SIMILAR_BUTTON_CLASS}`).forEach((button) => {
      button.textContent = t('similarSearch.button');
      button.setAttribute('title', t('similarSearch.buttonTitle'));
    });
  }

  cleanup(): void {
    this.opener = undefined;
    this.removeInjected();
  }

  private isActive(): boolean {
    return this.enabled && this.opener !== undefined;
  }

  private sync(): void {
    if (this.isActive()) this.refresh();
    else this.removeInjected();
  }

  private createButton(resultId: string, row: Element): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.className = `${RESULT_LEFT_ACTION_BUTTON_CLASS} ${RESULT_SIMILAR_BUTTON_CLASS}`;
    button.textContent = t('similarSearch.button');
    button.setAttribute('title', t('similarSearch.buttonTitle'));
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.opener?.(resultId, row);
    });
    return button;
  }

  private removeInjected(): void {
    removeLeftActionsByClass(RESULT_SIMILAR_BUTTON_CLASS, this.doc);
    removeResultEnhancementStyle('similar-search-button', this.doc);
  }
}

export interface SimilarMarksView {
  batch: SimilarBatch;
  draft: SimilarSearchDraft;
  englishStatText: (statId: string) => string | undefined;
  /** 面板共用的詞綴行翻譯器（ADR-0011，Craft Plan 提示用）；省略或翻不到時保留英文 */
  translateLine?: (line: string) => string | undefined;
}

interface RowScore {
  similarity: number;
  excess: number;
  marks: Record<string, SimilarityMark>;
  craftPlan?: CraftPlan;
}

const levelOf = (similarity: number): string =>
  similarity >= HIGH_SIMILARITY ? 'high' : similarity >= MID_SIMILARITY ? 'mid' : 'low';

export class ResultSimilarMarksAdapter {
  private view?: SimilarMarksView;
  private scores = new Map<string, RowScore>();

  constructor(private readonly doc: Document) {}

  /** 顯示中的找相似批次；undefined 表示正在看使用者自己的搜尋 */
  setView(view: SimilarMarksView | undefined): void {
    this.view = view;
    this.scores = new Map(
      (view?.batch.results ?? []).map((result) => [
        result.id,
        {
          similarity: result.similarity,
          excess: result.excess ?? 0,
          marks: result.marks,
          ...(result.craftPlan && result.craftPlan.steps.length > 0
            ? { craftPlan: result.craftPlan }
            : {}),
        },
      ]),
    );
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.apply(root);
    if (!view) removeResultEnhancementStyle('similar-search-marks', this.doc);
  }

  apply(container: Element): void {
    for (const row of collectResultRows(container)) {
      const score = this.scores.get(resolveRowId(row));
      if (score && this.view) this.markRow(row, score, this.view);
      else this.clearRow(row);
    }
    if (this.view) ensureResultEnhancementStyle('similar-search-marks', this.doc);
  }

  refreshLocale(): void {
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root && this.view) this.apply(root);
  }

  cleanup(): void {
    this.setView(undefined);
  }

  private markRow(row: Element, score: RowScore, view: SimilarMarksView): void {
    const host = row.querySelector('.left') ?? row;
    let badge = host.querySelector<HTMLElement>(`.${RESULT_SIMILAR_BADGE_CLASS}`);
    if (!badge) {
      badge = this.doc.createElement('div');
      badge.className = RESULT_SIMILAR_BADGE_CLASS;
      host.appendChild(badge);
    }
    const percent = similarityPercent(score.similarity);
    const excessPercent = Math.round(score.excess * 100);
    const similarityText =
      score.similarity >= 1 && excessPercent >= MIN_EXCESS_PERCENT
        ? t('similarSearch.badgeExcess', {
            percent: String(percent),
            excess: String(excessPercent),
          })
        : t('similarSearch.badge', { percent: String(percent) });
    if (score.craftPlan) {
      badge.textContent = t('similarSearch.craft.badge', {
        similarity: similarityText,
        craft: craftPlanShortLabel(score.craftPlan),
      });
      badge.setAttribute('data-craft', 'true');
      badge.setAttribute(
        'title',
        craftPlanDetailLines(score.craftPlan, view.englishStatText, {
          ...(view.translateLine ? { translateLine: view.translateLine } : {}),
        }).join('\n'),
      );
    } else {
      badge.textContent = similarityText;
      badge.removeAttribute('data-craft');
      badge.removeAttribute('title');
    }
    badge.setAttribute('data-level', levelOf(score.similarity));
    row.querySelectorAll(STAT_FIELD_SELECTOR).forEach((field) => {
      const statId = (field.getAttribute('data-field') ?? '').replace(/^stat\./, '');
      const key = draftKeysOfStatId(statId, view.englishStatText, view.draft.version).find(
        (candidate) => score.marks[candidate],
      );
      const target = field.parentElement ?? field;
      if (key) target.setAttribute(RESULT_SIMILAR_MARK_ATTR, score.marks[key]);
      else target.removeAttribute(RESULT_SIMILAR_MARK_ATTR);
    });
    row.querySelectorAll(PROPERTY_FIELD_SELECTOR).forEach((field) => {
      const propertyId = field.getAttribute('data-field') ?? '';
      if (!PROPERTY_FIELD_IDS.has(propertyId)) return;
      const inAdditional = field.closest('.itemPopupAdditional') !== null;
      const target = inAdditional ? field : (field.parentElement ?? field);
      if (field.classList.contains('invisible')) {
        target.removeAttribute(RESULT_SIMILAR_MARK_ATTR);
        return;
      }
      const mark = score.marks[propertyId];
      if (mark) target.setAttribute(RESULT_SIMILAR_MARK_ATTR, mark);
      else target.removeAttribute(RESULT_SIMILAR_MARK_ATTR);
    });
  }

  private clearRow(row: Element): void {
    row.querySelector(`.${RESULT_SIMILAR_BADGE_CLASS}`)?.remove();
    row.querySelectorAll(`[${RESULT_SIMILAR_MARK_ATTR}]`).forEach((element) => {
      element.removeAttribute(RESULT_SIMILAR_MARK_ATTR);
    });
  }
}
