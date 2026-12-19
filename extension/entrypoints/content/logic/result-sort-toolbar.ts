/**
 * 結果列頂部工具列（`.poexd-total-controls`）、分組下拉選單 popover 與「擴充排序中」橫條 DOM 建構與同步輔助。
 *
 * 由結果排序與符文覆寫協調模組（`result-ordering-coordinator.ts`）擁有；下拉選單規格只在首次建立
 * 工具列時才向協調模組索取，之後一律以 {@link syncSortToolbarStates} 同步狀態。
 */
import { t } from '@/utils/i18n';
import {
  createSvgIcon,
  createTextEl,
  setAttrIfChanged,
  setTextIfChanged,
  type SvgIconSpec,
} from '@/utils/safe-dom';
import type { PoeVersion } from '@/utils/trade-context';
import { TRADE_RESULTS_SELECTOR } from '@/utils/trade-results-root';
import { TWO_COLUMN_ATTR } from '@/utils/two-column-dom-contract';
import { removeSortBanner } from './result-sort-banner';

/**
 * 將結構化說明文字（首行 `標題｜階級`，其餘行 `項目｜說明｜數值`）轉為卡片 DOM，
 * 供武器／防具目標符文的 `?` 說明提示使用。
 */
function renderStructuredHelpTooltip(doc: Document, container: HTMLElement, text: string): void {
  container.replaceChildren();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return;

  const section = doc.createElement('div');
  section.className = 'poexd-help-section';

  const headParts = lines[0].split('｜');
  const head = doc.createElement('div');
  head.className = 'poexd-help-head';
  head.appendChild(createTextEl(doc, 'span', 'poexd-help-title', headParts[0].trim()));
  if (headParts[1]) {
    head.appendChild(createTextEl(doc, 'span', 'poexd-help-tier', headParts[1].trim()));
  }
  section.appendChild(head);

  if (lines.length > 1) {
    const list = doc.createElement('div');
    list.className = 'poexd-help-list';
    for (const line of lines.slice(1)) {
      const parts = line.split('｜');
      if (parts.length < 2) continue;
      const item = doc.createElement('div');
      item.className = 'poexd-help-item';
      item.append(
        createTextEl(doc, 'div', 'poexd-help-item-title', parts[0].trim()),
        createTextEl(doc, 'div', 'poexd-help-item-desc', parts[1].trim()),
      );
      if (parts[2]) {
        item.appendChild(createTextEl(doc, 'div', 'poexd-help-item-meta', parts[2].trim()));
      }
      list.appendChild(item);
    }
    section.appendChild(list);
  }

  container.appendChild(section);
}

