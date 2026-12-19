/**
 * Match Tier 4（ADR-0024）：把全 ASCII 的查詢當成拼音或大千鍵盤上的注音按鍵，
 * 比對選項文字中一段連續的中文字。注音由拼音推導，所以只需要一張「字 → 拼音讀音」對照表。
 */

/** poexd-data 產出的對照表：每個字的所有讀音，不帶聲調、`ü` 寫成 `v` */
export interface PinyinTable {
  readonly readings: Readonly<Record<string, readonly string[]>>;
}

export const PINYIN_TABLE_SCHEMA_VERSION = 1;

const PINYIN_SYLLABLE = /^[a-z]+$/;

/** 驗證對照表格式；版本不符或格式錯誤時回傳 null（第 4 級停用） */
export function parsePinyinTable(data: unknown): PinyinTable | null {
  if (typeof data !== 'object' || data === null) return null;
  const { schemaVersion, readings } = data as { schemaVersion?: unknown; readings?: unknown };
  if (schemaVersion !== PINYIN_TABLE_SCHEMA_VERSION) return null;
  if (typeof readings !== 'object' || readings === null || Array.isArray(readings)) return null;
  const valid = Object.values(readings).every(
    (list) =>
      Array.isArray(list) &&
      list.every((syllable) => typeof syllable === 'string' && PINYIN_SYLLABLE.test(syllable)),
  );
  return valid ? { readings: readings as PinyinTable['readings'] } : null;
}

/** 對照表轉回 poexd-data 的 JSON 格式（送到主世界時使用，主世界再以 parsePinyinTable 驗證） */
export function serializePinyinTable(table: PinyinTable): string {
  return JSON.stringify({ schemaVersion: PINYIN_TABLE_SCHEMA_VERSION, readings: table.readings });
}

const INITIALS: Readonly<Record<string, string>> = {
  b: 'ㄅ',
  p: 'ㄆ',
  m: 'ㄇ',
  f: 'ㄈ',
  d: 'ㄉ',
  t: 'ㄊ',
  n: 'ㄋ',
  l: 'ㄌ',
  g: 'ㄍ',
  k: 'ㄎ',
  h: 'ㄏ',
  j: 'ㄐ',
  q: 'ㄑ',
  x: 'ㄒ',
  zh: 'ㄓ',
  ch: 'ㄔ',
  sh: 'ㄕ',
  r: 'ㄖ',
  z: 'ㄗ',
  c: 'ㄘ',
  s: 'ㄙ',
};

const MEDIALS: Readonly<Record<string, string>> = { i: 'ㄧ', u: 'ㄨ', v: 'ㄩ' };

const RHYMES: Readonly<Record<string, string>> = {
  a: 'ㄚ',
  o: 'ㄛ',
  e: 'ㄜ',
  ai: 'ㄞ',
  ei: 'ㄟ',
  ao: 'ㄠ',
  ou: 'ㄡ',
  an: 'ㄢ',
  en: 'ㄣ',
  ang: 'ㄤ',
  eng: 'ㄥ',
  er: 'ㄦ',
  n: 'ㄣ',
  ng: 'ㄥ',
};

/** 標準（大千）注音鍵盤 */
const DAQIAN_KEYS: Readonly<Record<string, string>> = {
  ㄅ: '1',
  ㄆ: 'q',
  ㄇ: 'a',
  ㄈ: 'z',
  ㄉ: '2',
  ㄊ: 'w',
  ㄋ: 's',
  ㄌ: 'x',
  ㄍ: 'e',
  ㄎ: 'd',
  ㄏ: 'c',
  ㄐ: 'r',
  ㄑ: 'f',
  ㄒ: 'v',
  ㄓ: '5',
  ㄔ: 't',
  ㄕ: 'g',
  ㄖ: 'b',
  ㄗ: 'y',
  ㄘ: 'h',
  ㄙ: 'n',
  ㄧ: 'u',
  ㄨ: 'j',
  ㄩ: 'm',
  ㄚ: '8',
  ㄛ: 'i',
  ㄜ: 'k',
  ㄝ: ',',
  ㄞ: '9',
  ㄟ: 'o',
  ㄠ: 'l',
  ㄡ: '.',
  ㄢ: '0',
  ㄣ: 'p',
  ㄤ: ';',
  ㄥ: '/',
  ㄦ: '-',
};

