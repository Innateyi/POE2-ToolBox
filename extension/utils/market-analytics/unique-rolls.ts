/**
 * 傳奇詞綴擲值（ADR-0025）：history 回應只有詞綴數值、沒有範圍，所以依 poexd-data 的
 * `uniques.json`（從 Path of Building 匯入的每件傳奇詞綴與範圍）算出數值落在範圍的幾成。
 *
 * PoB 的詞綴是英文原文，例如 `+(80-100) to maximum Life`；把每個範圍都換成最小值、最大值各組一次，
 * 交給英文 stat 比對器得到市集代碼與兩端數值，再和售出物品同一個代碼的數值比較。
 * 只用目前版本的範圍（變體名稱不是 `Pre x.y` 的都算目前，例如 Impresence 的五種元素）；
 * 舊版數值或範圍外的數值不猜。
 */

export interface UniqueModLine {
  readonly text: string;
  readonly template: string;
  readonly ranges: ReadonlyArray<readonly [number, number]>;
  readonly variants?: readonly number[];
  readonly versions?: readonly number[];
}

export interface UniqueEntry {
  readonly name: string;
  readonly base: string;
  readonly variants?: readonly string[];
  readonly versions?: readonly string[];
  readonly implicits: readonly UniqueModLine[];
  readonly explicits: readonly UniqueModLine[];
}

export interface UniquesArtifact {
  readonly patch?: string;
  readonly uniques: readonly UniqueEntry[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isModLine = (value: unknown): value is UniqueModLine =>
  isRecord(value) &&
  typeof value.text === 'string' &&
  typeof value.template === 'string' &&
  Array.isArray(value.ranges);

export function isUniquesArtifact(value: unknown): value is UniquesArtifact {
  if (!isRecord(value) || !Array.isArray(value.uniques)) return false;
  return value.uniques.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.name === 'string' &&
      Array.isArray(entry.implicits) &&
      Array.isArray(entry.explicits) &&
      entry.implicits.every(isModLine) &&
      entry.explicits.every(isModLine),
  );
}

export type UniqueModGroup = 'implicit' | 'explicit';

/** 英文 stat 比對：回傳市集代碼與數值（兩個數值的詞綴取平均），比對不到時回傳 undefined */
export type EnglishStatMatch = (
  text: string,
  group: UniqueModGroup,
) => { readonly statId: string; readonly value?: number } | undefined;

/** 一條傳奇詞綴對到市集代碼後的範圍（數值為比對器的數值，負向詞綴已轉成負數） */
export interface UniqueRollRange {
  /** 市集代碼本體（去掉 `explicit.` 等網域前綴） */
  readonly statKey: string;
  readonly group: UniqueModGroup;
  /** 範圍全部取最小值時的數值 */
  readonly low: number;
  /** 範圍全部取最大值時的數值 */
  readonly high: number;
  /** 目前版本有這條詞綴（沒有變體標記或含非舊版的變體，沒有改版標記或含最後一個改版） */
  readonly current: boolean;
}

export const statKeyOf = (statId: string) => statId.slice(statId.indexOf('.') + 1);

const OPPOSITE: Readonly<Record<string, string>> = {
  increased: 'reduced',
  reduced: 'increased',
  more: 'less',
  less: 'more',
};
const OPPOSITE_WORD = /\b(increased|reduced|more|less)\b/;

/**
 * 把模板的每個 `#` 依序換成數值。範圍跨過 0 的單數值詞綴（`(-10-10)% reduced Charges per use`）
 * 在負的那端改成相反寫法（`10% increased`），否則比對器會把兩端都讀成同一個負數
 */
function fillTemplate(template: string, values: readonly number[]): string | undefined {
  const flip = values.length === 1 && values[0]! < 0 && OPPOSITE_WORD.test(template);
  let index = 0;
  const text = template.replace(/#/g, () => {
    const value = values[index++]!;
    return String(flip ? Math.abs(value) : value);
  });
  if (index !== values.length) return undefined;
  return flip ? text.replace(OPPOSITE_WORD, (word) => OPPOSITE[word]!) : text;
}

/**
 * PoB 的變體有兩種：舊版與同時存在的選項（例如 Impresence 的元素、Mageblood 的 Legacy of ...）。
 * 舊版寫法含前綴 `Pre 3.16.0`／`Pre.3.19.0`、括號或尾段 `Fire (Pre 0.2.1 )`／`... Pre 3.26.0`、
 * 以及純版號 `0.2.0`／`3.19.0`；只有舊版不算目前。
 */
