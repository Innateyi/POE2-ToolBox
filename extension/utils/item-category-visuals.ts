/**
 * 物品類別選擇器的視覺與雙欄排版輔助：
 * - 為防具屬性、珠寶顏色、藥劑類型等子選項提供語意字色（PoE 紅力／綠敏／藍智／琥珀保護／紫召喚）。
 * - 將分組依估算視覺高度平衡分配到左右雙欄，縮短長清單捲動距離。
 */

export type CategoryTextTone =
  | 'str'
  | 'dex'
  | 'int'
  | 'ward'
  | 'minion'
  | 'prismatic'
  | 'utility'
  | 'hybrid';

export interface CategoryLabelSegment {
  readonly text: string;
  readonly tone?: CategoryTextTone;
}

const TONE_CLASSES: Readonly<Record<CategoryTextTone, string>> = {
  str: 'pxd-category-tone-str',
  dex: 'pxd-category-tone-dex',
  int: 'pxd-category-tone-int',
  ward: 'pxd-category-tone-ward',
  minion: 'pxd-category-tone-minion',
  prismatic: 'pxd-category-tone-prismatic',
  utility: 'pxd-category-tone-utility',
  hybrid: 'pxd-category-tone-hybrid',
};

export function getCategoryToneClass(tone: CategoryTextTone): string {
  return TONE_CLASSES[tone];
}

const EXACT_SUB_TONES: Readonly<Record<string, readonly CategoryTextTone[]>> = {
  // PoE 1 珠寶
  crimson_jewel: ['str'],
  viridian_jewel: ['dex'],
  cobalt_jewel: ['int'],
  prismatic_jewel: ['prismatic'],
  // PoE 2 珠寶
  ruby: ['str'],
  emerald: ['dex'],
  sapphire: ['int'],
  diamond: ['prismatic'],
  time_lost_ruby: ['str'],
  time_lost_emerald: ['dex'],
  time_lost_sapphire: ['int'],
  time_lost_diamond: ['prismatic'],
  // 藥劑
  'life-flask': ['str'],
  'mana-flask': ['int'],
  'hybrid-flask': ['hybrid'],
  'utility-flask': ['utility'],
  'iron-flask': ['ward'],
};

/**
 * 依子類別鍵回傳語意字色序列（PoE 紅力／綠敏／藍智／琥珀保護／紫召喚）。
 */
export function getCategoryColorTones(key: string): readonly CategoryTextTone[] {
  const exact = EXACT_SUB_TONES[key];
  if (exact) return exact;

  if (key.endsWith('_str_dex_int')) return ['str', 'dex', 'int'];
  if (key.endsWith('_str_dex')) return ['str', 'dex'];
  if (key.endsWith('_str_int')) return ['str', 'int'];
  if (key.endsWith('_dex_int')) return ['dex', 'int'];
  if (key.endsWith('_str')) return ['str'];
  if (key.endsWith('_dex')) return ['dex'];
  if (key.endsWith('_int')) return ['int'];
  if (key.endsWith('_ward')) return ['ward'];
  if (key.endsWith('_minion')) return ['minion'];

  return [];
}

/**
 * 將子類別按鈕標籤拆成帶語意字色的文字片段：
 * - 單色直接整段上色（含三相／複合漸層）。
 * - 雙／三屬性（如「力敏」、「力敏智」、「S/D」、「S/D/I」）依分隔符或單字拆分各自上色，保留中性斜線。
 */
export function getCategoryLabelSegments(
  key: string,
  label: string,
): readonly CategoryLabelSegment[] {
  const tones = getCategoryColorTones(key);
  if (tones.length === 0) return [{ text: label }];
  if (tones.length === 1) return [{ text: label, tone: tones[0] }];

  const slashParts = label.split(/([/／])/);
  if (slashParts.length > 1 && (slashParts.length + 1) / 2 === tones.length) {
    return slashParts.map((part, idx) =>
      idx % 2 === 0 ? { text: part, tone: tones[idx / 2] } : { text: part },
    );
  }

  const chars = Array.from(label);
  if (chars.length === tones.length) {
    return chars.map((ch, idx) => ({ text: ch, tone: tones[idx] }));
  }

  return [{ text: label }];
}

export interface GroupLayoutMeasurable {
  rows?: readonly unknown[];
  singleOptions?: readonly unknown[];
}

function estimateGroupVisualWeight(group: GroupLayoutMeasurable): number {
  const rowCount = group.rows?.length ?? 0;
  const singleCount = group.singleOptions?.length ?? 0;
  const singleRows = singleCount > 0 ? Math.ceil(singleCount / 3) : 0;
  return 1.2 + rowCount * 1.35 + singleRows * 1.1;
}

/**
 * 將物品類別分組依視覺高度權重平衡分配到左右兩欄，維持原本大致閱讀順序並最大化一屏可見度。
 */
export function splitTypeGroupsIntoColumns<T extends GroupLayoutMeasurable>(
  groups: readonly T[],
): [T[], T[]] {
  const left: T[] = [];
  const right: T[] = [];
  let leftWeight = 0;
  let rightWeight = 0;

  for (const group of groups) {
    const weight = estimateGroupVisualWeight(group);
    if (leftWeight <= rightWeight) {
      left.push(group);
      leftWeight += weight;
    } else {
      right.push(group);
      rightWeight += weight;
    }
  }

  return [left, right];
}