function makeToolbarSvg(size: string, paths: readonly string[], strokeWidth = '1.75'): SvgIconSpec {
  return {
    attrs: {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': strokeWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    paths,
  };
}

const CHEVRON_DOWN_SVG = makeToolbarSvg('11', ['m6 9 6 6 6-6'], '2');
const CHECK_SVG = makeToolbarSvg('12', ['M20 6 9 17l-5-5'], '2.2');
const CLOSE_SVG = makeToolbarSvg('13', ['M18 6 6 18', 'm6 6 12 12'], '2');
const HELP_CIRCLE_SVG = makeToolbarSvg('13', [
  'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
  'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3',
  'M12 17h.01',
]);

const COMPACT_LABELS_WIDTH_THRESHOLD_PX = 760;

export interface ToolbarDropdownOptionState {
  key: string;
  label: string;
  meta?: string;
  group?: string;
  groupLabel?: string;
}

export interface ToolbarDropdownOption extends ToolbarDropdownOptionState {
  onSelect: () => void;
}

export interface ToolbarDropdownToggle {
  key: string;
  label: string;
  meta?: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (checked: boolean) => void;
}

export interface ToolbarSegmentOption {
  key: string;
  label: string;
}

type ToolbarSegmentSelection =
  | { multiSelect?: false; activeKey: string }
  | { multiSelect: true; activeKeys: readonly string[] };

export type ToolbarSegmentedControl = {
  key: string;
  label?: string;
  hidden?: boolean;
  hiddenOptionKeys?: ReadonlySet<string>;
  disabled?: boolean;
  options: ToolbarSegmentOption[];
  onSelect: (key: string) => void;
} & ToolbarSegmentSelection;

export interface ToolbarDropdownSpec {
  readonly type: 'weapon' | 'armour' | 'sceptre' | 'sort';
  icon: SvgIconSpec;
  title: string;
  header: string;
  helpLabel?: string;
  helpTooltip?: string;
  toggleGroupLabel?: string;
  buttonLabel: string;
  options: ToolbarDropdownOption[];
  segments?: ToolbarSegmentedControl[];
  toggles?: ToolbarDropdownToggle[];
}

export type ToolbarSegmentState = {
  key: string;
  label?: string;
  hidden?: boolean;
  hiddenOptionKeys?: ReadonlySet<string>;
  disabled?: boolean;
  options: ToolbarSegmentOption[];
} & ToolbarSegmentSelection;

export interface ToolbarToggleState {
  key: string;
  label: string;
  meta?: string;
  checked: boolean;
  disabled?: boolean;
}

export interface ToolbarDropdownState {
  readonly type: 'weapon' | 'armour' | 'sceptre' | 'sort';
  currentKey: string;
  options: ToolbarDropdownOptionState[];
  titleText: string;
  headerText: string;
  helpLabel?: string;
  helpTooltip?: string;
  buttonLabel: string;
  isActive: boolean;
  isMuted?: boolean;
  /** 依目前搜尋結果裝備類型動態隱藏不相關的工具列控制項 */
  hidden?: boolean;
  hiddenKeys?: ReadonlySet<string>;
  segments?: ToolbarSegmentState[];
  toggles?: ToolbarToggleState[];
}

const rowTotalResizeObservers = new WeakMap<
  Document,
  { observer: ResizeObserver; target: Element }
>();

function disconnectRowTotalObserver(doc: Document): void {
  const active = rowTotalResizeObservers.get(doc);
  if (!active) return;
  active.observer.disconnect();
  rowTotalResizeObservers.delete(doc);
}

function observeRowTotalCompactLabels(doc: Document, rowTotal: Element): void {
  const existing = rowTotalResizeObservers.get(doc);
  if (existing?.target === rowTotal) return;
  disconnectRowTotalObserver(doc);
  const Observer = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
  if (typeof Observer !== 'function') return;
  const observer = new Observer((entries) => {
    const controls = rowTotal.querySelector<HTMLElement>('.poexd-total-controls');
    if (!controls) return;
    const entry = entries[entries.length - 1];
    const observedWidth =
      entry?.borderBoxSize?.[0]?.inlineSize ??
      (entry?.contentRect?.width && entry.contentRect.width > 0
        ? entry.contentRect.width
        : (rowTotal as HTMLElement).clientWidth);
    applyCompactLabelState(controls, rowTotal, observedWidth);
  });
  observer.observe(rowTotal);
  rowTotalResizeObservers.set(doc, { observer, target: rowTotal });
}

function createPopoverMetaSpan(doc: Document, meta: string | undefined): HTMLSpanElement {
  const el = doc.createElement('span');
  el.className = 'poexd-popover-meta';
  if (meta) el.textContent = meta;
  else el.style.display = 'none';
  return el;
}

function createPopoverOptionItem(doc: Document, item: ToolbarDropdownOption): HTMLButtonElement {
  const itemEl = doc.createElement('button');
  itemEl.type = 'button';
  itemEl.className = 'poexd-popover-item';
  itemEl.setAttribute('role', 'menuitemradio');
  itemEl.setAttribute('aria-checked', 'false');
  itemEl.setAttribute('data-value', item.key);

  const labelEl = doc.createElement('span');
  labelEl.className = 'poexd-popover-label';
  labelEl.textContent = item.label;

  const rightEl = doc.createElement('span');
  rightEl.className = 'poexd-popover-right';
  const checkMark = doc.createElement('span');
  checkMark.className = 'poexd-check-mark';
  checkMark.appendChild(createSvgIcon(CHECK_SVG, doc));
  rightEl.append(createPopoverMetaSpan(doc, item.meta), checkMark);
  itemEl.append(labelEl, rightEl);

  itemEl.addEventListener('click', (e) => {
    e.stopPropagation();
    item.onSelect();
  });
  return itemEl;
}

function syncSegmentButtonState(
  segBtn: HTMLButtonElement,
  val: string,
  seg: ToolbarSegmentState,
  activeSet: ReadonlySet<string> | null,
): void {
  const active = activeSet ? activeSet.has(val) : !seg.multiSelect && val === seg.activeKey;
  segBtn.style.display = seg.hiddenOptionKeys?.has(val) ? 'none' : '';
  segBtn.disabled = Boolean(seg.disabled);
  segBtn.classList.toggle('poexd-active', active);
  setAttrIfChanged(segBtn, 'aria-selected', String(active));
  setAttrIfChanged(segBtn, 'aria-checked', String(active));
}

function setDropdownOpen(wrapper: HTMLElement, open: boolean): void {
  const popover = wrapper.querySelector<HTMLElement>('.poexd-popover');
  const btn = wrapper.querySelector('.poexd-icon-btn');
  wrapper.classList.toggle('poexd-open', open);
  popover?.classList.toggle('poexd-open', open);
  if (btn) setAttrIfChanged(btn, 'aria-expanded', String(open));
}

export function createDropdownElement(doc: Document, spec: ToolbarDropdownSpec): HTMLElement {
  const wrapper = doc.createElement('div');
  wrapper.className = `poexd-btn-wrapper poexd-${spec.type}-wrapper`;
  wrapper.setAttribute('data-control', spec.type);

  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = `poexd-icon-btn poexd-${spec.type}-btn`;
  btn.setAttribute('title', spec.title);
  btn.setAttribute('aria-label', spec.title);
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');

  const iconEl = createSvgIcon(spec.icon, doc);
  iconEl.classList.add('poexd-btn-icon');

  const btnLabel = doc.createElement('span');
  btnLabel.className = 'poexd-btn-label';
  btnLabel.textContent = spec.buttonLabel;

  const caretEl = createSvgIcon(CHEVRON_DOWN_SVG, doc);
  caretEl.classList.add('poexd-btn-caret');

  btn.append(iconEl, btnLabel, caretEl);

  const popover = doc.createElement('div');
  popover.className = `poexd-popover poexd-${spec.type}-popover`;
  popover.setAttribute('role', 'menu');

  const header = doc.createElement('div');
  header.className = 'poexd-popover-header';
  const headerTitle = doc.createElement('span');
  headerTitle.className = 'poexd-popover-header-title';
  headerTitle.textContent = spec.header;
  header.appendChild(headerTitle);

  const headerActions = doc.createElement('span');
  headerActions.className = 'poexd-popover-header-actions';

  if (spec.helpTooltip) {
    const helpWrap = doc.createElement('span');
    helpWrap.className = 'poexd-popover-help-wrap';

    const helpBtn = doc.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = 'poexd-popover-help-btn';
    helpBtn.setAttribute('aria-label', spec.helpLabel ?? '?');
    helpBtn.appendChild(createSvgIcon(HELP_CIRCLE_SVG, doc));
    helpBtn.addEventListener('click', (e) => e.stopPropagation());

    const helpTip = doc.createElement('div');
    helpTip.className = 'poexd-popover-help-tip';
    helpTip.setAttribute('role', 'tooltip');
    helpTip.dataset.poexdHelpRaw = spec.helpTooltip;
    renderStructuredHelpTooltip(doc, helpTip, spec.helpTooltip);

    helpWrap.append(helpBtn, helpTip);
    headerActions.appendChild(helpWrap);
  }

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'poexd-popover-close-btn';
  const closeLabel = t('common.close');
  closeBtn.setAttribute('title', closeLabel);
  closeBtn.setAttribute('aria-label', closeLabel);
  closeBtn.appendChild(createSvgIcon(CLOSE_SVG, doc));
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setDropdownOpen(wrapper, false);
  });
  headerActions.appendChild(closeBtn);
  header.appendChild(headerActions);
  popover.appendChild(header);

  const buildSegmentedEl = (seg: ToolbarSegmentedControl): HTMLElement => {
    const row = doc.createElement('div');
    row.className = 'poexd-popover-seg-row poexd-popover-seg-row--inline';
    row.setAttribute('data-segment-key', seg.key);
    if (seg.hidden) row.setAttribute('data-poexd-hidden', '1');

    if (seg.label) {
      const lbl = doc.createElement('span');
      lbl.className = 'poexd-popover-seg-label';
      lbl.textContent = seg.label;
      row.appendChild(lbl);
    }

    const track = doc.createElement('div');
    track.className = 'poexd-popover-seg-track';
    track.setAttribute('role', seg.multiSelect ? 'group' : 'radiogroup');
    const activeSet = seg.multiSelect ? new Set(seg.activeKeys) : null;
    for (const opt of seg.options) {
      const segBtn = doc.createElement('button');
      segBtn.type = 'button';
      segBtn.className = 'poexd-popover-seg-btn';
      segBtn.setAttribute('data-segment-val', opt.key);
      segBtn.setAttribute('role', seg.multiSelect ? 'checkbox' : 'radio');
      syncSegmentButtonState(segBtn, opt.key, seg, activeSet);
      segBtn.textContent = opt.label;
      segBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (segBtn.disabled) return;
        seg.onSelect(opt.key);
      });
      track.appendChild(segBtn);
    }
    row.appendChild(track);
    return row;
  };

  // 依連續 group 分組渲染；若無任何選項指定 group 則放於單一群組
  const groups: Array<{
    key: string;
    label?: string;
    items: ToolbarDropdownOption[];
  }> = [];
  for (const item of spec.options) {
    const groupKey = item.group ?? '__default__';
    const last = groups[groups.length - 1];
    if (!last || last.key !== groupKey) {
      groups.push({ key: groupKey, label: item.groupLabel, items: [item] });
    } else {
      if (!last.label && item.groupLabel) last.label = item.groupLabel;
      last.items.push(item);
    }
  }

  const cleanGroups = groups.filter((g) => g.key === 'clean');
  const mainGroups = groups.filter((g) => g.key !== 'clean');

  const appendGroups = (list: typeof groups) => {
    for (const group of list) {
      const groupEl = doc.createElement('div');
      groupEl.className = 'poexd-popover-group';
      groupEl.setAttribute('data-group', group.key);
      if (group.label && groups.length > 1) {
        const groupLabelEl = doc.createElement('div');
        groupLabelEl.className = 'poexd-popover-group-label';
        groupLabelEl.textContent = group.label;
        groupEl.appendChild(groupLabelEl);
      }
      for (const item of group.items) {
        groupEl.appendChild(createPopoverOptionItem(doc, item));
      }
      popover.appendChild(groupEl);
    }
  };

  appendGroups(mainGroups);

  // 行內分段控制（例如「符文階級：完美 | 高階 | 普通」、「關注防禦」）與正交勾選列置於主選項下方、純淨底上方
  for (const seg of spec.segments ?? []) {
    popover.appendChild(buildSegmentedEl(seg));
  }

  if (spec.toggles && spec.toggles.length > 0) {
    const footer = doc.createElement('div');
    footer.className = 'poexd-popover-toggle-row';
    if (spec.toggleGroupLabel) {
      const grpLbl = doc.createElement('div');
      grpLbl.className = 'poexd-popover-group-label';
      grpLbl.textContent = spec.toggleGroupLabel;
      footer.appendChild(grpLbl);
    }
    for (const toggleSpec of spec.toggles) {
      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'poexd-popover-toggle';
      toggleBtn.setAttribute('role', 'menuitemcheckbox');
      toggleBtn.setAttribute('aria-checked', String(toggleSpec.checked));
      toggleBtn.setAttribute('data-toggle-key', toggleSpec.key);

      const box = doc.createElement('span');
      box.className = 'poexd-popover-checkbox';
      box.appendChild(createSvgIcon(CHECK_SVG, doc));

      const labelEl = doc.createElement('span');
      labelEl.className = 'poexd-popover-label';
      labelEl.textContent = toggleSpec.label;

      toggleBtn.append(box, labelEl, createPopoverMetaSpan(doc, toggleSpec.meta));
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (toggleBtn.disabled) return;
        const next = toggleBtn.getAttribute('aria-checked') !== 'true';
        toggleSpec.onToggle(next);
      });
      footer.appendChild(toggleBtn);
    }
    popover.appendChild(footer);
  }

  appendGroups(cleanGroups);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = popover.classList.contains('poexd-open');
    closeOpenPopovers(doc);
    if (!isOpen) {
      setDropdownOpen(wrapper, true);
    }
  });

  wrapper.append(btn, popover);
  return wrapper;
}

