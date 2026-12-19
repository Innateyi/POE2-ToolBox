/**
 * `pnpm poe ninja-bookmarks <唯一物品英文名>`：讀 poe.ninja 流派頁該物品的詞綴占比，
 * 依占比分級產生 PoeXD 可匯入的書籤檔（TFT 格式），寫到 e2e/.ninja/（不進版控、不打包）。
 *
 * 官方 searchId 就是查詢 JSON 的 gzip + base64url，所以書籤可以離線產生，不必送出搜尋。
 */
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { listNinjaSections, readNinjaList, type NinjaShare } from './ninja-page.ts';

export type NinjaModShare = NinjaShare;

export interface OfficialStat {
  readonly id: string;
  readonly text: string;
}

export interface MatchedMod extends NinjaModShare {
  readonly label: string;
  readonly statIds: readonly string[];
}

export interface TierOptions {
  /** 分級門檻（%），由高到低，例：[2, 0.5, 0.2] → ≥2、0.5–2、0.2–0.5 */
  readonly tiers: readonly number[];
  /** 占比不低於此值的詞綴另外做單一詞綴書籤 */
  readonly singlesMin: number;
}

interface TftBookmark {
  id: string;
  name: string;
  league: 'Auto';
  poeVersion: 'Poe2';
  endpoint: string;
  type: 'search';
  idx: number;
  isDone: false;
}

interface TftFolder {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  childIds: string[];
  index: number;
  isOpen: true;
  bookmarks: TftBookmark[];
}

/** 幾乎每件都有的固定詞綴不能拿來分辨好壞 */
const FIXED_MOD_PERCENT = 95;

