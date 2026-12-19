import { beforeEach, describe, expect, it } from 'vitest';
import { setActiveDisplayLocale } from '@/utils/i18n';
import {
  createPinnedItemSnapshot,
  parseStoredPinnedItem,
  sanitizePinnedItemData,
  type PinnedItemSnapshot,
} from '@/utils/pinned-items';
import {
  DEFAULT_RUNE_SELECTION,
  formatRuneOverrideItemSummary,
  type RuneOverrideContext,
  type RuneOverrideSelection,
} from '@/utils/poe2-item-normalizer';

/** 釘選頁的試算一律由封裝模組即時計算（快照不保存結果，ADR-0017） */
function summarizePinned(
  snapshot: PinnedItemSnapshot,
  selection: RuneOverrideSelection,
  context: RuneOverrideContext = {},
) {
  return formatRuneOverrideItemSummary(snapshot.item, selection, {
    ...context,
    listingPrice: snapshot.listing.price,
  });
}

function makeSnapshot(
  item: Record<string, unknown>,
  version: 'poe1' | 'poe2' = 'poe2',
): PinnedItemSnapshot {
  const snap = createPinnedItemSnapshot(
    {
      id: 'pin-1',
      item,
      listing: {
        price: { amount: 100, currency: 'exalted' },
        account: { name: 'seller' },
      },
    },
    {
      gameVersion: version,
      origin: 'https://www.pathofexile.com',
      league: 'Standard',
    },
    1700000000000,
  );
  if (!snap) throw new Error('Expected valid pinned snapshot');
  return snap;
}

describe('Pinned Items — PoE 2 符文覆寫即時重算與白名單相容性', () => {
  beforeEach(() => {
    setActiveDisplayLocale('zh-TW');
  });

  it('白名單保留 socketedItems、sanctified 與 category，並在存取回讀後維持完整', () => {
    const rawItem = {
      name: 'Doom Bow',
      typeLine: 'Expert Dualstring Bow',
      baseType: 'Expert Dualstring Bow',
      sanctified: true,
      category: { weapons: ['bow'] },
      sockets: [{ group: 0, type: 'rune' }],
      socketedItems: [
        {
          baseType: 'Greater Iron Rune',
          typeLine: 'Greater Iron Rune',
          runeMods: ['[SocketBound|Socket-Bound]'],
          explicitMods: ['18% increased Physical Damage'],
        },
      ],
      properties: [{ name: 'Attacks per Second', type: 13, values: [['1.5', 0]] }],
      extended: { dps: 400, pdps: 400, edps: 0 },
    };

    const sanitized = sanitizePinnedItemData(rawItem);
    expect(sanitized?.sanctified).toBe(true);
    expect(sanitized?.category).toEqual({ weapons: ['bow'] });
    expect(Array.isArray(sanitized?.socketedItems)).toBe(true);

    const snapshot = makeSnapshot(rawItem);
    const reparsed = parseStoredPinnedItem(snapshot, 'poe2');
    expect(reparsed?.item.sanctified).toBe(true);
    expect(reparsed?.item.category).toEqual({ weapons: ['bow'] });
    expect(reparsed?.item.socketedItems).toHaveLength(1);
  });

  it('依目前符文覆寫設定即時重算釘選物品（含落地總成本與鎖孔標記），切換設定即變更結果', () => {
    const snapshot = makeSnapshot({
      typeLine: 'Expert Dualstring Bow',
      baseType: 'Expert Dualstring Bow',
      sockets: [],
      properties: [{ name: 'Attacks per Second', type: 13, values: [['2.0', 0]] }],
      explicitMods: [],
      runeMods: [],
      extended: { dps: 200, pdps: 200, edps: 0 },
    });

    const rates = {
      primary: 'exalted',
      rates: {
        exalted: 1,
        artificers: 5,
        whetstone: 1,
        'perfect-iron-rune': 20,
      },
    };

    const physSummary = summarizePinned(snapshot, DEFAULT_RUNE_SELECTION, { rates });
    expect(physSummary).toBeDefined();
    expect(physSummary?.valueText).toBe('280');
    expect(physSummary?.diffText).toBe('+80');
    expect(physSummary?.isDown).toBe(false);
    expect(physSummary?.effectiveCostText).toContain('落地總成本');

    // 切換為高階暴風符文（+15.5 電 * 2 孔 * 2.0 APS = +62）
    const lightningConfig: RuneOverrideSelection = {
      ...DEFAULT_RUNE_SELECTION,
      weaponRune: { type: 'flat_lightning', tier: 'greater' },
    };
    const lightningSummary = summarizePinned(snapshot, lightningConfig, { rates });
    expect(lightningSummary?.valueText).toBe('262');
    expect(lightningSummary?.diffText).toBe('+62');
  });

  it('舊版缺少 socketedItems 的釘選快照可優雅降級正常試算，且 PoE 1 釘選物品不觸發 PoE 2 試算', () => {
    const legacySnapshot = makeSnapshot({
      typeLine: 'Expert Vaal Cuirass',
      baseType: 'Expert Vaal Cuirass',
      sockets: [{ group: 0, type: 'rune' }],
      properties: [{ name: 'Armour', type: 16, values: [['500', 1]] }],
      explicitMods: [],
      runeMods: [],
      extended: { ar: 500 },
    });

    const summary = summarizePinned(legacySnapshot, DEFAULT_RUNE_SELECTION);
    expect(summary).toBeDefined();
    expect(summary?.valueText).toBe('700');
    expect(summary?.lockedSockets).toBe(0);

    const poe1Snapshot = makeSnapshot(
      {
        typeLine: 'Vaal Regalia',
        baseType: 'Vaal Regalia',
        extended: { es: 600 },
      },
      'poe1',
    );
    expect(summarizePinned(poe1Snapshot, DEFAULT_RUNE_SELECTION)).toBeUndefined();
  });
});
