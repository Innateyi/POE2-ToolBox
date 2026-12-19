import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EN_MESSAGES } from '@/utils/i18n/messages/en';
import { ZH_CN_MESSAGES } from '@/utils/i18n/messages/zh-CN';
import { ZH_TW_MESSAGES } from '@/utils/i18n/messages/zh-TW';
import { CATALYST_CURRENCY } from '@/utils/similar-item-search/catalyst';
import { CRAFT_CURRENCY_CODES } from '@/utils/similar-item-search/craft-plan-text';

/** 同步後的 `public/json/poe1/mods-tiers.json` 裡工藝台官方成本用到的所有通貨代碼 */
function syncedCraftCostCurrencies(): string[] {
  const artifact = JSON.parse(
    readFileSync(resolve(__dirname, '../public/json/poe1/mods-tiers.json'), 'utf8'),
  ) as { tiers: { craftCost?: Record<string, number> }[] };
  const codes = new Set<string>();
  for (const tier of artifact.tiers) {
    for (const code of Object.keys(tier.craftCost ?? {})) codes.add(code);
  }
  return [...codes].sort();
}

const LOCALES = { en: EN_MESSAGES, 'zh-TW': ZH_TW_MESSAGES, 'zh-CN': ZH_CN_MESSAGES } as const;

describe('Craft Plan 通貨名稱', () => {
  it('同步資料的工藝台成本通貨都在顯示名稱清單裡', () => {
    const synced = syncedCraftCostCurrencies();
    expect(synced.length).toBeGreaterThan(0);
    expect(synced.filter((code) => !CRAFT_CURRENCY_CODES.has(code))).toEqual([]);
  });

  it('催化劑通貨來自 CATALYST_CURRENCY（單一來源）', () => {
    for (const code of Object.values(CATALYST_CURRENCY)) {
      expect(CRAFT_CURRENCY_CODES.has(code)).toBe(true);
    }
  });

  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])(
    '%s 為每個通貨代碼都提供名稱',
    (locale) => {
      const messages = LOCALES[locale] as Readonly<Record<string, string>>;
      const missing = [...CRAFT_CURRENCY_CODES, ...syncedCraftCostCurrencies()].filter(
        (code) => !messages[`similarSearch.craft.currency.${code}`],
      );
      expect(missing).toEqual([]);
    },
  );
});
