/**
 * 詞綴選擇器的詞綴標籤目錄（`ImplicitTags`）與同群組互斥（`ModFamily`）純邏輯。
 *
 * - 隱藏純催化劑內部子標籤（`elemental_damage` / `physical_damage` / `chaos_damage`），
 *   避免 UI 出現「元素 + 元素傷害 + 傷害」重複標籤。
 * - 提供標籤分組、未展開列優先排序、同類別互斥分群，以及已選詞綴衝突偵測。
 */
import type { ModGroup } from '@/components/sidebar/types';
import { t, type I18nKey } from '@/utils/i18n';

export type ModTagGroupId = 'element' | 'combat' | 'defence';
export type TagMatchMode = 'all' | 'any';

/** 僅供催化劑計算使用、不在詞綴選擇器 UI 重複顯示的子標籤 */
const CATALYST_ONLY_TAGS = new Set(['elemental_damage', 'physical_damage', 'chaos_damage']);

export interface ModTagGroupSpec {
  id: ModTagGroupId;
  tags: readonly string[];
}

/** 標籤篩選 Popover 的 3 大語意分組 */
export const MOD_TAG_GROUPS: readonly ModTagGroupSpec[] = [
  {
    id: 'element',
    tags: ['fire', 'cold', 'lightning', 'physical', 'chaos', 'elemental', 'damage'],
  },
  {
    id: 'combat',
    tags: [
      'attack',
      'caster',
      'critical',
      'speed',
      'ailment',
      'bleed',
      'poison',
      'minion',
      'gem',
      'aura',
      'curse',
    ],
  },
  {
    id: 'defence',
    tags: [
      'life',
      'mana',
      'defences',
      'armour',
      'evasion',
      'energy_shield',
      'resistance',
      'attribute',
      'drop',
      'charm',
    ],
  },
];

/**
 * 未展開詞綴列的標籤顯示優先序：具體屬性與流派標籤優先，
 * 較泛用的上層標籤（`elemental`、`damage`、`defences`）排在後方。
 */
const DISPLAY_PRIORITY_ORDER: readonly string[] = [
  'fire',
  'cold',
  'lightning',
  'physical',
  'chaos',
  'attack',
  'caster',
  'minion',
  'gem',
  'life',
  'mana',
  'resistance',
  'speed',
  'critical',
  'attribute',
  'armour',
  'evasion',
  'energy_shield',
  'ailment',
  'bleed',
  'poison',
  'aura',
  'curse',
  'charm',
  'drop',
  'defences',
  'elemental',
  'damage',
];

const DISPLAY_PRIORITY_INDEX = new Map(DISPLAY_PRIORITY_ORDER.map((tag, index) => [tag, index]));

export type ModTagTone =
  | 'fire'
  | 'cold'
  | 'lightning'
  | 'chaos'
  | 'physical'
  | 'elemental'
  | 'life'
  | 'mana'
  | 'defences'
  | 'caster'
  | 'attack'
  | 'speed'
  | 'critical'
  | 'minion'
  | 'gem';

/** PoE 詞綴標籤語意文字色鍵（實際色彩由 assets/main.css 的 --pxd-mod-tag-* 依深淺主題定義） */
const MOD_TAG_TONES: Readonly<Record<string, ModTagTone>> = {
  fire: 'fire',
  cold: 'cold',
  lightning: 'lightning',
  chaos: 'chaos',
  poison: 'chaos',
  physical: 'physical',
  bleed: 'physical',
  elemental: 'elemental',
  life: 'life',
  mana: 'mana',
  defences: 'defences',
  armour: 'defences',
  evasion: 'defences',
  energy_shield: 'defences',
  caster: 'caster',
  curse: 'caster',
  attack: 'attack',
  speed: 'speed',
  critical: 'critical',
  minion: 'minion',
  aura: 'minion',
  gem: 'gem',
};

/** 判斷是否為詞綴選擇器 UI 顯示用的詞綴標籤 */
export function isDisplayModTag(tag: string): boolean {
  return Boolean(tag) && !CATALYST_ONLY_TAGS.has(tag);
}

/** 過濾掉催化劑內部子標籤，並依顯示優先序去重排序 */
export function orderDisplayModTags(tags: readonly string[] | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  const unique = Array.from(new Set(tags.filter(isDisplayModTag)));
  return unique.sort((a, b) => {
    const ai = DISPLAY_PRIORITY_INDEX.get(a) ?? 999;
    const bi = DISPLAY_PRIORITY_INDEX.get(b) ?? 999;
    return ai - bi || a.localeCompare(b);
  });
}

/** 取得詞綴標籤的語意色鍵（交由 CSS `[data-mod-tag-tone]` 套用主題文字色） */
export function getModTagTone(tag: string): ModTagTone | undefined {
  return MOD_TAG_TONES[tag];
}

/** 取得詞綴標籤的本地化顯示文字 */
export function getModTagLabel(tag: string): string {
  const key = `modTag.${tag}` as I18nKey;
  return t(key);
}

