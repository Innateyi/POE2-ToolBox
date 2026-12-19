/**
 * 售出物品詞綴的共用型別與純函式（ADR-0025）：history 回應沒有 `item.extended`，所以原始詞綴行要正規化成
 * stat 模板（同一條詞綴的不同寫法歸成一組），並取出物品上的數值，供單一物品詳細檢視依實際數值篩選與分析。
 * 結合遊戲資料的分析（代碼、階級、傳奇擲值、瓦詞）在 `sale-mod-analyzer.ts`。
 */
import { median, type ValuedSale } from './sales-projections';

export type ModDomain = 'implicit' | 'fractured' | 'explicit' | 'crafted';

/** 一行詞綴正規化後的模板（數字換成 #） */
export interface ModTemplate {
  readonly id: string;
  readonly label: string;
  /** 市集代碼（例如 `explicit.stat_3299347043`）；只有遊戲資料比對成功時才有 */
  readonly statId?: string;
  /** 詞綴數值（兩個數值的詞綴取平均）；只有遊戲資料比對成功時才有 */
  readonly value?: number;
}

export interface SaleMod {
  /** `domain:templateId` */
  readonly key: string;
  readonly domain: ModDomain;
  readonly label: string;
  /** 物品上的原始文字（含數值） */
  readonly text: string;
  /** 推算出的階級（1 = 最高）；傳奇、固定／工藝詞綴或推算不出時省略 */
  readonly tier?: number;
  /**
   * 物品上的數值（兩個數值的詞綴取平均），依物品文字的寫法（`10% reduced` 是 10）；
   * 沒有數值或數值超過兩個時省略
   */
  readonly value?: number;
  /** 傳奇詞綴的擲值百分比（0–100）；不是傳奇或算不出時省略 */
  readonly roll?: number;
  /** 腐化傳奇上 PoB 沒有的固定詞綴（瓦詞） */
  readonly corruption?: true;
}

const DOMAIN_BY_CATEGORY: Readonly<Record<string, ModDomain>> = {
  implicit: 'implicit',
  enchant: 'implicit',
  scourge: 'implicit',
  rune: 'implicit',
  fractured: 'fractured',
  explicit: 'explicit',
  desecrated: 'explicit',
  mutated: 'explicit',
  veiled: 'explicit',
  crucible: 'explicit',
  crafted: 'crafted',
};

/** 物品卡上一組詞綴（依官方分類）所屬的比較範圍；不比較的分類回傳 undefined */
export const modDomainOfCategory = (category: string): ModDomain | undefined =>
  DOMAIN_BY_CATEGORY[category];

/** 預設正規化：數字（含小數、正負號）換成 #，空白收斂 */
export const normalizeModTemplate = (text: string): ModTemplate | undefined => {
  const label = text
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return label ? { id: label.toLowerCase(), label } : undefined;
};

/** 數字；前面緊接英數字時（例如 `5-10` 的 `-10`）連字號不當成負號 */
const NUMBER = /(?<![\w.])[+-]?\d+(?:\.\d+)?|\d+(?:\.\d+)?/g;
/** 「10 to 20」「10-20」「10 到 20」這類兩個數值是同一個範圍的寫法 */
const NUMBER_PAIR = /^[^\d]*\d+(?:\.\d+)?\s*(?:to|-|–|到|至)\s*\d+(?:\.\d+)?[^\d]*$/;

/**
 * 篩選與顯示用的數值：比對器的數值會把 `reduced`／`less` 等負向寫法轉成負數，這裡改回物品上寫的正數，
 * 讓使用者輸入的範圍和物品文字一致。比對不到時只在文字裡只有一個數字，或兩個數字是「X to Y」這類
 * 範圍寫法（取平均）時才用；其他寫法（例如「10% 機率…持續 4 秒」）的數字彼此無關，不猜。
 */
export function displayValueOf(text: string, parsed: number | undefined): number | undefined {
  const numbers = (text.match(NUMBER) ?? []).map(Number).filter(Number.isFinite);
  if (parsed !== undefined) return parsed < 0 && !numbers.some((n) => n < 0) ? -parsed : parsed;
  if (numbers.length === 1) return numbers[0];
  if (numbers.length === 2 && NUMBER_PAIR.test(text)) return (numbers[0] + numbers[1]) / 2;
  return undefined;
}

export interface PriceStats {
  readonly count: number;
  readonly min?: number;
  readonly median?: number;
  readonly max?: number;
}

export function priceStats(sales: readonly ValuedSale[]): PriceStats {
  const values = sales.flatMap((sale) => (sale.value === undefined ? [] : [sale.value]));
  return {
    count: sales.length,
    ...(values.length > 0
      ? {
          min: Math.min(...values),
          median: median(values),
          max: Math.max(...values),
        }
      : {}),
  };
}
