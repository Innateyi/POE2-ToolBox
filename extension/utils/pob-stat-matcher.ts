/**
 * 把 PoB 物品文字裡的英文詞綴對應到官方市集的 stat 代碼與數值，用來組出「類似裝備」的搜尋。
 *
 * 資料沿用既有的兩份分片：`mod-lines.json` 每個 stat hash 的英文句型（遊戲寫法），以及國際服
 * `trade-stats.json` 的 stat 代碼清單。句型以「數字換成 #」的骨架比對，不需要逐一跑正規式。
 * mod-lines 對不到時，再以市集本身的英文寫法比對，補上沒有 hash 的代碼（永恆珠寶的種子編號）
 * 與選項型代碼（星團珠寶的「附加的小型天賦給予」，市集以 `代碼|選項` 列出每一種寫法）。
 *
 * 同一句話可能對到兩個代碼（裝備本身的數值與角色的全域數值，市集上前者標 `(Local)`），
 * 由呼叫端依部位告知偏好；對不到或無法判斷的詞綴回傳 undefined，不會用猜的代碼去搜。
 */
import type { ModLinePairs } from './market-mod-lines';
import { getLocaleTradeStatsAssetPath, type PoeVersion } from './trade-context';
import { buildStatDomainIndex, statDomainsOf } from './stat-domain-order';
import { loadEnglishLines, loadPairedLineShard } from './paired-line-shards';

/** 市集 stat 代碼的網域：一般詞綴、固定詞綴、附魔、工藝詞綴 */
export type StatDomain = 'explicit' | 'implicit' | 'enchant' | 'crafted';

export interface StatMatch {
  /** 例如 `explicit.stat_3299347043` */
  statId: string;
  /** 詞綴的數值（保留正負號）；兩個數值的詞綴（附加 X 至 Y）取平均，與市集的比對方式相同 */
  value?: number;
  /** 選項型代碼的選項編號（搜尋條件寫成 `value: { option }`） */
  option?: number;
}

/**
 * 同一句話有全域與 `(Local)` 兩個代碼時選哪一個：`true` 優先 Local（武器）、`false` 優先全域、
 * `'defence'` 只有防禦類（護甲、閃避、能量護盾、結界、格擋）優先 Local（防具：攻擊速度、命中這類
 * Local 只存在於武器）
 */
export type LocalPreference = boolean | 'defence';

export interface StatMatchOptions {
  preferLocal: LocalPreference;
  /** 省略時為 explicit */
  domain?: StatDomain;
}

export interface StatMatcher {
  match(line: string, options: StatMatchOptions): StatMatch | undefined;
  /**
   * 同一個代碼後綴在市集上存在的所有網域前綴（例如 `explicit`、`fractured`、`crafted`），
   * 依常用程度排序；代碼不在市集資料裡時回傳空陣列。
   */
  domainsOf?(statId: string): string[];
}

type TradeStatTexts = Readonly<Record<string, string | readonly string[]>>;

type Slot = 'value' | 'negated' | 'literal';

interface Template {
  statId: string;
  /** 句型中每個數字位置：佔位符（取值）或寫死的數字（略過） */
  slots: readonly Slot[];
  local: boolean;
  /** Local 代碼而且是防禦類數值 */
  localDefence: boolean;
  option?: number;
  /** 句型只是多行代碼的其中一行（例如「範圍內天賦…\n通途」帶的 `{1:+d}% to all Elemental Resistances`） */
  fragment?: boolean;
}

const DOMAINS: readonly StatDomain[] = ['explicit', 'implicit', 'enchant', 'crafted'];
const LOCAL_MARKER = '(Local)';
const DEFENCE_TEXT = /\b(?:Armour|Evasion|Energy Shield|Ward|Block)\b/;
const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
/** PoB 的舊寫法或多出來的字 → 目前的市集寫法 */
const LEGACY_REWRITES: readonly (readonly [RegExp, string])[] = [
  // 3.25 起「Nearby」改寫成明確的距離
  [/(Rare or Unique Enemy is) Nearby$/, '$1 within 6 metres'],
  // PoB 在技能名稱後多寫「Skill」，市集的「Grants Level # Enduring Cry」沒有
  [/^(Grants Level \d+ .+) Skill$/, '$1'],
];
/** 佔位符 `{0:d}`、`{0:+d}`、`+{0:d}`、`{0:n}`（n 表示描述檔取負，顯示值是絕對值），或寫死的數字 */
const TEMPLATE_TOKEN = /[+-]?\{\d+:\+?([dn])\}|[+-]?\d+(?:\.\d+)?/g;
/** 市集寫法的佔位符 `#`（前面可能有正負號），或寫死的數字 */
const TRADE_TOKEN = /[+-]?#|[+-]?\d+(?:\.\d+)?/g;
const TRADE_STAT_ID = /^(explicit|implicit|enchant|crafted)\.([^|]+)(?:\|(\d+))?$/;
const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** 詞綴句子的骨架：數字換成 #，忽略大小寫與多餘空白 */
export const modLineSkeleton = (line: string): string => normalize(line.replace(NUMBER, '#'));

