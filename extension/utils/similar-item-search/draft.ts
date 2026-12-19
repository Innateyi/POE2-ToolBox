/**
 * 從官方 `/fetch` 物品推導 Similar Search Draft。
 */
import { catalystOfItem, createCatalystTagLookup, isCatalystJewellery } from './catalyst';
import { setPropertiesOff } from './edit';
import { categoryOfTradeItem } from './category';
import { isArmourDefenceLocal, isWeaponDamageLocal, localModKind } from './local-item';
import { deriveArmourProperties, deriveWeaponProperties } from './properties';
import { deriveDraftStats } from './stats';
import {
  DEFAULT_SIMILAR_TOLERANCE,
  WEAPON_MODES,
  type DraftProperty,
  type DraftStat,
  type PropertyId,
  type SimilarSearchContext,
  type SimilarSearchDraft,
} from './types';

const RARE_FRAME_TYPE = 2;
const INSTANT_BUYOUT = 'securable';
const WEAPON_PREFIX = 'weapon.';
const ARMOUR_PREFIX = 'armour.';

const isRare = (item: Record<string, unknown>): boolean =>
  item.rarity === 'Rare' || (item.rarity === undefined && item.frameType === RARE_FRAME_TYPE);

/** 稀有、已鑑定、類別是武器／防具／飾品／珠寶的物品才能找相似 */
export function isSimilarSearchEligible(
  item: unknown,
  version: SimilarSearchContext['version'],
): boolean {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
  const record = item as Record<string, unknown>;
  return (
    isRare(record) && record.identified !== false && Boolean(categoryOfTradeItem(record, version))
  );
}

const DAMAGE_PROPERTIES: readonly PropertyId[] = WEAPON_MODES;

/**
 * 已經反映在屬性數值裡的局部詞綴預設不帶入，避免同一份數值在相似度與放寬條件裡算兩次：
 * 武器有 DPS／單次傷害可比時的局部增傷、平加傷害與攻速（暴擊照常），
 * 以及防具有對應防禦屬性時的局部平加／增幅護甲、閃避、能量護盾、結界。
 * 標上 `coveredByProperty`，不比較屬性（`setPropertiesOff`）時恢復成參考。
 */
function withoutPropertyLocals(
  stats: DraftStat[],
  category: string,
  properties: readonly DraftProperty[],
): DraftStat[] {
  const ids = new Set(properties.map((property) => property.id));
  const hasDamageProperty = DAMAGE_PROPERTIES.some((id) => ids.has(id));
  const covered = (key: string): boolean =>
    (hasDamageProperty && isWeaponDamageLocal(category, key)) ||
    isArmourDefenceLocal(category, key, ids);
  return stats.map((stat) =>
    stat.role === 'reference' && covered(stat.key)
      ? { ...stat, role: 'ignored', coveredByProperty: true }
      : stat,
  );
}

const DEFENCE_PROPERTIES: readonly PropertyId[] = ['ar', 'ev', 'es', 'ward'];

/** 偏好不比較：武器 `weaponMode: 'none'`、防具 `compareDefences: false` */
function prefersPropertiesOff(context: SimilarSearchContext, isWeapon: boolean): boolean {
  return isWeapon ? context.weaponMode === 'none' : context.compareDefences === false;
}

/**
 * 物品上有沒有會影響該組屬性的局部詞綴：武器是局部增傷、平加傷害、攻速，
 * 防具是局部平加／增幅的護甲、閃避、能量護盾、結界（不論階級與預設角色）。
 */
function hasRelatedLocalMods(draft: SimilarSearchDraft, isWeapon: boolean): boolean {
  return draft.stats.some((stat) =>
    isWeapon
      ? isWeaponDamageLocal(draft.category, stat.key)
      : localModKind(draft.category, stat.key) !== undefined,
  );
}

/**
 * 不比較屬性的初始狀態：沒有該組屬性可比，或物品上沒有會影響它的局部詞綴
 * （DPS／防禦全來自基底，物品本來就不是往這方向做的）時預設不比；其餘依偏好。
 * 飾品與珠寶沒有這個切換。
 */
