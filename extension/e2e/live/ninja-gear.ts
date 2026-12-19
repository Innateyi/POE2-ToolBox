/**
 * `pnpm poe ninja-gear`：讀 poe.ninja 流派頁每個稀有部位的底材占比與詞綴占比，
 * 附上官方中文名稱，寫成一份研究資料到 e2e/.ninja/（不進版控、不打包）。
 */
import type { Page } from '@playwright/test';
import { normalizeModText, splitLocalizedStat } from './ninja-bookmarks.ts';
import { listNinjaSections, ninjaBuildsUrl, readNinjaList, type NinjaShare } from './ninja-page.ts';

export interface LabeledShare extends NinjaShare {
  /** 官方中文名稱；找不到時為 null */
  readonly zh: string | null;
}

export interface GearSlotProfile {
  readonly item: string;
  /** 使用這類稀有物品的角色比例 */
  readonly usage: number;
  readonly baseTypes: readonly LabeledShare[];
  readonly mods: readonly LabeledShare[];
}

export interface OfficialLookups {
  readonly stats: ReadonlyArray<{ id: string; text: string }>;
  readonly baseTypes: ReadonlyArray<{ type: string; text: string }>;
}

/** ITEMS 清單裡的稀有類別（Rare Gloves、Rare Ring…），依使用率篩選 */
export function pickRareCategories(items: readonly NinjaShare[], minPercent: number): NinjaShare[] {
  return items.filter((item) => /^Rare /.test(item.text) && item.percent >= minPercent);
}

/** 頁面清單標題中屬於底材與詞綴的兩份（例：GLOVES BASE TYPES、GLOVES MODS） */
export function findGearSections(titles: readonly string[]): {
  baseTypes: string | null;
  mods: string | null;
} {
  return {
    baseTypes: titles.find((title) => / BASE TYPES$/i.test(title)) ?? null,
    mods: titles.find((title) => / MODS$/i.test(title)) ?? null,
  };
}

/**
 * 依英文文字找官方中文。詞綴同一句可能同時是 explicit、implicit 等多種 stat，取第一個有中文的；
 * 擴充中文化後的文字是「中文 (English)」，未中文化時中文就是 null。
 */
export function buildLabelers(lookups: OfficialLookups): {
  mod: (text: string) => string | null;
  baseType: (text: string) => string | null;
} {
  const mods = new Map<string, string>();
  for (const stat of lookups.stats) {
    const { english, label } = splitLocalizedStat(stat.text);
    const key = normalizeModText(english);
    if (label !== english && !mods.has(key)) mods.set(key, label);
  }
  const bases = new Map<string, string>();
  for (const base of lookups.baseTypes) {
    const { english, label } = splitLocalizedStat(base.text);
    if (label !== english && !bases.has(base.type)) bases.set(base.type, label);
    else if (english === base.type) bases.set(base.type, bases.get(base.type) ?? base.type);
  }
  return {
    mod: (text) => mods.get(normalizeModText(text)) ?? null,
    baseType: (text) => {
      const label = bases.get(text);
      return label && label !== text ? label : null;
    },
  };
}

/** 在官方頁取 stat 定義與所有底材（各一次 GET，與官方頁載入時相同） */
export async function readOfficialLookups(page: Page): Promise<OfficialLookups> {
  return page.evaluate(async () => {
    const getJson = async (url: string) => {
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) throw new Error(`${url} 回應 ${response.status}`);
      return response.json() as Promise<{
        result: Array<{ entries: Array<Record<string, unknown>> }>;
      }>;
    };
    const [stats, items] = await Promise.all([
      getJson('/api/trade2/data/stats'),
      getJson('/api/trade2/data/items'),
    ]);
    const entries = items.result.flatMap((group) => group.entries);
    return {
      stats: stats.result.flatMap((group) =>
        group.entries.map((entry) => ({ id: String(entry.id), text: String(entry.text) })),
      ),
      baseTypes: entries
        .filter((entry) => typeof entry.type === 'string' && !entry.name)
        .map((entry) => ({ type: String(entry.type), text: String(entry.text ?? entry.type) })),
    };
  });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 逐一開啟每個稀有類別的篩選頁讀底材與詞綴；每頁之間稍停，避免對 ninja 連續請求 */
export async function readGearProfiles(
  page: Page,
  slug: string,
  options: { minUsage: number; label: ReturnType<typeof buildLabelers> },
  onProgress: (message: string) => void,
): Promise<GearSlotProfile[]> {
  await page.goto(ninjaBuildsUrl(slug));
  await listNinjaSections(page);
  const categories = pickRareCategories(await readNinjaList(page, 'ITEMS'), options.minUsage);
  const profiles: GearSlotProfile[] = [];
  for (const [index, category] of categories.entries()) {
    onProgress(`(${index + 1}/${categories.length}) ${category.text}`);
    await pause(1500);
    await page.goto(ninjaBuildsUrl(slug, category.text));
    const sections = findGearSections(await listNinjaSections(page));
    const read = async (heading: string | null, label: (text: string) => string | null) =>
      heading
        ? (await readNinjaList(page, heading)).map((share) => ({ ...share, zh: label(share.text) }))
        : [];
    profiles.push({
      item: category.text,
      usage: category.percent,
      baseTypes: await read(sections.baseTypes, options.label.baseType),
      mods: await read(sections.mods, options.label.mod),
    });
  }
  return profiles;
}