/** 二、三、四聲與輕聲；一聲的空白在比對前已移除 */
const TONE_KEYS = ['6', '3', '4', '7'] as const;

const BARE_INITIAL_SYLLABLES = new Set(['zhi', 'chi', 'shi', 'ri', 'zi', 'ci', 'si']);

const twoLetterInitialOf = (syllable: string) =>
  ['zh', 'ch', 'sh'].find((pair) => syllable.startsWith(pair));

/** 把拼音韻母還原成完整形式：`ju` → `jv`、`iu` → `iou`、`ui` → `uei`、`un` → `uen` */
function expandFinal(initial: string, final: string): string {
  if ('jqx'.includes(initial) && final.startsWith('u')) return `v${final.slice(1)}`;
  const contracted: Readonly<Record<string, string>> = { iu: 'iou', ui: 'uei', un: 'uen' };
  return contracted[final] ?? final;
}

/** 把 `y`／`w` 開頭的拼寫還原成介音形式，例如 `you` → `iou`、`yuan` → `van`、`wei` → `uei` */
function expandSemivowel(syllable: string): string {
  if (syllable.startsWith('yu')) return `v${syllable.slice(2)}`;
  if (syllable.startsWith('yi')) return syllable.slice(1);
  if (syllable.startsWith('y')) return `i${syllable.slice(1)}`;
  if (syllable.startsWith('wu')) return syllable.slice(1);
  if (syllable.startsWith('w')) return `u${syllable.slice(1)}`;
  return syllable;
}

function finalToZhuyin(final: string): string | null {
  if (final === 'ong') return 'ㄨㄥ';
  if (final === 'iong') return 'ㄩㄥ';
  const medial = MEDIALS[final[0]];
  if (!medial) return RHYMES[final] ?? null;
  const rest = final.slice(1);
  if (!rest) return medial;
  // 有介音時 `e` 是 ㄝ（ie、ve）
  const rhyme = rest === 'e' ? 'ㄝ' : RHYMES[rest];
  return rhyme ? medial + rhyme : null;
}

/** 不帶聲調的拼音音節轉注音；無法轉換的讀音（如感嘆詞 `hm`）回傳 null */
function pinyinToZhuyin(syllable: string): string | null {
  if (syllable === 'er') return 'ㄦ';
  const initial = twoLetterInitialOf(syllable) ?? syllable[0];
  if (BARE_INITIAL_SYLLABLES.has(syllable)) return INITIALS[initial] ?? null;
  const zhuyinInitial = INITIALS[initial];
  const rawFinal = zhuyinInitial ? syllable.slice(initial.length) : expandSemivowel(syllable);
  if (!rawFinal) return null;
  const zhuyinFinal = finalToZhuyin(expandFinal(initial, rawFinal));
  return zhuyinFinal === null ? null : (zhuyinInitial ?? '') + zhuyinFinal;
}

const toDaqianKeys = (zhuyin: string) => [...zhuyin].map((symbol) => DAQIAN_KEYS[symbol]).join('');

/** 一個讀音可接受的所有按鍵：拼音全拼／聲母、注音全碼（可帶聲調鍵）／第一個符號 */
function keysForReading(syllable: string): string[] {
  const keys = [syllable, syllable[0]];
  const twoLetterInitial = twoLetterInitialOf(syllable);
  if (twoLetterInitial) keys.push(twoLetterInitial);
  const zhuyin = pinyinToZhuyin(syllable);
  if (zhuyin) {
    const full = toDaqianKeys(zhuyin);
    keys.push(full, full[0], ...TONE_KEYS.map((tone) => full + tone));
  }
  return keys;
}

/** 一個字可接受的所有按鍵，依第一個字元分組；比對時只試開頭對得上的按鍵 */
type CharacterKeys = ReadonlyMap<string, readonly string[]>;

function groupByFirstKey(keys: readonly string[]): CharacterKeys {
  const groups = new Map<string, string[]>();
  for (const key of keys) groups.set(key[0], [...(groups.get(key[0]) ?? []), key]);
  return groups;
}

/** 拼音與大千鍵盤用到的所有按鍵；每個按鍵對應一個位元，用來快速篩掉不可能的起點 */
const KEY_SYMBOLS = 'abcdefghijklmnopqrstuvwxyz0123456789,./;-';