export function mountOrUpdateSortToolbar(
  doc: Document,
  version: PoeVersion,
  includeStats: boolean,
  buildSpecs: () => readonly ToolbarDropdownSpec[],
): HTMLElement | null {
  const rowTotal = doc.querySelector(`${TRADE_RESULTS_SELECTOR} .row.row-total`);
  if (!rowTotal) {
    removeSortToolbar(doc);
    return null;
  }

  const expectedStatsFlag = includeStats ? '1' : '0';
  let controls = doc.querySelector('.poexd-total-controls') as HTMLElement | null;
  if (
    controls &&
    ((controls.dataset?.poexdVersion && controls.dataset.poexdVersion !== version) ||
      (controls.dataset?.poexdHasStats && controls.dataset.poexdHasStats !== expectedStatsFlag))
  ) {
    controls.remove();
    controls = null;
  }

  if (!controls) {
    controls = doc.createElement('div');
    controls.className = 'poexd-total-controls';
    if (controls.dataset) {
      controls.dataset.poexdVersion = version;
      controls.dataset.poexdHasStats = expectedStatsFlag;
    }
    for (const spec of buildSpecs()) {
      controls.appendChild(createDropdownElement(doc, spec));
    }
    rowTotal.prepend(controls);
  } else if (controls.parentElement !== rowTotal) {
    rowTotal.prepend(controls);
  }

  syncWithNativeLayoutButtons(controls, rowTotal);
  observeRowTotalCompactLabels(doc, rowTotal);
  return controls;
}