/** ninja 寫「# to …」，官方寫「+# to …」；比對前去掉正負號與多餘空白 */
export function normalizeModText(text: string): string {
  return text
    .replace(/[+-](?=#)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** 擴充把官方文字中文化成「中文 (English)」；取出英文部分與中文標籤 */
export function splitLocalizedStat(text: string): { english: string; label: string } {
  const match = text.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return match ? { english: match[2], label: match[1] } : { english: text, label: text };
}

export function matchNinjaMods(
  shares: readonly NinjaModShare[],
  stats: readonly OfficialStat[],
): { matched: MatchedMod[]; missing: string[] } {
  const index = new Map<string, { ids: string[]; label: string }>();
  for (const stat of stats) {
    if (!stat.id.startsWith('explicit.')) continue;
    const { english, label } = splitLocalizedStat(stat.text);
    const key = normalizeModText(english);
    const entry = index.get(key) ?? { ids: [], label };
    index.set(key, { ...entry, ids: [...entry.ids, stat.id] });
  }
  const matched: MatchedMod[] = [];
  const missing: string[] = [];
  for (const share of shares) {
    const entry = index.get(normalizeModText(share.text));
    if (entry) matched.push({ ...share, label: entry.label, statIds: entry.ids });
    else missing.push(share.text);
  }
  return { matched, missing };
}

/** 依門檻分級；固定詞綴（≥95%）排除 */
export function groupByTier(
  mods: readonly MatchedMod[],
  tiers: readonly number[],
): Array<{ min: number; max: number | null; mods: MatchedMod[] }> {
  const usable = mods.filter((mod) => mod.percent < FIXED_MOD_PERCENT);
  return tiers.map((min, i) => {
    const max = i === 0 ? null : tiers[i - 1];
    return {
      min,
      max,
      mods: usable.filter((mod) => mod.percent >= min && (max === null || mod.percent < max)),
    };
  });
}

export function encodeSearchId(query: unknown): string {
  return gzipSync(Buffer.from(JSON.stringify(query))).toString('base64url');
}

function anyOfQuery(item: { name: string; type: string }, statIds: readonly string[]) {
  return {
    status: { option: 'securable' },
    name: item.name,
    type: item.type,
    stats: [{ type: 'count', value: { min: 1 }, filters: statIds.map((id) => ({ id })) }],
  };
}

const formatPercent = (value: number) => `${value.toFixed(2)}%`;
const tierName = (tier: { min: number; max: number | null }, count: number) =>
  `${tier.max === null ? `≥${tier.min}%` : `${tier.min}–${tier.max}%`}（${count} 個任一）`;

export function buildBookmarkExport(
  item: { name: string; type: string; label: string },
  mods: readonly MatchedMod[],
  options: TierOptions,
  date: string,
): { folders: TftFolder[]; poexd: { scope: 'folder'; gameVersion: 'poe2' } } {
  let nextId = 0;
  const bookmark = (name: string, statIds: readonly string[], idx: number): TftBookmark => ({
    id: `ninja-${(nextId += 1)}`,
    name,
    league: 'Auto',
    poeVersion: 'Poe2',
    endpoint: encodeSearchId(anyOfQuery(item, statIds)),
    type: 'search',
    idx,
    isDone: false,
  });
  const tiers = groupByTier(mods, options.tiers).filter((tier) => tier.mods.length > 0);
  const singles = mods.filter(
    (mod) => mod.percent >= options.singlesMin && mod.percent < FIXED_MOD_PERCENT,
  );
  const root: TftFolder = {
    id: 'ninja-root',
    name: `${item.label}（ninja ${date}）`,
    parentId: null,
    depth: 0,
    childIds: singles.length > 0 ? ['ninja-singles'] : [],
    index: 0,
    isOpen: true,
    bookmarks: tiers.map((tier, i) =>
      bookmark(
        tierName(tier, tier.mods.length),
        tier.mods.flatMap((mod) => mod.statIds),
        i,
      ),
    ),
  };
  const folders = [root];
  if (singles.length > 0) {
    folders.push({
      id: 'ninja-singles',
      name: `單一詞綴 ≥${options.singlesMin}%`,
      parentId: root.id,
      depth: 1,
      childIds: [],
      index: 1,
      isOpen: true,
      bookmarks: singles.map((mod, i) =>
        bookmark(`${mod.label}（${formatPercent(mod.percent)}）`, mod.statIds, i),
      ),
    });
  }
  return { folders, poexd: { scope: 'folder', gameVersion: 'poe2' } };
}

/**
 * 官方聯盟名稱 → ninja 網址代號。ninja 把 HC／SSF 前綴放到後面：
 * HC SSF Conquerors of Wraeclast → conquerorsofwraeclasthcssf
 */
export function toNinjaLeagueSlug(league: string): string {
  const words = league.trim().split(/\s+/);
  const prefixes = words.slice(
    0,
    words.findIndex((word) => !/^(hc|ssf)$/i.test(word)),
  );
  const slug = (parts: string[]) =>
    parts
      .join('')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  return slug(words.slice(prefixes.length)) + slug(prefixes);
}

/** 在 ninja 頁面讀出「<物品> MODS」整份清單 */
export async function readNinjaModShares(page: Page, itemName: string): Promise<NinjaModShare[]> {
  const heading = `${itemName} mods`;
  const sections = await listNinjaSections(page);
  if (!sections.some((title) => title.toLowerCase() === heading.toLowerCase())) {
    throw new Error(`ninja 頁面上沒有「${heading}」清單（物品名稱要用英文）`);
  }
  return readNinjaList(page, heading);
}

/** 在官方頁取 stat 定義與唯一物品底材（各一次 GET，與官方頁載入時相同） */
export async function readOfficialData(
  page: Page,
  itemName: string,
): Promise<{ stats: OfficialStat[]; item: { type: string; label: string } | null }> {
  return page.evaluate(async (name) => {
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
    const unique = items.result
      .flatMap((group) => group.entries)
      .find((entry) => entry.name === name && typeof entry.type === 'string');
    return {
      stats: stats.result.flatMap((group) =>
        group.entries.map((entry) => ({ id: String(entry.id), text: String(entry.text) })),
      ),
      item: unique ? { type: String(unique.type), label: String(unique.text ?? name) } : null,
    };
  }, itemName);
}
