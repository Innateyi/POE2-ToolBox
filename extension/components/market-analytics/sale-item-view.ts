/**
 * 售出紀錄物品卡的顯示資料：依官方物品 JSON 整理成「標題、屬性、物品等級、各類詞綴」，
 * 文字經 SaleTextLocalizer 依顯示語言翻譯。只讀資料、不碰 DOM，物品卡元件照順序畫出來。
 */
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import { readTradeItemModLines, unwrapItemMarkup } from '@/utils/trade-item-mods';

type Json = Readonly<Record<string, unknown>>;

export type SaleItemRarity =
  | 'normal'
  | 'magic'
  | 'rare'
  | 'unique'
  | 'gem'
  | 'currency'
  | 'divination';

/** 稀有度色票（PoeXD 稀有度 token，隨主題切換） */
export const SALE_RARITY_COLOR: Readonly<Record<SaleItemRarity, string>> = {
  normal: 'var(--foreground)',
  magic: 'var(--pxd-rarity-magic)',
  rare: 'var(--pxd-rarity-rare)',
  unique: 'var(--pxd-rarity-unique)',
  gem: 'var(--pxd-rarity-gem)',
  currency: 'var(--pxd-rarity-currency)',
  divination: 'var(--pxd-rarity-divination)',
};

export interface SaleItemProperty {
  readonly label: string;
  /** 數值；`augmented` 是被詞綴提高過的數值（官方以藍色顯示） */
  readonly values: ReadonlyArray<{ readonly text: string; readonly augmented: boolean }>;
  /** 官方 `displayMode === 1`（如需求力量／敏捷／智慧：數值在名稱前，例 `109 敏捷`） */
  readonly valueFirst?: boolean;
}

export interface SaleItemModGroup {
  readonly category: string;
  readonly lines: readonly string[];
}

export interface SaleItemView {
  readonly rarity: SaleItemRarity;
  readonly name: string;
  readonly typeLine: string;
  readonly icon?: string;
  readonly properties: readonly SaleItemProperty[];
  readonly requirements: readonly SaleItemProperty[];
  readonly itemLevel?: number;
  readonly mods: readonly SaleItemModGroup[];
  readonly corrupted: boolean;
}

const RARITY_BY_FRAME: Readonly<Record<number, SaleItemRarity>> = {
  0: 'normal',
  1: 'magic',
  2: 'rare',
  3: 'unique',
  4: 'gem',
  5: 'currency',
  6: 'divination',
  9: 'unique',
};

const NAMED_RARITIES: ReadonlySet<SaleItemRarity> = new Set([
  'normal',
  'magic',
  'rare',
  'unique',
  'gem',
  'currency',
  'divination',
]);

export function saleItemRarity(item: Json): SaleItemRarity {
  if (typeof item.frameType === 'number' && item.frameType in RARITY_BY_FRAME) {
    return RARITY_BY_FRAME[item.frameType]!;
  }
  const named = typeof item.rarity === 'string' ? item.rarity.toLowerCase() : '';
  return NAMED_RARITIES.has(named as SaleItemRarity) ? (named as SaleItemRarity) : 'normal';
}

/** 物品圖只接受官方 CDN 的 https 網址；紀錄來自頁面擷取，不能直接信任 */
const ICON_HOSTS = /(^|\.)(poecdn\.com|poecdn\.game\.qq\.com|pathofexile\.tw)$/;
export function saleItemIcon(item: Json): string | undefined {
  if (typeof item.icon !== 'string') return undefined;
  try {
    const url = new URL(item.icon);
    return url.protocol === 'https:' && ICON_HOSTS.test(url.hostname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** 讀官方 `properties` / `requirements`（兩者格式相同：`{ name, values: [[文字, 顏色類型]] }`） */
function readProperties(entries: unknown, localizer: SaleTextLocalizer): SaleItemProperty[] {
  if (!Array.isArray(entries)) return [];
  const result: SaleItemProperty[] = [];
  for (const entry of entries as unknown[]) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, values, displayMode } = entry as {
      name?: unknown;
      values?: unknown;
      displayMode?: unknown;
    };
    if (typeof name !== 'string' || !name) continue;
    const parsed = Array.isArray(values)
      ? values.flatMap((value) =>
          Array.isArray(value) && typeof value[0] === 'string'
            ? [{ text: unwrapItemMarkup(value[0]), augmented: value[1] === 1 }]
            : [],
        )
      : [];
    result.push({
      label: localizer.label(unwrapItemMarkup(name)),
      values: parsed,
      ...(displayMode === 1 ? { valueFirst: true } : {}),
    });
  }
  return result;
}

export function buildSaleItemView(item: Json, localizer: SaleTextLocalizer): SaleItemView {
  const { name, typeLine } = localizer.itemTitle(item);
  const groups = new Map<string, string[]>();
  for (const line of readTradeItemModLines(item as Record<string, unknown>)) {
    if (!line.text) continue;
    const list = groups.get(line.category) ?? [];
    list.push(localizer.modLine(line.text));
    groups.set(line.category, list);
  }
  const icon = saleItemIcon(item);
  return {
    rarity: saleItemRarity(item),
    name,
    typeLine,
    ...(icon ? { icon } : {}),
    properties: readProperties(item.properties, localizer),
    requirements: readProperties(item.requirements, localizer),
    ...(typeof item.ilvl === 'number' ? { itemLevel: item.ilvl } : {}),
    mods: [...groups].map(([category, lines]) => ({ category, lines })),
    corrupted: item.corrupted === true,
  };
}
