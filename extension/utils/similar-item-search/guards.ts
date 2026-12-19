/**
 * Similar Item Search 共用的小型輔助函式：跨信任邊界資料（官方 `/fetch` JSON、同步的資料檔）的型別守衛與 stat 代碼拆解。
 */

/** 是不是一般物件（排除 null 與陣列） */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `explicit.stat_123` → `stat_123`（去掉網域前綴） */
export const statHashOf = (statId: string): string => statId.slice(statId.indexOf('.') + 1);
