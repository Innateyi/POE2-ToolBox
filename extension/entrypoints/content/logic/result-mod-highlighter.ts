import { isWeightedGroupType } from '@/utils/criteria-overlay';
import type {
  ResultModHighlightColor,
  ResultModHighlightStyle,
} from '@/utils/preferences-contract';
import {
  RESULT_MOD_HIGHLIGHT_COLOR_ATTR,
  RESULT_MOD_HIGHLIGHT_STYLE_ATTR,
} from '@/utils/result-mod-highlight';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import {
  ensureResultEnhancementStyle,
  removeResultEnhancementStyle,
} from './result-enhancement-styles';

type UnknownRecord = Record<string, unknown>;

export class ResultModHighlighterAdapter {
  private enabled = false;
  private paused = false;
  private activeStatIds = new Set<string>();

  constructor(private readonly doc: Document) {}

  handleSearchQuery(_searchId: string, criteria: unknown): void {
    this.activeStatIds = extractEnabledStatIds(criteria);
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.apply(root);
  }

  setAppearance(style: ResultModHighlightStyle, color: ResultModHighlightColor): void {
    const rootEl = this.doc.documentElement;
    if (!rootEl) return;
    rootEl.setAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR, style);
    rootEl.setAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR, color);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.removeHighlights();
      return;
    }
    if (this.paused) return;
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.apply(root);
  }

  /** 找相似合成批次顯示中暫停套用原搜尋篩選高亮，避免覆蓋語意達標標記與破版；切回原搜尋時自動復原 */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.removeHighlights();
      return;
    }
    if (!this.enabled) return;
    const root = this.doc.querySelector(TRADE_RESULTS_SELECTOR);
    if (root) this.apply(root);
  }

  apply(container: Element): void {
    if (!this.enabled || this.paused) return;

    const targets = new Map<Element, boolean>();
    container
      .querySelectorAll('.poexd-filter-mod-highlight')
      .forEach((element) => targets.set(element, false));
    container.querySelectorAll('[data-field]').forEach((element) => {
      const target = highlightTarget(element);
      if (!target) return;
      const dataField = element.getAttribute('data-field');
      const shouldHighlight =
        !!dataField &&
        matchingFilterIds(normalizeDataFieldId(dataField)).some((id) => this.activeStatIds.has(id));
      targets.set(target, (targets.get(target) ?? false) || shouldHighlight);
    });
    targets.forEach((shouldHighlight, target) => {
      target.classList.toggle('poexd-filter-mod-highlight', shouldHighlight);
    });
    ensureResultEnhancementStyle('mod-highlight', this.doc);
  }

  cleanup(): void {
    this.enabled = false;
    this.paused = false;
    this.activeStatIds.clear();
    this.removeHighlights();
    this.doc.documentElement?.removeAttribute(RESULT_MOD_HIGHLIGHT_STYLE_ATTR);
    this.doc.documentElement?.removeAttribute(RESULT_MOD_HIGHLIGHT_COLOR_ATTR);
    removeResultEnhancementStyle('mod-highlight', this.doc);
  }

  private removeHighlights(): void {
    this.doc
      .querySelector(TRADE_RESULTS_SELECTOR)
      ?.querySelectorAll('.poexd-filter-mod-highlight')
      .forEach((element) => {
        element.classList.remove('poexd-filter-mod-highlight');
      });
  }
}

export function extractEnabledStatIds(criteria: unknown): Set<string> {
  const stats = isRecord(criteria) && Array.isArray(criteria.stats) ? criteria.stats : [];
  const ids = new Set<string>();
  stats.forEach((group) => {
    if (!isRecord(group) || group.disabled === true || !Array.isArray(group.filters)) return;
    if (group.type === 'not') return;
    const isWeighted = typeof group.type === 'string' && isWeightedGroupType(group.type);
    group.filters.forEach((filter: unknown) => {
      if (!isRecord(filter) || filter.disabled === true || typeof filter.id !== 'string') return;
      if (isWeighted && hasNegativeWeight(filter.value)) return;
      ids.add(filter.id);
    });
  });
  return ids;
}

function hasNegativeWeight(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const raw = value.weight;
  const parsed =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN;
  return Number.isFinite(parsed) && parsed < 0;
}

/**
 * 要高亮的那一列：詞綴與屬性列各自包在一個 DIV（`.item-mod`、`.item-property`），高亮那個 DIV。
 * 官方 poe-next 的技能列（`.item-popup__property--skill`）直接放在物品內容 `.item-popup__content` 裡，
 * 這時改高亮欄位本身，否則整件物品都會被標成命中；樣式那邊同樣只為這個位置的欄位撐滿整列。
 */
function highlightTarget(field: Element): Element | null {
  const parent = field.parentElement;
  if (!parent || parent.tagName !== 'DIV') return null;
  return parent.classList.contains('item-popup__content') ? field : parent;
}

function normalizeDataFieldId(dataField: string): string {
  return dataField.startsWith('stat.') ? dataField.slice('stat.'.length) : dataField;
}

/** 官方 `explicit.` 篩選也會命中這些分類的詞綴，結果列卻以各自的分類標記 data-field */
const EXPLICIT_MATCHED_CATEGORIES: ReadonlySet<string> = new Set(['desecrated', 'fractured']);

/** 結果列欄位會被哪些篩選代碼命中：自身代碼，以及褻瀆／破裂詞綴對應的 `explicit.` 代碼 */
function matchingFilterIds(fieldId: string): string[] {
  const dot = fieldId.indexOf('.');
  if (dot < 0 || !EXPLICIT_MATCHED_CATEGORIES.has(fieldId.slice(0, dot))) return [fieldId];
  return [fieldId, `explicit${fieldId.slice(dot)}`];
}

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
