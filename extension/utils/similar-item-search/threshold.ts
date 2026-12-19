/**
 * 容忍度 → 門檻：取數值的容忍度百分比、往零的方向捨去。
 * 小於 10 的小數保留一位（暴擊率 4.66 → 3.7），其餘取整數；負數（越低越好）保留負號當上限。
 */
const EPSILON = 1e-9;
const DECIMAL_LIMIT = 10;

export function thresholdFor(value: number, tolerance: number): number {
  const magnitude = Math.abs(value);
  const scaled = (magnitude * tolerance) / 100;
  const keepDecimal = !Number.isInteger(magnitude) && magnitude < DECIMAL_LIMIT;
  const rounded = keepDecimal
    ? Math.floor(scaled * 10 + EPSILON) / 10
    : Math.floor(scaled + EPSILON);
  return value < 0 ? -rounded : rounded;
}

/** 預設容忍度下保留原值的小離散整數上限（技能寶石等級、額外投射物…） */
const SMALL_DISCRETE_MAX = 5;

const isSmallDiscrete = (value: number): boolean =>
  Number.isInteger(value) && Math.abs(value) >= 1 && Math.abs(value) <= SMALL_DISCRETE_MAX;

/**
 * 草稿詞綴的預設門檻：`1..5` 的整數（`+2 to Level of …`）一律保留原值，不因容忍度掉一階；
 * 使用者要放寬時用降一階建議或手動改門檻。其他數值同 `thresholdFor`。
 */
export function statThresholdFor(value: number, tolerance: number): number {
  return isSmallDiscrete(value) ? value : thresholdFor(value, tolerance);
}
