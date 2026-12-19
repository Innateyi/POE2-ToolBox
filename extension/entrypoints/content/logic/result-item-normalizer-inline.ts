/**
 * 官方 `.itemPopupAdditional` 行內符文覆寫附註、鎖孔標章與懸停拆解卡綁定（ADR-0027）。
 */
import { getActiveUiLocale, t } from '@/utils/i18n';
import type { NormalizedItemStats } from '@/utils/poe2-item-normalizer';
import { createSvgIcon } from '@/utils/safe-dom';
import { bindResultHoverCard } from './result-hover-card';
import { buildOverridePopoverElement, LOCK_ICON_SVG } from './result-item-normalizer-hover';

interface HoverPayload {
  stats: NormalizedItemStats;
  fieldLabel: string;
  targetText: string;
  diffText: string;
}

interface InlineOverrideSpec {
  field: string;
  label: string;
  current: number;
  potential: number;
  suffix?: string;
}

function isCachedBadgeState(
  existing: HTMLElement | null,
  expectedVal: string,
  locale: string,
): boolean {
  return Boolean(
    existing &&
    existing.dataset?.poexdVal === expectedVal &&
    existing.dataset?.poexdLocale === locale,
  );
}

function readDisplayedPopupNumber(fieldSpan: Element): number | null {
  const valueNode = fieldSpan.querySelector('.colourAugmented, .colourDefault');
  const rawText = valueNode?.textContent?.trim();
  if (rawText) {
    const parsed = Number.parseFloat(rawText);
    if (Number.isFinite(parsed)) return parsed;
  }
  // 權杖精魂與盾牌格擋位於 `.item-popup__property [data-field]`，可能直接為純文字（如 "精魂: 100"、"格擋機率: 20%"）
  let plain = '';
  for (const child of Array.from(fieldSpan.childNodes)) {
    if (
      child.nodeType === 1 &&
      ((child as Element).classList?.contains('poexd-inline-override') ||
        (child as Element).classList?.contains('poexd-inline-lock'))
    ) {
      continue;
    }
    plain += child.textContent ?? '';
  }
  const match = plain.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const fallback = Number.parseFloat(match[1]);
  return Number.isFinite(fallback) ? fallback : null;
}

function bindHoverPopover(doc: Document, el: HTMLElement, payload: HoverPayload): void {
  bindResultHoverCard(el, () =>
    buildOverridePopoverElement(
      doc,
      payload.stats,
      payload.fieldLabel,
      payload.targetText,
      payload.diffText,
    ),
  );
}

function buildInlineSpecs(stats: NormalizedItemStats): InlineOverrideSpec[] {
  if (stats.type === 'weapon') {
    const label = t('normalizer.stat.overrideDps');
    return [
      { field: 'dps', label, current: stats.current.dps, potential: stats.potential.dps },
      { field: 'pdps', label, current: stats.current.pdps, potential: stats.potential.pdps },
      { field: 'edps', label, current: stats.current.edps, potential: stats.potential.edps },
    ];
  }
  if (stats.type === 'sceptre') {
    return [
      {
        field: 'spirit',
        label: t('normalizer.stat.overrideSpirit'),
        current: stats.current.spirit,
        potential: stats.potential.spirit,
      },
    ];
  }
  const defLabel = t('normalizer.stat.overrideDef');
  return [
    {
      field: 'ar',
      label: defLabel,
      current: stats.current.armour,
      potential: stats.potential.armour,
    },
    {
      field: 'ev',
      label: defLabel,
      current: stats.current.evasion,
      potential: stats.potential.evasion,
    },
    {
      field: 'es',
      label: defLabel,
      current: stats.current.energyShield,
      potential: stats.potential.energyShield,
    },
    {
      field: 'ward',
      label: t('normalizer.stat.overrideWard'),
      current: stats.current.ward,
      potential: stats.potential.ward,
    },
    {
      field: 'block',
      label: t('normalizer.stat.overrideBlock'),
      current: stats.current.block,
      potential: stats.potential.block,
      suffix: '%',
    },
  ];
}

