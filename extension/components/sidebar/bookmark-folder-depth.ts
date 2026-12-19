/**
 * 子資料夾的縮排：每層固定內縮一階（12px，跟著縮放與密度），不設上限，
 * 讓每一層都能從縮排直接看出位置；層級另由外框分組輔助辨認。
 */
const NEST_STEP = 'var(--pxd-space-lg)';

/** 資料夾容器的 margin-left；頂層回傳 undefined（不加樣式） */
export function getFolderNestIndent(depth: number): string | undefined {
  const steps = Math.max(Math.trunc(depth), 0);
  if (steps === 0) return undefined;
  if (steps === 1) return NEST_STEP;
  return `calc(${NEST_STEP} * ${steps})`;
}