const LEGACY_VARIANT = /^(?:pre[\s.]|\d+\.\d+(?:\.\d+)?[a-z]?$)|\bpre[\s.]+\d/i;
const isLegacyVariant = (name: string | undefined) => !name || LEGACY_VARIANT.test(name.trim());

function isCurrent(line: UniqueModLine, entry: UniqueEntry): boolean {
  const lastVersion = entry.versions?.length ?? 0;
  return (
    (!line.variants ||
      line.variants.some((variant) => !isLegacyVariant(entry.variants?.[variant - 1]))) &&
    (!line.versions || line.versions.includes(lastVersion))
  );
}

/** 一件傳奇（同名可能有多個底座的條目）的所有可比較範圍；固定數值的詞綴不列入 */
export function rollRangesOf(
  entries: readonly UniqueEntry[],
  match: EnglishStatMatch,
): UniqueRollRange[] {
  const ranges: UniqueRollRange[] = [];
  for (const entry of entries) {
    const groups: ReadonlyArray<readonly [UniqueModGroup, readonly UniqueModLine[]]> = [
      ['implicit', entry.implicits],
      ['explicit', entry.explicits],
    ];
    for (const [group, lines] of groups) {
      for (const line of lines) {
        if (!line.ranges.some(([lo, hi]) => lo !== hi)) continue;
        const lowText = fillTemplate(
          line.template,
          line.ranges.map(([lo]) => lo),
        );
        const highText = fillTemplate(
          line.template,
          line.ranges.map(([, hi]) => hi),
        );
        if (!lowText || !highText) continue;
        const low = match(lowText, group);
        const high = match(highText, group);
        if (low?.value === undefined || high?.value === undefined) continue;
        if (low.statId !== high.statId || low.value === high.value) continue;
        ranges.push({
          statKey: statKeyOf(low.statId),
          group,
          low: low.value,
          high: high.value,
          current: isCurrent(line, entry),
        });
      }
    }
  }
  return ranges;
}

/**
 * 一件傳奇在 PoB 記錄的所有固定詞綴（含固定數值與各版本）的市集代碼本體；
 * 腐化傳奇的固定詞綴不在這裡面，就是瓦詞（腐化後多出或換掉的那條）。
 * 只要有一條原本的固定詞綴對不到市集代碼就回傳 undefined：無法判斷，不把原本的詞綴誤標成瓦詞
 */
export function implicitStatKeysOf(
  entries: readonly UniqueEntry[],
  match: EnglishStatMatch,
): ReadonlySet<string> | undefined {
  const keys = new Set<string>();
  for (const entry of entries) {
    for (const line of entry.implicits) {
      const text = fillTemplate(
        line.template,
        line.ranges.map(([lo]) => lo),
      );
      const matched = text === undefined ? undefined : match(text, 'implicit');
      if (!matched) return undefined;
      keys.add(statKeyOf(matched.statId));
    }
  }
  return keys;
}

/** 浮點與四捨五入的容許誤差（數值在範圍外這麼一點點仍算在範圍內） */
const EPSILON = 1e-6;

/**
 * 數值落在範圍的百分比（0 = 最小值、100 = 最大值，四捨五入成整數）。
 * 只比對目前版本的範圍；範圍外（舊版數值、腐化或其他來源）回傳 undefined。
 */
export function rollPercent(
  ranges: readonly UniqueRollRange[],
  group: UniqueModGroup,
  statId: string,
  value: number,
): number | undefined {
  const key = statKeyOf(statId);
  const candidates = ranges
    .filter((range) => range.current && range.statKey === key && range.group === group)
    .map((range) => ({
      range,
      ratio: (value - range.low) / (range.high - range.low),
    }))
    .filter(({ ratio }) => ratio >= -EPSILON && ratio <= 1 + EPSILON);
  const best = candidates[0];
  if (!best) return undefined;
  return Math.round(Math.min(1, Math.max(0, best.ratio)) * 100);
}

/** 依英文名稱（不分大小寫）找傳奇條目 */
export function indexUniquesByName(
  artifact: UniquesArtifact,
): ReadonlyMap<string, readonly UniqueEntry[]> {
  const byName = new Map<string, UniqueEntry[]>();
  for (const entry of artifact.uniques) {
    const key = entry.name.toLowerCase();
    const list = byName.get(key);
    if (list) list.push(entry);
    else byName.set(key, [entry]);
  }
  return byName;
}
