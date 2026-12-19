/**
 * PoE 2 符文覆寫（Rune Override）自訂即時懸停拆解卡的內容（ADR-0027）。
 * 顯示、定位與關閉交給共用的 `result-hover-card`。
 */
import { t, type I18nKey } from '@/utils/i18n';
import {
  formatLocalizedPoe2ItemName,
  formatPrimaryCurrencyCost,
  type ArmourDefenseValues,
  type ArmourNormalizedStats,
  type CompletionCostBreakdown,
  type NormalizedItemStats,
  type SceptreNormalizedStats,
  type WeaponNormalizedStats,
} from '@/utils/poe2-item-normalizer';
import { createSvgIcon, createTextEl, type SvgIconSpec } from '@/utils/safe-dom';

export const OVERRIDE_POPOVER_CLASS = 'poexd-override-popover';

export const LOCK_ICON_SVG: SvgIconSpec = {
  attrs: {
    width: '12',
    height: '12',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  paths: [
    'M7 11V7a5 5 0 0 1 10 0v4',
    'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z',
  ],
};

const SLOT_I18N_KEYS: Record<string, I18nKey> = {
  two_hand_weapon: 'normalizer.slot.two_hand_weapon',
  one_hand_weapon: 'normalizer.slot.one_hand_weapon',
  offhand: 'normalizer.slot.offhand',
  body_armour: 'normalizer.slot.body_armour',
  helmet: 'normalizer.slot.helmet',
  gloves: 'normalizer.slot.gloves',
  boots: 'normalizer.slot.boots',
  accessory: 'normalizer.slot.accessory',
};

export function slotDisplayName(slot: string): string {
  return t(SLOT_I18N_KEYS[slot] ?? 'normalizer.slot.other');
}

function formatSigned(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}

function createKvRow(doc: Document, label: string, value: string, extraClass = ''): HTMLElement {
  const row = doc.createElement('div');
  row.className = extraClass
    ? `poexd-override-popover-kv ${extraClass}`
    : 'poexd-override-popover-kv';
  row.append(
    createTextEl(doc, 'span', 'poexd-override-popover-k', label),
    createTextEl(doc, 'span', 'poexd-override-popover-v', value),
  );
  return row;
}

function collectStatusTags(stats: NormalizedItemStats): string[] {
  const a = stats.socketAnalysis;
  const tags: string[] = [];
  if (a.isExceptional) tags.push(t('normalizer.hover.tagExceptional'));
  if (a.isCorrupted) tags.push(t('normalizer.hover.tagCorrupted'));
  if (a.isSanctified) tags.push(t('normalizer.hover.tagSanctified'));
  if (a.isMirrored) tags.push(t('normalizer.hover.tagMirrored'));
  if (a.hasFixedSockets) tags.push(t('normalizer.hover.tagFixedSockets'));
  if (a.hasNoSockets) tags.push(t('normalizer.hover.tagNoSockets'));
  return tags;
}

function appendCostSection(doc: Document, card: HTMLElement, cost: CompletionCostBreakdown): void {
  const sec = doc.createElement('div');
  sec.className = 'poexd-override-popover-section';
  sec.appendChild(
    createTextEl(doc, 'div', 'poexd-override-popover-kicker', t('normalizer.hover.costSection')),
  );

  if (cost.items.length === 0) {
    sec.appendChild(
      createTextEl(doc, 'div', 'poexd-override-popover-muted', t('normalizer.hover.readyToEquip')),
    );
  } else {
    for (const line of cost.items) {
      const priceText =
        line.totalPrimary !== undefined
          ? formatPrimaryCurrencyCost(line.totalPrimary, cost.primaryCurrency)
          : '—';
      sec.appendChild(
        createKvRow(doc, `${line.count}× ${formatLocalizedPoe2ItemName(line.name)}`, priceText),
      );
    }
  }

  const formatTotalWithHint = (
    primaryAmount: number,
    readable: { amount: number; currency: string } | undefined,
  ): string => {
    const primaryText = formatPrimaryCurrencyCost(primaryAmount, cost.primaryCurrency);
    if (!readable) return primaryText;
    return `${primaryText} (≈ ${formatPrimaryCurrencyCost(readable.amount, readable.currency)})`;
  };

  if (cost.listedPrimary !== undefined && cost.effectivePrimary !== undefined) {
    const totals = doc.createElement('div');
    totals.className = 'poexd-override-popover-totals';
    totals.append(
      createKvRow(
        doc,
        t('normalizer.hover.listedPrice'),
        formatPrimaryCurrencyCost(cost.listedPrimary, cost.primaryCurrency),
        'poexd-override-popover-kv--muted',
      ),
      createKvRow(
        doc,
        t('normalizer.hover.effectiveCost'),
        formatTotalWithHint(cost.effectivePrimary, cost.readableEffective),
        'poexd-override-popover-kv--strong',
      ),
    );
    sec.appendChild(totals);
  } else if (cost.totalPrimary > 0) {
    const totals = doc.createElement('div');
    totals.className = 'poexd-override-popover-totals';
    totals.append(
      createKvRow(
        doc,
        t('normalizer.hover.completionCost'),
        formatTotalWithHint(cost.totalPrimary, cost.readableTotal),
        'poexd-override-popover-kv--strong',
      ),
    );
    sec.appendChild(totals);
  }

  if (cost.unpricedItems.length > 0) {
    sec.appendChild(
      createTextEl(
        doc,
        'div',
        'poexd-override-popover-warn',
        t('normalizer.hover.unpricedNote', {
          items: cost.unpricedItems.map(formatLocalizedPoe2ItemName).join(', '),
        }),
      ),
    );
  }

  card.appendChild(sec);
}

function appendThreeStageRows(
  doc: Document,
  sec: HTMLElement,
  opts: {
    rawText: string;
    runeText: string;
    finalText: string;
    showRuneRow: boolean;
    targetQuality: number;
    isDown: boolean;
  },
): void {
  const accentClass = opts.isDown
    ? 'poexd-override-popover-kv--down'
    : 'poexd-override-popover-kv--accent';
  const showQualRow = opts.targetQuality > 0;
  sec.appendChild(
    createKvRow(
      doc,
      t('normalizer.hover.stageRaw'),
      opts.rawText,
      'poexd-override-popover-kv--muted',
    ),
  );
  if (opts.showRuneRow) {
    sec.appendChild(
      createKvRow(
        doc,
        t('normalizer.hover.stageRune'),
        opts.runeText,
        showQualRow ? '' : accentClass,
      ),
    );
  }
  if (showQualRow) {
    sec.appendChild(
      createKvRow(
        doc,
        t('normalizer.hover.stageQuality', { qual: opts.targetQuality }),
        opts.finalText,
        accentClass,
      ),
    );
  }
}

function appendStatsRows(doc: Document, sec: HTMLElement, stats: NormalizedItemStats): void {
  if (stats.type === 'weapon') {
    const w = stats as WeaponNormalizedStats;
    const raw = w.rawBase;
    const rune = w.afterRune;
    const final = w.potential;
    const showRuneRow = w.plan.length > 0 || rune.dps !== raw.dps || rune.pdps !== raw.pdps;
    const showQualRow = w.targetQuality > 0;
    const accentMod =
      final.diffDps < 0 ? 'poexd-override-stage-row--down' : 'poexd-override-stage-row--accent';

    const grid = doc.createElement('div');
    grid.className = 'poexd-override-stage-grid';

    const appendGridRow = (cells: readonly [string, string, string, string], cls: string) => {
      const row = doc.createElement('div');
      row.className = `poexd-override-stage-row ${cls}`;
      cells.forEach((text, idx) => {
        row.appendChild(
          createTextEl(
            doc,
            'span',
            idx === 0 ? 'poexd-override-stage-k' : 'poexd-override-stage-v',
            text,
          ),
        );
      });
      grid.appendChild(row);
    };

    appendGridRow(
      [
        '',
        t('normalizer.hover.colDps'),
        t('normalizer.hover.colPdps'),
        t('normalizer.hover.colPdph'),
      ],
      'poexd-override-stage-row--head',
    );
    appendGridRow(
      [t('normalizer.hover.stageRaw'), `${raw.dps}`, `${raw.pdps}`, `${raw.pdph}`],
      'poexd-override-stage-row--muted',
    );
    if (showRuneRow) {
      appendGridRow(
        [t('normalizer.hover.stageRune'), `${rune.dps}`, `${rune.pdps}`, `${rune.pdph}`],
        showQualRow ? '' : accentMod,
      );
    }
    if (showQualRow) {
      appendGridRow(
        [
          t('normalizer.hover.stageQuality', { qual: w.targetQuality }),
          `${final.dps}`,
          `${final.pdps}`,
          `${final.pdph}`,
        ],
        accentMod,
      );
    }
    sec.appendChild(grid);

    const dphText = raw.dph !== final.dph ? `${raw.dph} → ${final.dph}` : `${final.dph}`;
    const apsText = raw.aps !== final.aps ? `${raw.aps} → ${final.aps}` : `${final.aps}`;
    sec.appendChild(
      createTextEl(
        doc,
        'div',
        'poexd-override-stage-meta',
        t('normalizer.hover.weaponMeta', { dph: dphText, aps: apsText }),
      ),
    );
    if (final.edps > 0) {
      sec.appendChild(
        createTextEl(
          doc,
          'div',
          'poexd-override-stage-meta',
          t('normalizer.hover.weaponElemMeta', { edps: final.edps, edph: final.edph }),
        ),
      );
    }
    return;
  }

  if (stats.type === 'armour') {
    const a = stats as ArmourNormalizedStats;
    const raw = a.rawBase;
    const rune = a.afterRune;
    const final = a.potential;
    if (!a.isPureWard) {
      const formatDefTotal = (bucket: ArmourDefenseValues): string => {
        const parts: string[] = [];
        if (bucket.armour > 0) parts.push(`${t('normalizer.hover.arShort')} ${bucket.armour}`);
        if (bucket.evasion > 0) parts.push(`${t('normalizer.hover.evShort')} ${bucket.evasion}`);
        if (bucket.energyShield > 0) {
          parts.push(`${t('normalizer.hover.esShort')} ${bucket.energyShield}`);
        }
        return parts.length > 1
          ? `${bucket.totalDefense} (${parts.join(' / ')})`
          : `${bucket.totalDefense}`;
      };
      appendThreeStageRows(doc, sec, {
        rawText: formatDefTotal(raw),
        runeText: formatDefTotal(rune),
        finalText: formatDefTotal(final),
        showRuneRow: a.plan.length > 0 || rune.totalDefense !== raw.totalDefense,
        targetQuality: a.targetQuality,
        isDown: final.diffTotalDefense < 0,
      });
    }
    if (a.current.ward > 0 || final.ward > 0) {
      if (a.isPureWard) {
        appendThreeStageRows(doc, sec, {
          rawText: `${raw.ward}`,
          runeText: `${rune.ward}`,
          finalText: `${final.ward}`,
          showRuneRow: a.plan.length > 0 || rune.ward !== raw.ward,
          targetQuality: a.targetQuality,
          isDown: final.diffWard < 0,
        });
      } else {
        const wardSteps =
          a.targetQuality > 0 && rune.ward !== raw.ward
            ? `${raw.ward} → ${rune.ward} → ${final.ward}`
            : `${raw.ward} → ${final.ward}`;
        sec.appendChild(
          createKvRow(
            doc,
            t('normalizer.hover.wardLabel'),
            wardSteps,
            final.diffWard < 0
              ? 'poexd-override-popover-kv--down'
              : 'poexd-override-popover-kv--accent',
          ),
        );
      }
    }
    if (a.hasShieldBlock) {
      sec.appendChild(
        createKvRow(
          doc,
          t('normalizer.hover.blockLabel'),
          `${raw.block}% → ${final.block}% (${formatSigned(final.diffBlock)})`,
          final.diffBlock < 0
            ? 'poexd-override-popover-kv--down'
            : 'poexd-override-popover-kv--accent',
        ),
      );
    }
    return;
  }

  const s = stats as SceptreNormalizedStats;
  const accentClass =
    s.potential.diffSpirit < 0
      ? 'poexd-override-popover-kv--down'
      : 'poexd-override-popover-kv--accent';
  // 權杖品質不影響精魂，拆解卡僅呈現淨底子與覆寫後（不顯示品質階梯）
  sec.appendChild(
    createKvRow(
      doc,
      t('normalizer.hover.cleanBase'),
      `${s.clean.spirit}`,
      'poexd-override-popover-kv--muted',
    ),
  );
  if (s.plan.length > 0 || s.potential.spirit !== s.clean.spirit) {
    sec.appendChild(
      createKvRow(doc, t('normalizer.hover.afterOverride'), `${s.potential.spirit}`, accentClass),
    );
  }
}

export function buildOverridePopoverElement(
  doc: Document,
  stats: NormalizedItemStats,
  fieldLabel: string,
  targetText: string,
  diffText: string,
): HTMLElement {
  const card = doc.createElement('div');
  card.className = OVERRIDE_POPOVER_CLASS;

  const analysis = stats.socketAnalysis;
  const isDown = diffText.startsWith('-');

  // 1. Header: 標題 + 增減幅度 + 狀態標籤
  const header = doc.createElement('div');
  header.className = 'poexd-override-popover-header';
  const headerRow = doc.createElement('div');
  headerRow.className = 'poexd-override-popover-header-row';
  headerRow.append(
    createTextEl(doc, 'span', 'poexd-override-popover-title', `${fieldLabel} ${targetText}`),
    createTextEl(
      doc,
      'span',
      isDown
        ? 'poexd-override-popover-delta poexd-override-popover-delta--down'
        : 'poexd-override-popover-delta',
      diffText,
    ),
  );
  header.appendChild(headerRow);

  const tags = collectStatusTags(stats);
  if (tags.length > 0) {
    const tagsEl = doc.createElement('div');
    tagsEl.className = 'poexd-override-popover-tags';
    for (const tag of tags) {
      tagsEl.appendChild(createTextEl(doc, 'span', 'poexd-override-popover-tag', tag));
    }
    header.appendChild(tagsEl);
  }
  card.appendChild(header);

  // 2. Meta: 部位 · 孔數 · 品質（單區塊緊湊摘要，無多餘圓點前綴）
  const metaSec = doc.createElement('div');
  metaSec.className = 'poexd-override-popover-meta';
  const baseSocketText =
    stats.filledSocketsCount > 0
      ? t('normalizer.hover.socketsSummary', {
          current: stats.socketsCount,
          filled: stats.filledSocketsCount,
        })
      : t('normalizer.hover.socketsEmpty', {
          current: stats.socketsCount,
        });
  const socketPart = `${baseSocketText}${
    analysis.canAddSockets
      ? t('normalizer.hover.socketsExpand', { target: analysis.targetSockets })
      : ''
  }`;
  const actualQuality = stats.currentQuality ?? stats.baselineQuality;
  const qualityPart =
    stats.targetQuality !== actualQuality
      ? t('normalizer.hover.quality', {
          base: actualQuality,
          target: stats.targetQuality,
        })
      : t('normalizer.hover.qualitySingle', { base: actualQuality });
  metaSec.textContent =
    stats.type === 'sceptre'
      ? `${slotDisplayName(analysis.slot)} · ${socketPart}`
      : `${slotDisplayName(analysis.slot)} · ${socketPart} · ${qualityPart}`;
  card.appendChild(metaSec);

  // 3. Plan & Clean -> Potential comparison
  const planSec = doc.createElement('div');
  planSec.className = 'poexd-override-popover-section';
  planSec.appendChild(
    createTextEl(doc, 'div', 'poexd-override-popover-kicker', t('normalizer.hover.plan')),
  );
  const planSummary =
    stats.plan.length > 0
      ? stats.plan.map((p) => `${p.count}× ${formatLocalizedPoe2ItemName(p.name)}`).join(' + ')
      : t('normalizer.hover.planNone');
  planSec.appendChild(createTextEl(doc, 'div', 'poexd-override-popover-plan', planSummary));

  if (analysis.lockedSockets > 0) {
    const lockedEl = doc.createElement('div');
    lockedEl.className = 'poexd-override-popover-warn poexd-override-popover-lock-row';
    const lockedLabel = t('normalizer.hover.lockedList', { count: analysis.lockedSockets });
    const names =
      analysis.lockedAugmentNames.length > 0
        ? `: ${analysis.lockedAugmentNames.map(formatLocalizedPoe2ItemName).join(', ')}`
        : '';
    const textSpan = doc.createElement('span');
    textSpan.textContent = `${lockedLabel}${names}`;
    lockedEl.append(createSvgIcon(LOCK_ICON_SVG, doc), textSpan);
    planSec.appendChild(lockedEl);
  }

  const statsWrap = doc.createElement('div');
  statsWrap.className = 'poexd-override-popover-stats';
  appendStatsRows(doc, statsWrap, stats);
  planSec.appendChild(statsWrap);
  card.appendChild(planSec);

  // 4. Completion & Effective Cost Ledger
  if (stats.completionCost) {
    appendCostSection(doc, card, stats.completionCost);
  }

  return card;
}