function syncMetaSpan(container: Element, meta: string | undefined): void {
  const metaSpan = container.querySelector<HTMLElement>('.poexd-popover-meta');
  if (!metaSpan) return;
  if (meta) {
    setTextIfChanged(metaSpan, meta);
    metaSpan.style.display = '';
  } else {
    metaSpan.style.display = 'none';
  }
}

export function syncSortToolbarStates(
  doc: Document,
  states: readonly ToolbarDropdownState[],
): void {
  const controls = doc.querySelector('.poexd-total-controls');
  if (!controls) return;

  for (const state of states) {
    const wrapper = controls.querySelector<HTMLElement>(`.poexd-${state.type}-wrapper`);
    if (wrapper?.style) {
      wrapper.style.display = state.hidden ? 'none' : '';
      if (state.hidden) setDropdownOpen(wrapper, false);
    }

    const btn = controls.querySelector(`.poexd-${state.type}-btn`) as HTMLElement | null;
    if (btn) {
      setAttrIfChanged(btn, 'title', state.titleText);
      setAttrIfChanged(btn, 'aria-label', state.titleText);
      btn.classList.toggle('poexd-active', state.isActive);
      btn.classList.toggle('poexd-muted', Boolean(state.isMuted));
      const labelEl = btn.querySelector('.poexd-btn-label');
      if (labelEl) setTextIfChanged(labelEl, state.buttonLabel);
    }

    const popover = controls.querySelector(`.poexd-${state.type}-popover`);
    if (!popover) continue;

    const headerTitle = popover.querySelector('.poexd-popover-header-title');
    if (headerTitle) {
      setTextIfChanged(headerTitle, state.headerText);
    } else {
      const header = popover.querySelector('.poexd-popover-header');
      if (header) setTextIfChanged(header, state.headerText);
    }
    const helpTip = popover.querySelector<HTMLElement>('.poexd-popover-help-tip');
    if (helpTip && state.helpTooltip && helpTip.dataset.poexdHelpRaw !== state.helpTooltip) {
      helpTip.dataset.poexdHelpRaw = state.helpTooltip;
      renderStructuredHelpTooltip(helpTip.ownerDocument, helpTip, state.helpTooltip);
    }
    const helpBtn = popover.querySelector('.poexd-popover-help-btn');
    if (helpBtn && state.helpLabel) {
      setAttrIfChanged(helpBtn, 'aria-label', state.helpLabel);
    }
    const closeBtn = popover.querySelector('.poexd-popover-close-btn');
    if (closeBtn) {
      const closeLabel = t('common.close');
      setAttrIfChanged(closeBtn, 'title', closeLabel);
      setAttrIfChanged(closeBtn, 'aria-label', closeLabel);
    }

    const optByKey = new Map<string, ToolbarDropdownOptionState>();
    const groupLabelByKey = new Map<string, string>();
    for (const opt of state.options) {
      optByKey.set(opt.key, opt);
      if (opt.group && opt.groupLabel) {
        groupLabelByKey.set(opt.group, opt.groupLabel);
      }
    }

    popover.querySelectorAll('.poexd-popover-item').forEach((item) => {
      const val = item.getAttribute('data-value');
      const isHidden = Boolean(state.hiddenKeys && val && state.hiddenKeys.has(val));
      const htmlItem = item as HTMLElement;
      if (htmlItem.style) {
        htmlItem.style.display = isHidden ? 'none' : '';
      }
      const isSelected = val === state.currentKey;
      item.classList.toggle('poexd-selected', isSelected);
      setAttrIfChanged(item, 'aria-checked', String(isSelected));
      const opt = val ? optByKey.get(val) : undefined;
      if (opt) {
        const textSpan = item.querySelector('.poexd-popover-label');
        if (textSpan) setTextIfChanged(textSpan, opt.label);
        syncMetaSpan(item, opt.meta);
      }
    });

    // 若整組項目皆被隱藏，隱藏該分組外框避免留下空分隔線或孤立標題
    popover.querySelectorAll<HTMLElement>('.poexd-popover-group').forEach((groupEl) => {
      const groupKey = groupEl.getAttribute('data-group');
      if (groupKey) {
        const nextLabel = groupLabelByKey.get(groupKey);
        const labelEl = groupEl.querySelector('.poexd-popover-group-label');
        if (labelEl && nextLabel) setTextIfChanged(labelEl, nextLabel);
      }
      const items = Array.from(groupEl.querySelectorAll<HTMLElement>('.poexd-popover-item'));
      const hasVisibleItem = items.some((el) => el.style?.display !== 'none');
      if (hasVisibleItem) {
        groupEl.removeAttribute('data-poexd-hidden');
      } else {
        groupEl.setAttribute('data-poexd-hidden', '1');
      }
    });

    if (state.segments) {
      for (const segState of state.segments) {
        const segRow = popover.querySelector<HTMLElement>(`[data-segment-key="${segState.key}"]`);
        if (!segRow) continue;
        if (segState.hidden) segRow.setAttribute('data-poexd-hidden', '1');
        else segRow.removeAttribute('data-poexd-hidden');
        const lbl = segRow.querySelector('.poexd-popover-seg-label');
        if (lbl && segState.label) setTextIfChanged(lbl, segState.label);
        const optLabelByKey = new Map(segState.options.map((o) => [o.key, o.label]));
        const activeSet = segState.multiSelect ? new Set(segState.activeKeys) : null;
        segRow.querySelectorAll<HTMLButtonElement>('.poexd-popover-seg-btn').forEach((segBtn) => {
          const val = segBtn.getAttribute('data-segment-val') ?? '';
          syncSegmentButtonState(segBtn, val, segState, activeSet);
          const nextText = optLabelByKey.get(val);
          if (nextText) setTextIfChanged(segBtn, nextText);
        });
      }
    }

    if (state.toggles) {
      for (const tState of state.toggles) {
        const toggleBtn = popover.querySelector<HTMLButtonElement>(
          `.poexd-popover-toggle[data-toggle-key="${tState.key}"]`,
        );
        if (!toggleBtn) continue;
        toggleBtn.disabled = Boolean(tState.disabled);
        toggleBtn.classList.toggle('poexd-checked', tState.checked && !tState.disabled);
        setAttrIfChanged(toggleBtn, 'aria-checked', String(tState.checked && !tState.disabled));
        const labelEl = toggleBtn.querySelector('.poexd-popover-label');
        if (labelEl) setTextIfChanged(labelEl, tState.label);
        syncMetaSpan(toggleBtn, tState.meta);
      }
    }
  }
  syncToolbarCompactLabels(doc);
}