/** 按鍵的位元：[低 32 位元, 高位元]；不是按鍵時兩者皆為 0 */
function keyBit(key: string): readonly [number, number] {
  const position = KEY_SYMBOLS.indexOf(key);
  if (position < 0) return [0, 0];
  return position < 32 ? [(1 << position) >>> 0, 0] : [0, (1 << (position - 32)) >>> 0];
}

/** 選項文字拆成字元後的按鍵資料、各字元開頭按鍵的位元遮罩（每字兩格）與 UTF-16 起點 */
interface CharKeyInfo {
  readonly keys: CharacterKeys;
  readonly maskLow: number;
  readonly maskHigh: number;
}

interface PhoneticText {
  readonly characters: readonly CharacterKeys[];
  readonly firstKeyMasks: Uint32Array;
  readonly offsets: readonly number[];
  /** 全段所有字元的第一鍵位元聯集，用來 O(1) 排除不可能的選項 */
  readonly anyMaskLow: number;
  readonly anyMaskHigh: number;
  /** 第一個／最後一個有讀音的字元索引；-1 表示全句無可比對的中文字 */
  readonly firstActive: number;
  readonly lastActive: number;
  /** 最長連續有讀音字元的長度，搭配 maxKeyLen 快速排除過短片段 */
  readonly maxRun: number;
}

const EMPTY_CHARACTER_KEYS: CharacterKeys = new Map();
const EMPTY_CHAR_INFO: CharKeyInfo = { keys: EMPTY_CHARACTER_KEYS, maskLow: 0, maskHigh: 0 };
const EMPTY_PHONETIC_TEXT: PhoneticText = {
  characters: [],
  firstKeyMasks: new Uint32Array(0),
  offsets: [0],
  anyMaskLow: 0,
  anyMaskHigh: 0,
  firstActive: -1,
  lastActive: -1,
  maxRun: 0,
};

function firstKeyMask(keys: CharacterKeys): readonly [number, number] {
  let low = 0;
  let high = 0;
  for (const first of keys.keys()) {
    const [bitLow, bitHigh] = keyBit(first);
    low |= bitLow;
    high |= bitHigh;
  }
  return [low >>> 0, high >>> 0];
}

/** 依對照表查每個字可接受的按鍵並比對連續中文字；同一份清單反覆比對時沿用快取 */
export interface PhoneticIndex {
  findRun(keys: string, text: string): readonly [number, number] | null;
}

/** 選項文字快取上限；超過時整份清掉重來，避免長時間開著的頁面無限成長 */
const MAX_CACHED_TEXTS = 50_000;

