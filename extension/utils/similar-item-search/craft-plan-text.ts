/**
 * Craft Plan（加工方案）的顯示文字：結果列 Similarity 標章的簡短標籤、懸停的完整步驟與成本，
 * 以及 Pareto 圖提示共用。詞綴寫法經面板共用的詞綴翻譯在地化（ADR-0011），翻不到時保留英文。
 */
import { t, type I18nKey } from '@/utils/i18n';
import { CATALYST_CURRENCY } from './catalyst';
import type { CraftCostItem, CraftPlan, CraftStep } from './craft-types';

/** 詞綴代碼 → 英文市集寫法（`+# to maximum Life`） */
export type CraftStatText = (statId: string) => string | undefined;
/** 英文詞綴行 → 顯示語系的寫法（面板共用的 `ModLineTranslator`）；翻不到時回傳 undefined */
export type CraftLineTranslator = (line: string) => string | undefined;

/** 工藝台官方成本（`mods-tiers.json` 的 `craftCost`）、洗掉工藝詞綴與 Harvest 用到的通貨 */
const BENCH_CURRENCIES = [
  'chaos',
  'divine',
  'exalted',
  'scour',
  'alch',
  'alt',
  'aug',
  'transmute',
  'regal',
  'vaal',
  'bauble',
  'blessed',
  'gcp',
  'sacred-orb',
  'scrap',
] as const;

/**
 * 有顯示名稱的通貨代碼（單一來源）：工藝台通貨加上催化劑（取自 `CATALYST_CURRENCY`）。
 * 每個代碼在三個語系都有 `similarSearch.craft.currency.<代碼>`；其他代碼原樣顯示。
 */
export const CRAFT_CURRENCY_CODES: ReadonlySet<string> = new Set<string>([
  ...BENCH_CURRENCIES,
  ...Object.values(CATALYST_CURRENCY),
]);

const roundAmount = (amount: number): string => String(Math.round(amount * 100) / 100);

function currencyName(currency: string): string {
  return CRAFT_CURRENCY_CODES.has(currency)
    ? t(`similarSearch.craft.currency.${currency}` as I18nKey)
    : currency;
}

/** `1 神聖石 + 20 混沌石` */
export function formatCraftCost(items: readonly CraftCostItem[]): string {
  return items
    .map((item) => `${roundAmount(item.amount)} ${currencyName(item.currency)}`)
    .join(' + ');
}

function shortKeyOf(step: CraftStep): I18nKey {
  if (step.kind === 'bench') {
    return step.fromStatId
      ? 'similarSearch.craft.short.recraft'
      : 'similarSearch.craft.short.bench';
  }
  return `similarSearch.craft.short.${step.kind}` as I18nKey;
}

/** 標章上的簡短加工標籤：`工藝`、`轉抗+品質`… */
export function craftPlanShortLabel(plan: CraftPlan): string {
  return [...new Set(plan.steps.map((step) => t(shortKeyOf(step))))].join('+');
}

/** Craft Plan 文字需要的詞綴寫法：英文模板與（可選的）顯示語系翻譯 */
export interface CraftPlanTextOptions {
  translateLine?: CraftLineTranslator;
}

/** 沒有數值可代入時拿掉 `#` 佔位（`+#% to Cold Resistance` → `to Cold Resistance`），避免提示出現原始模板 */
function withoutPlaceholder(template: string): string {
  return template.replace(/[+-]?#%?\s*/g, '').trim();
}

/** 要顯示的數值：工藝台的 `min`–`max` 範圍，或單一數值 */
interface StatValue {
  value?: number;
  min?: number;
  max?: number;
}

/**
 * 詞綴代碼 → 顯示寫法，`#` 換成工藝台的數值範圍（`+71–85 to maximum Life`）。
 * 以單一數值（範圍上限）的英文行查翻譯，再把譯文裡的該數值換回範圍；翻不到時用英文，查不到模板時以代碼顯示。
 */
function statLabel(
  statId: string | undefined,
  statText: CraftStatText,
  shown: StatValue | undefined,
  options: CraftPlanTextOptions,
): string {
  if (!statId) return '';
  const template = statText(statId);
  if (!template) return statId;
  const high = shown?.max ?? shown?.value;
  if (high === undefined) return options.translateLine?.(template) ?? withoutPlaceholder(template);
  const single = roundAmount(high);
  const low = shown?.min;
  const range = low !== undefined && low !== high ? `${roundAmount(low)}–${single}` : single;
  const translated = options.translateLine?.(template.replace('#', single));
  if (translated !== undefined && translated.includes(single)) {
    return translated.replace(single, range);
  }
  return translated ?? template.replace('#', range);
}

export function craftStepText(
  step: CraftStep,
  statText: CraftStatText,
  options: CraftPlanTextOptions = {},
): string {
  switch (step.kind) {
    case 'bench':
      return t(
        step.fromStatId ? 'similarSearch.craft.step.recraft' : 'similarSearch.craft.step.bench',
        {
          stat: statLabel(step.statId, statText, step, options),
          affix: t(`similarSearch.craft.affix.${step.affix ?? 'prefix'}` as I18nKey),
          from: statLabel(step.fromStatId, statText, { value: step.fromValue }, options),
        },
      );
    case 'harvest':
      return t('similarSearch.craft.step.harvest', {
        from: statLabel(step.fromStatId, statText, step, options),
        to: statLabel(step.statId, statText, step, options),
      });
    case 'quality':
      return t('similarSearch.craft.step.quality', { quality: String(step.value ?? 20) });
    case 'catalyst':
      return t('similarSearch.craft.step.catalyst', { quality: String(step.value ?? 20) });
  }
}

/**
 * 懸停的完整加工方案：標題、每一步（含各自成本）、總成本（估算時標示），可附上 Effective Cost。
 */
export function craftPlanDetailLines(
  plan: CraftPlan,
  statText: CraftStatText,
  options: CraftPlanTextOptions & { effectivePrice?: string } = {},
): string[] {
  const estimated = plan.steps.some((step) => step.estimated);
  return [
    t('similarSearch.craft.title'),
    ...plan.steps.map(
      (step, index) =>
        `${index + 1}. ${craftStepText(step, statText, options)} · ${formatCraftCost(step.cost)}`,
    ),
    `${t('similarSearch.craft.total', { cost: formatCraftCost(plan.cost) })}${
      estimated ? ` ${t('similarSearch.craft.estimated')}` : ''
    }`,
    ...(options.effectivePrice
      ? [t('similarSearch.craft.effective', { price: options.effectivePrice })]
      : []),
  ];
}