/**
 * 英文句型（`{0:d}` 佔位符格式）的骨架，與 modLineSkeleton 的結果可直接比對。
 * 多行句型以字面的 `\n` 分行，視同空白，才對得到頁面上合併起來的多行詞綴。
 */
export const modTemplateSkeleton = (english: string): string =>
  normalize(english.replace(/\\n/g, ' ').replace(TEMPLATE_TOKEN, '#'));

function compileTemplate(english: string): { skeleton: string; slots: Slot[] } {
  const slots: Slot[] = [];
  const skeleton = english.replace(TEMPLATE_TOKEN, (_token, kind: string | undefined) => {
    slots.push(kind === 'd' ? 'value' : kind === 'n' ? 'negated' : 'literal');
    return '#';
  });
  return { skeleton: normalize(skeleton), slots };
}

/** 市集寫法（`+#% to …`）轉成骨架；選項型寫法的數字是寫死的 */
function compileTradeText(text: string): { skeleton: string; slots: Slot[] } {
  const slots: Slot[] = [];
  const skeleton = text.replace(TRADE_TOKEN, (token) => {
    slots.push(token.endsWith('#') ? 'value' : 'literal');
    return '#';
  });
  return { skeleton: normalize(skeleton), slots };
}

function extractValue(line: string, slots: readonly Slot[]): number | undefined {
  const numbers = line.match(NUMBER) ?? [];
  const values = slots.flatMap((slot, index) => {
    if (slot === 'literal') return [];
    const value = Number(numbers[index]);
    return [slot === 'negated' ? -Math.abs(value) : value];
  });
  if (values.length === 0 || values.length > 2 || values.some((value) => !Number.isFinite(value))) {
    return undefined;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

const tradeText = (texts: TradeStatTexts, statId: string): string => {
  const text = texts[statId];
  return typeof text === 'string' ? text : (text?.[0] ?? '');
};

type TemplateIndex = Map<string, Template[]>;

const addTemplate = (index: TemplateIndex, skeleton: string, template: Template) => {
  index.set(skeleton, [...(index.get(skeleton) ?? []), template]);
};

const isNegated = (template: Template): boolean => template.slots.includes('negated');

/**
 * 同一個骨架有多個候選時，先依 Local 偏好分組，再在同一組裡排掉取負（`{0:n}`）的句型：
 * 例如舊的「減少魔力保留」（1269219558）取負後也寫成「increased Mana Reservation Efficiency」，
 * 但市集只以現行代碼（4237190083）的正值建立索引。組裡只剩取負的句型時才用它
 * （能力值需求這類本來就是負值的詞綴）。Local 偏好優先，避免取負過濾把詞綴換到另一個網域。
 */
function choose(all: readonly Template[] | undefined, preferLocal: LocalPreference) {
  if (!all?.length) return undefined;
  const preferred =
    preferLocal === 'defence'
      ? [all.filter((template) => template.localDefence), all.filter((template) => !template.local)]
      : [all.filter((template) => template.local === preferLocal)];
  const found = preferred.find((candidates) => candidates.length > 0) ?? all;
  // 單獨一行的物品文字對的是單行代碼；多行代碼的片段只在沒有別的候選時才用
  const whole = found.filter((template) => !template.fragment);
  const group = whole.length > 0 ? whole : found;
  return group.find((template) => !isNegated(template)) ?? group[0];
}

const localFlags = (text: string): Pick<Template, 'local' | 'localDefence'> => {
  const local = text.includes(LOCAL_MARKER);
  return { local, localDefence: local && DEFENCE_TEXT.test(text) };
};

/** 英文句型：en 分片的英文模板，或 [英文, 譯文] 句型對（只用英文） */
export type EnglishModLines = Readonly<
  Record<string, ReadonlyArray<string | ModLinePairs[number]>>
>;

export function createStatMatcher(data: {
  modLines: EnglishModLines;
  tradeStats: TradeStatTexts;
  /**
   * 骨架忽略所有空白：中文句型與物品文字在數字旁不一定有空格（`{0:+d}最大生命` 對上 `+117 最大生命`），
   * 只用在中文這類不靠空白分詞的語系
   */
  ignoreSpaces?: boolean;
}): StatMatcher {
  const keyOf = data.ignoreSpaces
    ? (skeleton: string) => skeleton.replace(/ /g, '')
    : (skeleton: string) => skeleton;
  const fromModLines = new Map<StatDomain, TemplateIndex>(DOMAINS.map((d) => [d, new Map()]));
  const fromTradeText = new Map<StatDomain, TemplateIndex>(DOMAINS.map((d) => [d, new Map()]));

  for (const [hash, pairs] of Object.entries(data.modLines)) {
    if (!Array.isArray(pairs)) continue;
    for (const domain of DOMAINS) {
      const statId = `${domain}.stat_${hash}`;
      if (!Object.hasOwn(data.tradeStats, statId)) continue;
      for (const entry of pairs) {
        const english = typeof entry === 'string' ? entry : entry[0];
        // 多行詞綴在 PoB 的物品文字裡是分開的兩行，無法以單行比對
        if (typeof english !== 'string' || english.includes('\\n')) continue;
        const { skeleton, slots } = compileTemplate(english);
        const text = tradeText(data.tradeStats, statId);
        addTemplate(fromModLines.get(domain)!, keyOf(skeleton), {
          statId,
          slots,
          ...localFlags(text),
          ...(text.includes('\n') ? { fragment: true } : {}),
        });
      }
    }
  }

  for (const key of Object.keys(data.tradeStats)) {
    const parsed = TRADE_STAT_ID.exec(key);
    const text = tradeText(data.tradeStats, key);
    if (!parsed || !text || text.includes('\n')) continue;
    const [, domain, name, option] = parsed as unknown as [string, StatDomain, string, string?];
    const { skeleton, slots } = compileTradeText(text.replace(LOCAL_MARKER, ''));
    addTemplate(fromTradeText.get(domain)!, keyOf(skeleton), {
      statId: `${domain}.${name}`,
      slots,
      ...localFlags(text),
      ...(option !== undefined ? { option: Number(option) } : {}),
    });
  }

  const domainIndex = buildStatDomainIndex(Object.keys(data.tradeStats));

  const matchLine = (
    line: string,
    { preferLocal, domain = 'explicit' }: StatMatchOptions,
  ): StatMatch | undefined => {
    const skeleton = keyOf(modLineSkeleton(line));
    const chosen =
      choose(fromModLines.get(domain)?.get(skeleton), preferLocal) ??
      choose(
        // 選項型寫法的數字寫死，要整句相同才算
        fromTradeText
          .get(domain)
          ?.get(skeleton)
          ?.filter(
            (template) =>
              template.option === undefined ||
              normalize(tradeText(data.tradeStats, `${template.statId}|${template.option}`)) ===
                normalize(line),
          ),
        preferLocal,
      );
    if (!chosen) return undefined;
    if (chosen.option !== undefined) return { statId: chosen.statId, option: chosen.option };
    const value = extractValue(line, chosen.slots);
    return { statId: chosen.statId, ...(value !== undefined ? { value } : {}) };
  };

  return {
    domainsOf: (statId) => statDomainsOf(domainIndex, statId),
    match(line, options) {
      const direct = matchLine(line, options);
      if (direct) return direct;
      // PoB 存的是物品建立當時的文字，對不到時改成目前的市集寫法再試
      for (const [pattern, replacement] of LEGACY_REWRITES) {
        if (!pattern.test(line)) continue;
        const rewritten = matchLine(line.replace(pattern, replacement), options);
        if (rewritten) return rewritten;
      }
      return undefined;
    },
  };
}

export async function loadStatMatcher(
  loadJson: (path: string) => Promise<unknown>,
  version: PoeVersion,
  /** 物品文字的語系：省略或 `en` 比對英文；其他語系以該語系的遊戲句型比對（台服、騰訊服的物品文字） */
  locale = 'en',
): Promise<StatMatcher> {
  // 代碼清單與 Local 標記一律取國際服英文 trade-stats；句型才依語系切換
  const [lines, tradeStats] = await Promise.all([
    locale === 'en'
      ? loadEnglishLines(loadJson, 'mod-lines', version)
      : loadPairedLineShard(loadJson, 'mod-lines', version, locale).then(({ lines: pairs }) =>
          Object.fromEntries(
            Object.entries(pairs).map(([hash, entries]) => [
              hash,
              entries.map(([, localized]) => localized),
            ]),
          ),
        ),
    loadJson(getLocaleTradeStatsAssetPath(version, 'en')),
  ]);
  const stats =
    typeof tradeStats === 'object' && tradeStats !== null
      ? (tradeStats as { stats?: unknown }).stats
      : 0;
  if (typeof stats !== 'object' || stats === null) {
    throw new Error('trade-stats.json 格式錯誤');
  }
  return createStatMatcher({
    modLines: lines,
    tradeStats: stats as TradeStatTexts,
    ignoreSpaces: locale.startsWith('zh'),
  });
}