/** 統一處理標籤點擊：Alt+左鍵切換排除，一般左鍵切換包含（或取消排除） */
export function dispatchModTagClick(
  event: MouseEvent,
  tag: string,
  onInclude: (tag: string) => void,
  onExclude: (tag: string) => void,
): void {
  if (event.altKey) {
    onExclude(tag);
    return;
  }
  onInclude(tag);
}

/** 產生該詞綴實際命中的標籤鍵值，供 v-memo 與標籤寬度重測範圍化使用 */
export function formatMatchedModTagsKey(
  tags: readonly string[] | undefined,
  activeSet: ReadonlySet<string>,
): string {
  if (activeSet.size === 0 || !tags?.length) return '';
  let key = '';
  for (const tag of tags) {
    if (activeSet.has(tag)) {
      key = key ? `${key},${tag}` : tag;
    }
  }
  return key;
}

/** 判斷詞綴是否符合已選（包含／排除）標籤條件 */
export function modMatchesSelectedTags(
  mod: Pick<ModGroup, 'tags'>,
  selectedTags: readonly string[],
  mode: TagMatchMode,
  excludedTags: readonly string[] = [],
): boolean {
  const modTags = mod.tags;
  if (excludedTags.length > 0 && modTags && modTags.length > 0) {
    if (excludedTags.some((tag) => modTags.includes(tag))) return false;
  }
  if (selectedTags.length === 0) return true;
  if (!modTags || modTags.length === 0) return false;
  if (mode === 'any') {
    return selectedTags.some((tag) => modTags.includes(tag));
  }
  return selectedTags.every((tag) => modTags.includes(tag));
}

export interface AvailableModTagOption {
  tag: string;
  count: number;
}

export interface AvailableModTagGroup {
  id: ModTagGroupId;
  options: AvailableModTagOption[];
}

export interface CollectAvailableModTagGroupsOptions {
  /** 已套用關鍵字、物等與前／後綴篩選後的詞綴清單（未提供時以 universeMods 計算） */
  filteredMods?: readonly Pick<ModGroup, 'tags'>[];
  selectedTags?: readonly string[];
  excludedTags?: readonly string[];
  tagMatchMode?: TagMatchMode;
}

/**
 * 統計目前物品類別的可用顯示標籤與動態筆數：
 * - 標籤清單由 `universeMods`（加上已選／已排除標籤）決定，篩選變動時按鈕位置保持穩定；
 * - 筆數隨目前篩選即時變動：
 *   - `all`（全部符合）：統計已套用全部篩選（含已選與已排除標籤）後，再疊加該標籤的剩餘筆數；
 *   - `any`（任一符合）：統計套用非標籤條件與已排除標籤後，該標籤可命中的筆數；
 *   - 已排除的標籤計數固定為 0。
 */
export function collectAvailableModTagGroups(
  universeMods: readonly Pick<ModGroup, 'tags'>[],
  options: CollectAvailableModTagGroupsOptions = {},
): AvailableModTagGroup[] {
  const selectedTags = options.selectedTags ?? [];
  const excludedTags = options.excludedTags ?? [];
  const mode = options.tagMatchMode ?? 'all';
  const excludedSet = new Set(excludedTags);

  const presentTags = new Set<string>();
  for (const mod of universeMods) {
    if (!mod.tags) continue;
    for (const tag of mod.tags) {
      if (isDisplayModTag(tag)) presentTags.add(tag);
    }
  }
  for (const tag of selectedTags) {
    if (isDisplayModTag(tag)) presentTags.add(tag);
  }
  for (const tag of excludedTags) {
    if (isDisplayModTag(tag)) presentTags.add(tag);
  }

  const sourceMods = options.filteredMods ?? universeMods;
  const countPool = sourceMods.filter((mod) => {
    if (excludedTags.length > 0 && mod.tags?.some((t) => excludedSet.has(t))) {
      return false;
    }
    if (mode === 'all' && selectedTags.length > 0) {
      if (!mod.tags || mod.tags.length === 0) return false;
      return selectedTags.every((t) => mod.tags!.includes(t));
    }
    return true;
  });

  const counts = new Map<string, number>();
  for (const mod of countPool) {
    if (!mod.tags) continue;
    const seen = new Set<string>();
    for (const tag of mod.tags) {
      if (!isDisplayModTag(tag) || seen.has(tag)) continue;
      seen.add(tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  const groups: AvailableModTagGroup[] = [];
  for (const spec of MOD_TAG_GROUPS) {
    const optionsList: AvailableModTagOption[] = [];
    for (const tag of spec.tags) {
      if (!presentTags.has(tag)) continue;
      optionsList.push({
        tag,
        count: excludedSet.has(tag) ? 0 : (counts.get(tag) ?? 0),
      });
    }
    if (optionsList.length > 0) {
      groups.push({ id: spec.id, options: optionsList });
    }
  }
  return groups;
}