export function createPhoneticIndex(table: PinyinTable): PhoneticIndex {
  const keyCache = new Map<string, CharKeyInfo>();
  const textCache = new Map<string, PhoneticText>();
  const hasAsciiReadings = Object.keys(table.readings).some((ch) => ch.charCodeAt(0) < 128);
  let maxKeyLen = 1;
  let stamps = new Uint32Array(256);
  let stamp = 0;

  const infoOf = (character: string): CharKeyInfo => {
    const cached = keyCache.get(character);
    if (cached) return cached;
    const readings = Object.prototype.hasOwnProperty.call(table.readings, character)
      ? table.readings[character]
      : undefined;
    if (!readings || readings.length === 0) {
      keyCache.set(character, EMPTY_CHAR_INFO);
      return EMPTY_CHAR_INFO;
    }
    const keys = [...new Set(readings.flatMap(keysForReading))];
    for (const key of keys) {
      if (key.length > maxKeyLen) maxKeyLen = key.length;
    }
    const grouped = groupByFirstKey(keys);
    const [maskLow, maskHigh] = firstKeyMask(grouped);
    const entry: CharKeyInfo = { keys: grouped, maskLow, maskHigh };
    keyCache.set(character, entry);
    return entry;
  };

  const textOf = (text: string): PhoneticText => {
    const cached = textCache.get(text);
    if (cached) return cached;
    if (textCache.size >= MAX_CACHED_TEXTS) textCache.clear();
    const charInfos: CharKeyInfo[] = [];
    const offsets: number[] = [0];
    let anyMaskLow = 0;
    let anyMaskHigh = 0;
    let firstActive = -1;
    let lastActive = -1;
    let run = 0;
    let maxRun = 0;
    for (let i = 0, pos = 0; i < text.length; pos += 1) {
      const code = text.charCodeAt(i);
      let step = 1;
      let info: CharKeyInfo;
      if (code < 128 && !hasAsciiReadings) {
        info = EMPTY_CHAR_INFO;
      } else {
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
          const next = text.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) step = 2;
        }
        info = infoOf(text.slice(i, i + step));
      }
      i += step;
      offsets.push(i);
      charInfos.push(info);
      if (info.maskLow !== 0 || info.maskHigh !== 0) {
        anyMaskLow |= info.maskLow;
        anyMaskHigh |= info.maskHigh;
        if (firstActive === -1) firstActive = pos;
        lastActive = pos;
        run += 1;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    if (firstActive === -1) {
      textCache.set(text, EMPTY_PHONETIC_TEXT);
      return EMPTY_PHONETIC_TEXT;
    }
    const len = charInfos.length;
    const characters = new Array<CharacterKeys>(len);
    const firstKeyMasks = new Uint32Array(len * 2);
    for (let pos = 0; pos < len; pos += 1) {
      const info = charInfos[pos];
      characters[pos] = info.keys;
      firstKeyMasks[pos * 2] = info.maskLow;
      firstKeyMasks[pos * 2 + 1] = info.maskHigh;
    }
    const phoneticText: PhoneticText = {
      characters,
      firstKeyMasks,
      offsets,
      anyMaskLow: anyMaskLow >>> 0,
      anyMaskHigh: anyMaskHigh >>> 0,
      firstActive,
      lastActive,
      maxRun,
    };
    textCache.set(text, phoneticText);
    return phoneticText;
  };

  const nextStamp = (needed: number): number => {
    if (stamps.length < needed) {
      let size = stamps.length || 256;
      while (size < needed) size *= 2;
      stamps = new Uint32Array(size);
      stamp = 0;
    }
    stamp += 1;
    if (stamp === 0xffffffff) {
      stamps.fill(0);
      stamp = 1;
    }
    return stamp;
  };

  return {
    findRun(keys, text) {
      const [bitLow, bitHigh] = keyBit(keys[0]);
      if (bitLow === 0 && bitHigh === 0) return null;
      const {
        characters,
        firstKeyMasks,
        offsets,
        anyMaskLow,
        anyMaskHigh,
        firstActive,
        lastActive,
        maxRun,
      } = textOf(text);
      if (firstActive === -1) return null;
      if ((anyMaskLow & bitLow) === 0 && (anyMaskHigh & bitHigh) === 0) return null;
      if (maxRun * maxKeyLen < keys.length) return null;

      const stride = characters.length + 1;
      const activeStamp = nextStamp((keys.length + 1) * stride);

      const consume = (keyPos: number, charIndex: number): number | null => {
        if (keyPos === keys.length) return charIndex;
        if (charIndex > lastActive) return null;
        const memoKey = keyPos * stride + charIndex;
        if (stamps[memoKey] === activeStamp) return null;
        for (const candidate of characters[charIndex].get(keys[keyPos]) ?? []) {
          if (!keys.startsWith(candidate, keyPos)) continue;
          const end = consume(keyPos + candidate.length, charIndex + 1);
          if (end !== null) return end;
        }
        stamps[memoKey] = activeStamp;
        return null;
      };

      for (let start = firstActive; start <= lastActive; start += 1) {
        const canStart =
          (firstKeyMasks[start * 2] & bitLow) !== 0 ||
          (firstKeyMasks[start * 2 + 1] & bitHigh) !== 0;
        if (!canStart) continue;
        const end = consume(0, start);
        if (end !== null) return [offsets[start], offsets[end]];
      }
      return null;
    },
  };
}

const PHONETIC_QUERY = /^[!-~\s]+$/;

/** 能進第 4 級的查詢：全為 ASCII；回傳移除空白後的按鍵，否則 null */
export function phoneticKeysOf(query: string): string | null {
  if (!PHONETIC_QUERY.test(query)) return null;
  const keys = query.replace(/\s+/g, '');
  return keys || null;
}

/**
 * 在文字中找第一段能把按鍵完整用完的連續中文字，回傳 [起點, 終點)。
 * 每個字選一種按鍵，以失敗記憶避免重複嘗試；起點的字對不上第一個按鍵時直接略過。
 */
export function findPhoneticRun(
  index: PhoneticIndex,
  keys: string,
  text: string,
): readonly [number, number] | null {
  return index.findRun(keys, text);
}