function withInitialPropertiesOff(
  draft: SimilarSearchDraft,
  context: SimilarSearchContext,
): SimilarSearchDraft {
  const isWeapon = draft.category.startsWith(WEAPON_PREFIX);
  if (!isWeapon && !draft.category.startsWith(ARMOUR_PREFIX)) return draft;
  const group = isWeapon ? DAMAGE_PROPERTIES : DEFENCE_PROPERTIES;
  if (!draft.properties.some((property) => group.includes(property.id))) {
    return { ...draft, propertiesOff: true };
  }
  return prefersPropertiesOff(context, isWeapon) || !hasRelatedLocalMods(draft, isWeapon)
    ? setPropertiesOff(draft, true)
    : draft;
}

/** 稀有的武器、防具、飾品與珠寶才產生草稿；其他物品回傳 null */
export function createSimilarSearchDraft(
  item: Record<string, unknown>,
  context: SimilarSearchContext,
): SimilarSearchDraft | null {
  if (!isSimilarSearchEligible(item, context.version)) return null;
  const category = categoryOfTradeItem(item, context.version) as string;
  const catalyst = isCatalystJewellery(context.version, category)
    ? catalystOfItem(item)
    : undefined;
  const catalystTagsOf = catalyst
    ? createCatalystTagLookup(context.modsTiers, category)
    : undefined;
  const tolerance = context.tolerance ?? DEFAULT_SIMILAR_TOLERANCE;
  const weapon = category.startsWith(WEAPON_PREFIX)
    ? deriveWeaponProperties(item, tolerance, context.weaponMode)
    : undefined;
  const properties = weapon
    ? weapon.properties
    : category.startsWith(ARMOUR_PREFIX)
      ? deriveArmourProperties(item, tolerance)
      : [];
  const draft: SimilarSearchDraft = {
    version: context.version,
    category,
    baseType: typeof item.baseType === 'string' ? item.baseType : '',
    scope: context.scope ?? 'category',
    goal: context.goal ?? 'comparable',
    tolerance,
    status: context.status ?? INSTANT_BUYOUT,
    stats: withoutPropertyLocals(
      deriveDraftStats(item, {
        version: context.version,
        tolerance,
        englishStatText: context.englishStatText,
        ...(catalyst ? { catalyst } : {}),
        ...(catalystTagsOf ? { catalystTagsOf } : {}),
      }),
      category,
      properties,
    ),
    ...(weapon ? { weaponMode: weapon.weaponMode } : {}),
    properties,
    ...(catalyst ? { catalyst } : {}),
  };
  return withInitialPropertiesOff(draft, context);
}

/**
 * 兩份草稿的搜尋條件是否相同（供面板判斷「重設條件」）：比較範圍、目標、容許值、比較模式、預算，
 * 以及每條 stat／屬性的角色、門檻與上限；順序不同視為不同
 */
export function draftEquals(left: SimilarSearchDraft, right: SimilarSearchDraft): boolean {
  if (
    left.scope !== right.scope ||
    left.goal !== right.goal ||
    left.tolerance !== right.tolerance ||
    left.weaponMode !== right.weaponMode ||
    left.propertiesOff !== right.propertiesOff ||
    left.budget?.max !== right.budget?.max ||
    left.budget?.currency !== right.budget?.currency ||
    left.stats.length !== right.stats.length ||
    left.properties.length !== right.properties.length
  ) {
    return false;
  }
  const statsEqual = left.stats.every((a, i) => {
    const b = right.stats[i];
    return (
      a.key === b.key &&
      a.role === b.role &&
      a.domain === b.domain &&
      a.threshold === b.threshold &&
      a.limit === b.limit &&
      a.customized === b.customized
    );
  });
  return (
    statsEqual &&
    left.properties.every((a, i) => {
      const b = right.properties[i];
      return (
        a.id === b.id &&
        a.enabled === b.enabled &&
        a.threshold === b.threshold &&
        a.limit === b.limit &&
        a.customized === b.customized
      );
    })
  );
}