export function closeOpenPopovers(doc: Document): void {
  doc.querySelectorAll<HTMLElement>('.poexd-btn-wrapper.poexd-open').forEach((wrapper) => {
    setDropdownOpen(wrapper, false);
  });
  doc.querySelectorAll('.poexd-popover.poexd-open').forEach((el) => {
    el.classList.remove('poexd-open');
  });
}

export function removeSortToolbar(doc: Document): void {
  disconnectRowTotalObserver(doc);
  doc
    .querySelectorAll('.poexd-results-toolbar, .poexd-total-controls')
    .forEach((el) => el.remove());
  removeSortBanner(doc);
}

export function syncToolbarCompactLabels(doc: Document): void {
  const rowTotal = doc.querySelector<HTMLElement>(`${TRADE_RESULTS_SELECTOR} .row.row-total`);
  const controls = rowTotal?.querySelector<HTMLElement>('.poexd-total-controls');
  if (!rowTotal || !controls) return;
  applyCompactLabelState(controls, rowTotal, rowTotal.clientWidth);
}

function readVisibleButtonsMetrics(controls: HTMLElement): { sig: string; width: number } {
  const sigParts: string[] = [];
  let width = 0;
  let count = 0;
  for (const w of controls.querySelectorAll<HTMLElement>('.poexd-btn-wrapper')) {
    if (w.style.display === 'none') continue;
    sigParts.push(
      `${w.getAttribute('data-control') ?? ''}:${w.querySelector('.poexd-btn-label')?.textContent ?? ''}`,
    );
    const btnW = w.querySelector<HTMLElement>('.poexd-icon-btn')?.offsetWidth ?? 0;
    if (btnW > 0) {
      width += btnW;
      count += 1;
    }
  }
  return { sig: sigParts.join('|'), width: count > 0 ? width + (count - 1) * 4 : 0 };
}

