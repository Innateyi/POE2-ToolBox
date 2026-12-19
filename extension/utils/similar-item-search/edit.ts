/**
 * 面板對 Similar Search Draft 的調整；一律回傳新的草稿，不改動傳入的物件。
 */
import { withStatDomain } from '../stat-domain-order';
import { isValidBudget, type SimilarBudget } from './budget';
import { statThresholdFor, thresholdFor } from './threshold';
import {
  SIMILAR_TOLERANCE_BOUNDS,
  WEAPON_MODES,
  type DraftProperty,
  type DraftStat,
  type PropertyId,
  type SimilarSearchDraft,
  type SimilarSearchGoal,
  type SimilarSearchScope,
  type StatDomainChoice,
  type StatRole,
  type WeaponMode,
} from './types';

function updateStat(
  draft: SimilarSearchDraft,
  key: string,
  update: (stat: DraftStat) => DraftStat,
): SimilarSearchDraft {
  if (!draft.stats.some((stat) => stat.key === key)) return draft;
  return { ...draft, stats: draft.stats.map((stat) => (stat.key === key ? update(stat) : stat)) };
}

const clampTolerance = (tolerance: number): number =>
  Math.round(
    Math.min(SIMILAR_TOLERANCE_BOUNDS.max, Math.max(SIMILAR_TOLERANCE_BOUNDS.min, tolerance)),
  );

/** 重算沒被使用者改過的門檻 */
export function setTolerance(draft: SimilarSearchDraft, tolerance: number): SimilarSearchDraft {
  if (!Number.isFinite(tolerance)) return draft;
  const next = clampTolerance(tolerance);
  return {
    ...draft,
    tolerance: next,
    stats: draft.stats.map((stat) =>
      stat.customized || stat.valueless
        ? stat
        : { ...stat, threshold: statThresholdFor(stat.baselineValue ?? stat.value, next) },
    ),
    properties: draft.properties.map((property) =>
      property.customized
        ? property
        : { ...property, threshold: thresholdFor(property.value, next) },
    ),
  };
}

/** 使用者自訂門檻；undefined 表示不設門檻 */
export function setStatThreshold(
  draft: SimilarSearchDraft,
  key: string,
  threshold: number | undefined,
): SimilarSearchDraft {
  if (threshold !== undefined && !Number.isFinite(threshold)) return draft;
  return updateStat(draft, key, ({ threshold: _previous, ...stat }) => ({
    ...stat,
    ...(threshold !== undefined ? { threshold } : {}),
    customized: true,
  }));
}

/** 使用者自訂反方向界線（一般詞綴的上限、負數詞綴的下限）；undefined 表示不設 */
export function setStatLimit(
  draft: SimilarSearchDraft,
  key: string,
  limit: number | undefined,
): SimilarSearchDraft {
  if (limit !== undefined && !Number.isFinite(limit)) return draft;
  return updateStat(draft, key, ({ limit: _previous, ...stat }) => ({
    ...stat,
    ...(limit !== undefined ? { limit } : {}),
    customized: true,
  }));
}

/** 還原單一詞綴的門檻（連同反方向界線），恢復跟隨全域容忍度計算 */
export function resetStatThreshold(draft: SimilarSearchDraft, key: string): SimilarSearchDraft {
  return updateStat(draft, key, ({ threshold: _previous, limit: _limit, ...stat }) => {
    const threshold = stat.valueless
      ? undefined
      : statThresholdFor(stat.baselineValue ?? stat.value, draft.tolerance);
    return {
      ...stat,
      ...(threshold !== undefined ? { threshold } : {}),
      customized: false,
    };
  });
}

export function setStatRole(
  draft: SimilarSearchDraft,
  key: string,
  role: StatRole,
): SimilarSearchDraft {
  return updateStat(draft, key, ({ coveredByProperty: _covered, ...stat }) => ({ ...stat, role }));
}

/** 縮小到單一詞綴型態；只接受這行在物品上出現過的型態 */
export function setStatDomain(
  draft: SimilarSearchDraft,
  key: string,
  domain: StatDomainChoice,
): SimilarSearchDraft {
  const stat = draft.stats.find((candidate) => candidate.key === key);
  if (!stat?.domains?.includes(domain)) return draft;
  const id = domain === 'any' ? stat.key : withStatDomain(stat.key, domain);
  return updateStat(draft, key, (current) => ({ ...current, domain, id }));
}

export function setScope(draft: SimilarSearchDraft, scope: SimilarSearchScope): SimilarSearchDraft {
  return { ...draft, scope };
}

export function setGoal(draft: SimilarSearchDraft, goal: SimilarSearchGoal): SimilarSearchDraft {
  return { ...draft, goal };
}

function updateProperty(
  draft: SimilarSearchDraft,
  id: PropertyId,
  update: (property: DraftProperty) => DraftProperty,
): SimilarSearchDraft {
  if (!draft.properties.some((property) => property.id === id)) return draft;
  return {
    ...draft,
    properties: draft.properties.map((property) =>
      property.id === id ? update(property) : property,
    ),
  };
}

const DAMAGE_PROPERTY_IDS: ReadonlySet<PropertyId> = new Set(WEAPON_MODES);
const DEFENCE_PROPERTY_IDS: ReadonlySet<PropertyId> = new Set(['ar', 'ev', 'es', 'ward']);

/** 「不比較」切換的屬性組：武器是四種傷害屬性，防具是防禦屬性 */
const switchablePropertyIds = (draft: SimilarSearchDraft): ReadonlySet<PropertyId> =>
  draft.weaponMode ? DAMAGE_PROPERTY_IDS : DEFENCE_PROPERTY_IDS;

