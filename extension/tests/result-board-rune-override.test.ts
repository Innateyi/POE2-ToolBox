import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUNE_SELECTION,
  formatActiveRuneTargets,
  formatNormalizedOverrideSummary,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import {
  countActiveSecondaryFilters,
  ResultBoardFilterStore,
} from '@/utils/result-board/board-filter-store';
import {
  availableBoardOverrideSortModes,
  BOARD_OVERRIDE_METRIC_ORDER,
  buildBoardOverrideMetrics,
  getBoardOverrideSortValue,
} from '@/utils/result-board/board-override';
import { projectBoardView } from '@/utils/result-board/board-projection';

function makeBoardEntry(id: string, order: number, priceAmount: number): BoardEntry {
  return {
    id,
    order,
    name: `Item ${id}`,
    typeLine: 'Base',
    price: { amount: priceAmount, currency: 'exalted' },
    instantBuyout: true,
    seller: { account: `seller-${id}`, presence: 'online' },
  };
}

function makeWeaponRaw(dps: number, aps = 1.5, sockets = 0) {
  return {
    realm: 'poe2',
    baseType: 'Expert Dualstring Bow',
    typeLine: 'Expert Dualstring Bow',
    sockets: Array.from({ length: sockets }, () => ({ group: 0, type: 'rune' })),
    properties: [
      { name: 'Attacks per Second', type: 13, values: [[String(aps), 0]] },
      { name: 'Quality', type: 6, values: [['+20%', 1]] },
    ],
    explicitMods: [],
    runeMods: [],
    extended: { dps, pdps: dps, edps: 0 },
  };
}

function makeWardArmourRaw(ward: number) {
  return {
    realm: 'poe2',
    baseType: 'Runic Crown',
    typeLine: 'Runic Crown',
    icon: 'https://web.poecdn.com/image/Art/2DItems/Armours/Helmets/HelmetWard1.png',
    sockets: [{ group: 0, type: 'rune' }],
    properties: [
      { name: 'Ward', type: 54, values: [[String(ward), 1]] },
      { name: 'Quality', type: 6, values: [['+20%', 1]] },
    ],
    explicitMods: [],
    runeMods: [],
    extended: { ward },
  };
}

