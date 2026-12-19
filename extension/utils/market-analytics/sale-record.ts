/**
 * Sale Record（售出紀錄）：官方非同步交易 history 端點的一筆售出，見 GLOSSARY.md、ADR-0025。
 *
 * 官方回應是頁面送來的不可信輸入：只接受 64 字元十六進位 `item_id`、可解析的售出時間、
 * 物品 JSON 物件與 `{ amount, currency }` 價格；其餘欄位一律捨棄。
 */
import type { PoeVersion } from '../trade-context';
import type { TradeRealmId } from '../trade-realms';

/** 頁面無法辨識登入帳號時的明確分區，之後可合併進已辨識的帳號 */
export const UNIDENTIFIED_ACCOUNT = '__unidentified__';

/** 單筆物品 JSON 的大小上限（含完整詞綴的物品約 3～8 KB） */
export const SALE_ITEM_MAX_JSON_LENGTH = 128 * 1024;
const MAX_LEAGUE_LENGTH = 128;
const MAX_ACCOUNT_LENGTH = 128;
const MAX_CURRENCY_LENGTH = 64;
const ITEM_ID_PATTERN = /^[0-9a-f]{64}$/;

export interface LeagueKey {
  readonly gameVersion: PoeVersion;
  readonly realm: TradeRealmId;
  readonly league: string;
}

export interface SalePartition extends LeagueKey {
  /** `name#1234`；無法辨識時為 `UNIDENTIFIED_ACCOUNT` */
  readonly account: string;
}

export interface SalePrice {
  readonly amount: number;
  readonly currency: string;
}

/** 售出當下（或使用者要求的回填日）鎖定的匯率 */
export interface SaleValuation {
  readonly source: 'poe-ninja' | 'currency-exchange-cdn';
  /** 換算單位（例如 PoE 1 的 `chaos`） */
  readonly primary: string;
  /** 1 單位售價通貨等於多少 primary */
  readonly currencyRate: number;
  /** 1 divine 等於多少 primary（顯示 divine 等值用）；缺資料時省略 */
  readonly divineRate?: number;
  readonly lockedAt: number;
}

export interface SaleRecord extends SalePartition {
  readonly itemId: string;
  /** 售出時間（epoch ms） */
  readonly soldAt: number;
  /** 第一次存進帳本的時間（epoch ms） */
  readonly capturedAt: number;
  /** 官方完整物品 JSON（不含 `extended`） */
  readonly item: Readonly<Record<string, unknown>>;
  /** 官方價格；缺價或格式不符時為 null */
  readonly price: SalePrice | null;
  /** 售出時匯率；未回填時省略 */
  readonly valuation?: SaleValuation;
  /** 預留給之後的手動標記（批次、成本），本階段不寫入 */
  readonly userMeta?: Readonly<Record<string, unknown>>;
}

