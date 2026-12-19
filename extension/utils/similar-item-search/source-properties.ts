/**
 * Source Item 沒有官方 `extended` 武器數值時（例如 PoB 購物清單的裝備），以 PoE 1 基底數值＋局部詞綴
 * 推算 20 品質的 DPS、單次傷害、攻速與暴擊，補成官方 `/fetch` 的形狀，讓找相似可以用 DPS 比較武器。
 * 已有官方數值、不是武器、PoE 2 或找不到唯一基底時原樣回傳。
 */
import { findPoe1Base, type Poe1BaseStats } from './base-stats';
import { categoryOfTradeItem } from './category';
import { isRecord } from './guards';
import { localItemModel, roundProperty } from './local-item';
import { readSourceLines } from './source-lines';
import type { PropertyId } from './types';

/** 官方 `properties[].type`：攻擊速度、暴擊率 */
const PROPERTY_TYPE = { crit: 12, aps: 13 } as const;

const positive = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

function propertyEntry(type: number, text: string): Record<string, unknown> {
  return { type, values: [[text, 0]] };
}

export function withDerivedWeaponProperties(
  item: Record<string, unknown>,
  baseStats: Poe1BaseStats | undefined,
): Record<string, unknown> {
  const extended = isRecord(item.extended) ? item.extended : {};
  if (!baseStats || positive(extended.dps)) return item;
  const category = categoryOfTradeItem(item, 'poe1');
  if (!category?.startsWith('weapon.')) return item;
  const match = findPoe1Base(baseStats, item);
  const model = localItemModel(category, match, item, readSourceLines(item));
  if (!model) return item;
  const values = model.values();
  const round = (id: PropertyId): number | undefined => {
    const value = values[id];
    return value !== undefined && Number.isFinite(value) ? roundProperty(id, value) : undefined;
  };
  const dps = round('dps');
  if (dps === undefined || dps <= 0) return item;
  const aps = round('aps');
  const crit = round('crit');
  const existing = Array.isArray(item.properties) ? item.properties : [];
  const kept = existing.filter(
    (entry) =>
      !isRecord(entry) || (entry.type !== PROPERTY_TYPE.aps && entry.type !== PROPERTY_TYPE.crit),
  );
  return {
    ...item,
    extended: {
      ...extended,
      dps,
      pdps: round('pdps') ?? 0,
      edps: round('edps') ?? 0,
    },
    properties: [
      ...kept,
      ...(crit !== undefined ? [propertyEntry(PROPERTY_TYPE.crit, `${crit.toFixed(2)}%`)] : []),
      ...(aps !== undefined ? [propertyEntry(PROPERTY_TYPE.aps, aps.toFixed(2))] : []),
    ],
  };
}