export function renderInlinePopupOverrides(
  doc: Document,
  row: Element,
  stats: NormalizedItemStats,
): void {
  const popupAdditional = row.querySelector('.itemPopupAdditional');

  const isWeapon = stats.type === 'weapon';
  const specs = buildInlineSpecs(stats);
  const activeLocale = getActiveUiLocale();
  const analysis = stats.socketAnalysis;
  const costKey =
    stats.completionCost?.effectivePrimary ?? stats.completionCost?.totalPrimary ?? '';
  let lockBadgeRendered = false;

  for (const spec of specs) {
    // 武器 DPS 與防具三防／符文保護位於 `.itemPopupAdditional`；
    // 盾牌格擋（block）與權杖精魂（spirit）在官方 PoE 2 頁面上位於 `.item-popup__property [data-field]`
    const fieldSpan =
      popupAdditional?.querySelector(`[data-field="${spec.field}"]`) ??
      row.querySelector(`.item-popup__property [data-field="${spec.field}"]`);
    if (!fieldSpan) continue;

    const existing = fieldSpan.querySelector('.poexd-inline-override') as HTMLElement | null;
    const existingLock = fieldSpan.querySelector('.poexd-inline-lock') as HTMLElement | null;
    const isHidden = fieldSpan.classList?.contains('invisible');
    const displayedVal = readDisplayedPopupNumber(fieldSpan);
    const baseline = displayedVal ?? spec.current;
    const diff = isWeapon
      ? Math.round((spec.potential - baseline) * 100) / 100
      : spec.potential - baseline;

    const targetText = `${spec.potential}${spec.suffix ?? ''}`;
    const diffText = diff >= 0 ? `+${diff}` : `${diff}`;
    const hasDelta = !isHidden && spec.potential > 0 && Math.abs(diff) >= 0.01;
    const shouldRenderLock =
      !isHidden &&
      analysis.lockedSockets > 0 &&
      !lockBadgeRendered &&
      (spec.potential > 0 || baseline > 0);

    if (!hasDelta) {
      if (existing) existing.remove();
    } else {
      const cacheKey = `${targetText}|${diffText}|${stats.socketsCount}-${analysis.targetSockets}-${analysis.lockedSockets}|${stats.targetQuality}|${costKey}`;
      const payload: HoverPayload = { stats, fieldLabel: spec.label, targetText, diffText };
      if (isCachedBadgeState(existing, cacheKey, activeLocale) && existing) {
        existing.classList.toggle('poexd-inline-override--down', diff < 0);
        bindHoverPopover(doc, existing, payload);
      } else {
        fieldSpan.querySelectorAll('.poexd-inline-override').forEach((el) => el.remove());
        const inline = doc.createElement('span');
        inline.className =
          diff < 0 ? 'poexd-inline-override poexd-inline-override--down' : 'poexd-inline-override';
        inline.setAttribute('data-poexd-field', spec.field);
        inline.dataset.poexdVal = cacheKey;
        inline.dataset.poexdLocale = activeLocale;

        const arrow = doc.createElement('span');
        arrow.className = 'poexd-inline-arrow';
        arrow.textContent = '→';

        const value = doc.createElement('span');
        value.className = 'poexd-inline-val';
        value.textContent = targetText;

        inline.append(arrow, value);
        bindHoverPopover(doc, inline, payload);
        fieldSpan.appendChild(inline);
      }
    }

    if (shouldRenderLock) {
      lockBadgeRendered = true;
      const lockKey = `lock|${analysis.lockedSockets}|${targetText}|${costKey}`;
      const payload: HoverPayload = { stats, fieldLabel: spec.label, targetText, diffText };
      if (isCachedBadgeState(existingLock, lockKey, activeLocale) && existingLock) {
        bindHoverPopover(doc, existingLock, payload);
      } else {
        fieldSpan.querySelectorAll('.poexd-inline-lock').forEach((el) => el.remove());
        const lockEl = doc.createElement('span');
        lockEl.className = 'poexd-inline-lock';
        lockEl.dataset.poexdVal = lockKey;
        lockEl.dataset.poexdLocale = activeLocale;
        lockEl.setAttribute(
          'aria-label',
          t('normalizer.hover.lockedList', { count: analysis.lockedSockets }),
        );
        const countEl = doc.createElement('span');
        countEl.className = 'poexd-inline-lock-count';
        countEl.textContent = `${analysis.lockedSockets}`;
        lockEl.append(createSvgIcon(LOCK_ICON_SVG, doc), countEl);
        bindHoverPopover(doc, lockEl, payload);
        fieldSpan.appendChild(lockEl);
      }
    } else if (existingLock) {
      existingLock.remove();
    }
  }
}