describe('Result Board — PoE 2 符文覆寫動態篩選、排序與官方 CSS 同步投影', () => {
  it('動態僅列出目前看板批次實際存在的覆寫指標與排序模式，並依覆寫門檻過濾 matchedIds', () => {
    const entries = [
      makeBoardEntry('w1', 0, 100),
      makeBoardEntry('w2', 1, 120),
      makeBoardEntry('w3', 2, 80),
    ];
    const rawItems: Record<string, unknown> = {
      w1: makeWeaponRaw(300, 1.5, 0), // +40% -> 420 DPS
      w2: makeWeaponRaw(500, 1.5, 0), // +40% -> 700 DPS
      w3: makeWeaponRaw(200, 1.5, 0), // +40% -> 280 DPS
    };
    const rates = {
      primary: 'exalted',
      rates: {
        exalted: 1,
        artificers: 5,
        'perfect-iron-rune': 10,
      },
    };

    const overrideMetrics = buildBoardOverrideMetrics(
      entries,
      (id) => rawItems[id],
      DEFAULT_RUNE_SELECTION,
      { rates },
    );

    // 純武器批次只應出現武器覆寫指標，不應出現防具／保護／格擋／精魂
    expect(overrideMetrics.availableMetrics).toContain('potential_dps');
    expect(overrideMetrics.availableMetrics).toContain('potential_dph');
    expect(overrideMetrics.availableMetrics).not.toContain('potential_def');
    expect(overrideMetrics.availableMetrics).not.toContain('potential_ward');
    expect(overrideMetrics.availableMetrics).not.toContain('potential_spirit');

    // 設覆寫 DPS >= 400 -> 只保留 w1 (420) 與 w2 (700)，並依覆寫 DPS 由高到低排序
    const view = projectBoardView({
      entries,
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'override-dps',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      overrideFilter: { metric: 'potential_dps', min: 400 },
      overrideMetrics,
      rates,
      resolveStatLabel: (h) => h,
    });

    expect(view.hasActiveFilters).toBe(true);
    expect(view.filteredEntries.map((e) => e.id)).toEqual(['w2', 'w1']);
    expect(Array.from(view.matchedIds)).toEqual(['w2', 'w1']);
    expect(view.sortModes).toContain('override-dps');
    expect(view.sortModes).toContain('override-cp');
    expect(view.sortModes).not.toContain('override-ward');
  });

  it('每個覆寫指標都有對應的看板排序，含物理單下大傷與元素 DPS', () => {
    const modes = availableBoardOverrideSortModes(BOARD_OVERRIDE_METRIC_ORDER, false);
    expect(modes).toEqual([
      'override-dps',
      'override-pdps',
      'override-edps',
      'override-dph',
      'override-pdph',
      'override-edph',
      'override-def',
      'override-ward',
      'override-block',
      'override-spirit',
    ]);
    const metrics = {
      stats: {} as never,
      metrics: { potential_pdph: 120, potential_edps: 340 },
    };
    expect(getBoardOverrideSortValue(metrics, 'override-pdph')).toBe(120);
    expect(getBoardOverrideSortValue(metrics, 'override-edps')).toBe(340);
  });

  it('純符文保護防具批次動態出現 potential_ward 篩選與排序，且支援自動最佳配符', () => {
    const entries = [makeBoardEntry('a1', 0, 50), makeBoardEntry('a2', 1, 50)];
    const rawItems: Record<string, unknown> = {
      a1: makeWardArmourRaw(100),
      a2: makeWardArmourRaw(220),
    };
    const wardConfig: RuneOverrideSelection = {
      ...DEFAULT_RUNE_SELECTION,
      armourRune: { type: 'auto_ward' },
    };

    const overrideMetrics = buildBoardOverrideMetrics(entries, (id) => rawItems[id], wardConfig);
    expect(overrideMetrics.availableMetrics).toEqual(['potential_ward']);

    const view = projectBoardView({
      entries,
      marks: {},
      hiddenAccounts: new Set(),
      sortMode: 'override-ward',
      instantOnly: false,
      hideSold: false,
      keyword: '',
      modConditions: [],
      modPickerQuery: '',
      modQuickFilter: 'all',
      overrideFilter: { metric: 'potential_ward', min: 200 },
      overrideMetrics,
      rates: undefined,
      resolveStatLabel: (h) => h,
    });

    expect(view.filteredEntries.map((e) => e.id)).toEqual(['a2']);
    expect(view.sortModes).toContain('override-ward');
    expect(view.sortModes).not.toContain('override-def');
  });

  it('ResultBoardFilterStore 支援覆寫指標門檻設定、計數與換新搜尋自動重設', () => {
    const store = new ResultBoardFilterStore();
    store.setOverrideMinText('500', 'sidebar', 'potential_dps');

    expect(store.getState().overrideMetric).toBe('potential_dps');
    expect(store.getState().overrideMinText).toBe('500');
    expect(
      countActiveSecondaryFilters(store.getState(), {
        conversionAvailable: false,
        hasMixedInstantBuyout: false,
        hasSoldEntries: false,
        overrideAvailable: true,
      }),
    ).toBe(1);

    store.resetForNewSearch();
    expect(store.getState().overrideMetric).toBeNull();
    expect(store.getState().overrideMinText).toBe('');
    expect(store.getState().overrideMaxText).toBe('');
  });

  it('可從看板覆寫指標產生列摘要與目前套用目標文案', () => {
    const entries = [makeBoardEntry('w1', 0, 100)];
    const rawItems: Record<string, unknown> = { w1: makeWeaponRaw(300, 1.5, 0) };
    const overrideMetrics = buildBoardOverrideMetrics(
      entries,
      (id) => rawItems[id],
      DEFAULT_RUNE_SELECTION,
    );
    const stats = overrideMetrics.byId.get('w1')!.stats;
    const summary = formatNormalizedOverrideSummary(stats, DEFAULT_RUNE_SELECTION);
    expect(summary).toBeDefined();
    expect(summary!.valueText).toBe('420');
    expect(summary!.diffText).toBe('+120');

    expect(overrideMetrics.presence).toMatchObject({
      hasWeapons: true,
      hasArmours: false,
      hasSceptres: false,
    });
    expect(formatActiveRuneTargets(DEFAULT_RUNE_SELECTION, overrideMetrics.presence)).not.toContain(
      ' / ',
    );
    const targetText = formatActiveRuneTargets(DEFAULT_RUNE_SELECTION, {
      hasWeapons: true,
      hasArmours: true,
      hasSceptres: false,
    });
    expect(targetText).toContain(' / ');

    // 小額神聖石總成本應保留主通貨並附加 (≈ ...) 次通貨換算，而非取代主通貨
    const smallDivineMetrics = buildBoardOverrideMetrics(
      [makeBoardEntry('w1', 0, 10)],
      (id) => rawItems[id],
      DEFAULT_RUNE_SELECTION,
      {
        rates: {
          primary: 'divine',
          rates: { divine: 1, exalted: 0.01, artificers: 0.02, 'perfect-iron-rune': 0.05 },
        },
      },
    );
    const smallSummary = formatNormalizedOverrideSummary(
      smallDivineMetrics.byId.get('w1')!.stats,
      DEFAULT_RUNE_SELECTION,
    );
    expect(smallSummary?.effectiveCostText).toContain('0.24');
    expect(smallSummary?.effectiveCostText).toContain('≈');
  });
});