function applyCompactLabelState(controls: HTMLElement, rowTotal: Element, rowWidth: number): void {
  if (!Number.isFinite(rowWidth) || rowWidth <= 0) return;
  let { sig, width } = readVisibleButtonsMetrics(controls);
  let isCompact = controls.hasAttribute('data-poexd-compact-labels');
  if (
    isCompact &&
    rowWidth >= COMPACT_LABELS_WIDTH_THRESHOLD_PX &&
    controls.dataset?.poexdExpandedSig !== sig
  ) {
    controls.removeAttribute('data-poexd-compact-labels');
    isCompact = false;
    ({ sig, width } = readVisibleButtonsMetrics(controls));
  }
  if (!isCompact && width > 0 && controls.dataset) {
    controls.dataset.poexdExpandedWidth = String(Math.ceil(width));
    controls.dataset.poexdExpandedSig = sig;
  }
  const expandedWidth = Number(controls.dataset?.poexdExpandedWidth ?? 0);
  const headingWidth = rowTotal.querySelector<HTMLElement>('h3')?.offsetWidth ?? 0;
  const availableLeft = headingWidth > 0 ? (rowWidth - headingWidth) / 2 - 16 : Infinity;
  const shouldCompact =
    rowWidth < COMPACT_LABELS_WIDTH_THRESHOLD_PX ||
    (expandedWidth > 0 && expandedWidth > availableLeft);
  if (shouldCompact) {
    setAttrIfChanged(controls, 'data-poexd-compact-labels', '1');
  } else if (isCompact) {
    controls.removeAttribute('data-poexd-compact-labels');
  }
}

function setCssVarIfChanged(el: HTMLElement, name: string, value: string): void {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
}

function syncWithNativeLayoutButtons(controls: HTMLElement, rowTotal: Element): void {
  applyCompactLabelState(controls, rowTotal, (rowTotal as HTMLElement).clientWidth);
  if (controls.dataset?.poexdLayoutSynced === '1') return;
  const nativeBtn = rowTotal.querySelector<HTMLElement>('.layout-btn');
  const size = nativeBtn?.offsetHeight ?? 0;
  if (!nativeBtn || !Number.isFinite(size) || size < 16 || size > 64) return;
  setCssVarIfChanged(controls, '--poexd-native-btn-size', `${size}px`);
  // 雙欄模式由樣式表覆寫 `.layout-btn` 為 `top: 10px !important`，此處不得將雙欄偏移永久快取為單欄基準
  if (controls.ownerDocument?.documentElement?.getAttribute(TWO_COLUMN_ATTR) === 'active') return;
  const top = Number.isFinite(nativeBtn.offsetTop) ? nativeBtn.offsetTop : 0;
  setCssVarIfChanged(controls, '--poexd-native-btn-top', `${top}px`);
  if (controls.dataset) controls.dataset.poexdLayoutSynced = '1';
}