export interface ParsedSaleEntry {
  readonly itemId: string;
  readonly soldAt: number;
  readonly item: Readonly<Record<string, unknown>>;
  readonly price: SalePrice | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function normalizeLeague(league: unknown): string | undefined {
  if (typeof league !== 'string') return undefined;
  const clean = league.trim().replace(/\s+/g, ' ');
  return clean && clean.length <= MAX_LEAGUE_LENGTH ? clean : undefined;
}

/**
 * 官方個人檔案連結會把帳號識別碼的 `#` 編碼成 `-`（例如 `/account/view-profile/Exile-1234`），
 * 而新版頁框與介面顯示的是 `Exile#1234`。帳號名本身不含 `-`，尾端 `-4位數字` 一律正規化為 `#1234`。
 */
const URL_DISCRIMINATOR_PATTERN = /^([^#]+)-(\d{4})$/;

export function normalizeAccount(account: unknown): string {
  if (typeof account !== 'string') return UNIDENTIFIED_ACCOUNT;
  const clean = account.trim();
  if (!clean || clean.length > MAX_ACCOUNT_LENGTH) return UNIDENTIFIED_ACCOUNT;
  if (clean === UNIDENTIFIED_ACCOUNT) return UNIDENTIFIED_ACCOUNT;
  const match = URL_DISCRIMINATOR_PATTERN.exec(clean);
  return match ? `${match[1]}#${match[2]}` : clean;
}

export function parseSalePrice(value: unknown): SalePrice | null {
  if (!isRecord(value)) return null;
  const amount = Number(value.amount);
  const currency = typeof value.currency === 'string' ? value.currency.trim() : '';
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (!currency || currency.length > MAX_CURRENCY_LENGTH) return null;
  return { amount, currency };
}

function parseSoldAt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // 秒或毫秒都接受
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function sanitizeItem(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(value)) return undefined;
  try {
    const json = JSON.stringify(value);
    if (json.length > SALE_ITEM_MAX_JSON_LENGTH) return undefined;
    // 深拷貝並移除原型鏈上的東西；`extended` 在 history 本來就沒有，保險起見仍不保存
    const { extended: _extended, ...rest } = JSON.parse(json) as Record<string, unknown>;
    return rest;
  } catch {
    return undefined;
  }
}

/** 解析單筆 history entry；格式不符時回傳 undefined */
export function parseSaleEntry(value: unknown): ParsedSaleEntry | undefined {
  if (!isRecord(value)) return undefined;
  const itemId = typeof value.item_id === 'string' ? value.item_id.toLowerCase() : '';
  if (!ITEM_ID_PATTERN.test(itemId)) return undefined;
  const soldAt = parseSoldAt(value.time);
  if (soldAt === undefined) return undefined;
  const item = sanitizeItem(value.item);
  if (!item) return undefined;
  return { itemId, soldAt, item, price: parseSalePrice(value.price) };
}

/** 從 history 回應（`{ result: [...] }` 或直接陣列）取出所有有效 entry */
export function parseTradeHistoryEntries(payload: unknown): ParsedSaleEntry[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.result)
      ? payload.result
      : [];
  return list.flatMap((entry) => {
    const parsed = parseSaleEntry(entry);
    return parsed ? [parsed] : [];
  });
}

export function leagueKeyString(key: LeagueKey): string {
  return `${key.gameVersion}|${key.realm}|${key.league.toLowerCase()}`;
}

export function partitionKeyString(partition: SalePartition): string {
  return `${leagueKeyString(partition)}|${partition.account}`;
}

export function isSameLeagueKey(a: LeagueKey, b: LeagueKey): boolean {
  return leagueKeyString(a) === leagueKeyString(b);
}

export function isSamePartition(a: SalePartition, b: SalePartition): boolean {
  return partitionKeyString(a) === partitionKeyString(b);
}

const GAME_VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];
const REALM_IDS: readonly TradeRealmId[] = ['international', 'garena-tw', 'tencent'];
const VALUATION_SOURCES: readonly SaleValuation['source'][] = [
  'poe-ninja',
  'currency-exchange-cdn',
];

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 只驗遊戲版本與伺服器（不含聯盟） */
export function parseGameRealm(value: unknown): Omit<LeagueKey, 'league'> | undefined {
  if (!isRecord(value)) return undefined;
  const gameVersion = GAME_VERSIONS.find((version) => version === value.gameVersion);
  const realm = REALM_IDS.find((id) => id === value.realm);
  return gameVersion && realm ? { gameVersion, realm } : undefined;
}

export function parseLeagueKey(value: unknown): LeagueKey | undefined {
  const scope = parseGameRealm(value);
  const league = isRecord(value) ? normalizeLeague(value.league) : undefined;
  return scope && league ? { ...scope, league } : undefined;
}

export function parseSaleValuation(value: unknown): SaleValuation | undefined {
  if (!isRecord(value)) return undefined;
  const source = VALUATION_SOURCES.find((candidate) => candidate === value.source);
  const primary = typeof value.primary === 'string' ? value.primary.trim() : '';
  if (!source || !primary || primary.length > MAX_CURRENCY_LENGTH) return undefined;
  if (!positive(value.currencyRate) || !positive(value.lockedAt)) return undefined;
  return {
    source,
    primary,
    currencyRate: value.currencyRate,
    ...(positive(value.divineRate) ? { divineRate: value.divineRate } : {}),
    lockedAt: value.lockedAt,
  };
}

/** 驗證從備份檔或資料庫讀回的紀錄；格式不符時回傳 undefined */
export function parseStoredSaleRecord(value: unknown): SaleRecord | undefined {
  if (!isRecord(value)) return undefined;
  const key = parseLeagueKey(value);
  if (!key) return undefined;
  const account = normalizeAccount(value.account);
  const itemId = typeof value.itemId === 'string' ? value.itemId.toLowerCase() : '';
  if (!ITEM_ID_PATTERN.test(itemId)) return undefined;
  if (!positive(value.soldAt) || !positive(value.capturedAt)) return undefined;
  const item = sanitizeItem(value.item);
  if (!item) return undefined;
  const valuation = parseSaleValuation(value.valuation);
  const userMeta = isRecord(value.userMeta) ? sanitizeItem(value.userMeta) : undefined;
  return {
    ...key,
    account,
    itemId,
    soldAt: value.soldAt,
    capturedAt: value.capturedAt,
    item,
    price: parseSalePrice(value.price),
    ...(valuation ? { valuation } : {}),
    ...(userMeta ? { userMeta } : {}),
  };
}