/**
 * 不比較（`off`）武器傷害或防具防禦屬性：該組屬性全部不勾，已反映在屬性裡的局部詞綴
 * （`coveredByProperty`）恢復成參考；切回比較時武器只勾 `weaponMode`，防具還原切換前勾著的防禦
 * （沒有記錄或當時一項都沒勾時全部勾回），局部詞綴再改回忽略。使用者改過角色的詞綴不受影響；
 * 沒有可切換的屬性時不變。
 */
export function setPropertiesOff(draft: SimilarSearchDraft, off: boolean): SimilarSearchDraft {
  const ids = switchablePropertyIds(draft);
  if (!draft.properties.some((property) => ids.has(property.id))) return draft;
  if (off === Boolean(draft.propertiesOff)) return draft;
  const { propertiesOff: _previous, enabledBeforeOff: remembered, ...rest } = draft;
  const [from, to]: [StatRole, StatRole] = off
    ? ['ignored', 'reference']
    : ['reference', 'ignored'];
  const enabledNow = draft.properties
    .filter((property) => ids.has(property.id) && property.enabled)
    .map((property) => property.id);
  const restore = remembered && remembered.length > 0 ? new Set(remembered) : undefined;
  const enabledWhenOn = (id: PropertyId): boolean =>
    draft.weaponMode ? id === draft.weaponMode : (restore?.has(id) ?? true);
  return {
    ...rest,
    ...(off ? { propertiesOff: true as const } : {}),
    ...(off && !draft.weaponMode && enabledNow.length > 0 ? { enabledBeforeOff: enabledNow } : {}),
    properties: draft.properties.map((property) =>
      ids.has(property.id)
        ? { ...property, enabled: !off && enabledWhenOn(property.id) }
        : property,
    ),
    stats: draft.stats.map((stat) =>
      stat.coveredByProperty && stat.role === from ? { ...stat, role: to } : stat,
    ),
  };
}

/** 換武器比較方式：只開啟該方式的屬性（從不比較切回時一併恢復）；這把武器沒有該數值時不變 */
export function setWeaponMode(draft: SimilarSearchDraft, mode: WeaponMode): SimilarSearchDraft {
  if (!draft.weaponMode || !draft.properties.some((property) => property.id === mode)) return draft;
  const comparing = setPropertiesOff(draft, false);
  return {
    ...comparing,
    weaponMode: mode,
    properties: comparing.properties.map((property) =>
      DAMAGE_PROPERTY_IDS.has(property.id)
        ? { ...property, enabled: property.id === mode }
        : property,
    ),
  };
}

/**
 * 勾選或取消單一屬性。不比較時勾選該組屬性等同切回比較：清掉 `propertiesOff`、
 * 已反映在屬性裡的局部詞綴改回忽略，只勾這一項（武器的比較方式也換成它）。
 */
export function setPropertyEnabled(
  draft: SimilarSearchDraft,
  id: PropertyId,
  enabled: boolean,
): SimilarSearchDraft {
  if (!draft.properties.some((property) => property.id === id)) return draft;
  if (!enabled || !draft.propertiesOff || !switchablePropertyIds(draft).has(id)) {
    return updateProperty(draft, id, (property) => ({ ...property, enabled }));
  }
  const comparing = setPropertiesOff(draft, false);
  const ids = switchablePropertyIds(draft);
  return {
    ...comparing,
    ...(draft.weaponMode ? { weaponMode: id as WeaponMode } : {}),
    properties: comparing.properties.map((property) =>
      ids.has(property.id) ? { ...property, enabled: property.id === id } : property,
    ),
  };
}

export function setPropertyThreshold(
  draft: SimilarSearchDraft,
  id: PropertyId,
  threshold: number | undefined,
): SimilarSearchDraft {
  if (threshold !== undefined && !Number.isFinite(threshold)) return draft;
  return updateProperty(draft, id, ({ threshold: _previous, ...property }) => ({
    ...property,
    ...(threshold !== undefined ? { threshold } : {}),
    customized: true,
  }));
}

/** 還原單一屬性的門檻，恢復跟隨全域容忍度計算 */
export function resetPropertyThreshold(
  draft: SimilarSearchDraft,
  id: PropertyId,
): SimilarSearchDraft {
  return updateProperty(draft, id, ({ limit: _limit, ...property }) => ({
    ...property,
    threshold: thresholdFor(property.value, draft.tolerance),
    customized: false,
  }));
}

/** 使用者自訂屬性上限；undefined 表示不設 */
export function setPropertyLimit(
  draft: SimilarSearchDraft,
  id: PropertyId,
  limit: number | undefined,
): SimilarSearchDraft {
  if (limit !== undefined && !Number.isFinite(limit)) return draft;
  return updateProperty(draft, id, ({ limit: _previous, ...property }) => ({
    ...property,
    ...(limit !== undefined ? { limit } : {}),
    customized: true,
  }));
}

/** 設定價格預算上限；undefined 清除。金額無效或通貨不屬於此版本時不變 */
export function setBudget(
  draft: SimilarSearchDraft,
  budget: SimilarBudget | undefined,
): SimilarSearchDraft {
  if (budget === undefined) {
    const { budget: _previous, ...rest } = draft;
    return rest;
  }
  if (!isValidBudget(draft.version, budget)) return draft;
  return { ...draft, budget: { max: budget.max, currency: budget.currency } };
}
