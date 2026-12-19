/**
 * 原始碼檔案行數上限的規則（純函式，CLI 與測試共用）。
 *
 * 超過上限代表一個檔案可能承擔了好幾個職責；行數只是檢視訊號，拆分時要沿著「會一起變動的行為」切開，
 * 不要為了壓行數機械式地把同一段邏輯切成好幾個檔案（參考 vue-best-practices 的「Choose useful boundaries」）。
 */

/** 超過即阻擋 */
export const FILE_LINE_LIMIT = 800;
/** 手動檢查時顯示介於此與上限之間的檔案數，僅供參考，不代表需要拆分 */
export const FILE_LINE_WARNING = 500;

const CHECKED_FILE = /\.(?:[cm]?[jt]sx?|vue)$/;

/** 不檢查的檔案：語系字串是資料不是邏輯，型別宣告與產生的檔案不由人維護 */
const EXCLUDED_FILES: readonly RegExp[] = [
  /^utils\/i18n\/messages\//,
  /\.d\.[cm]?ts$/,
  /(?:^|\/)node_modules\//,
  /^\.(?:output|wxt)\//,
];

/** 已超過上限的既有檔案與允許的最多行數；只能變少，降到上限以內就移除 */
export type FileSizeBaseline = Readonly<Record<string, number>>;

export interface FileLines {
  path: string;
  lines: number;
}

export interface FileSizeViolation extends FileLines {
  /** over-limit：新檔案或不在基準內的檔案超過上限；grew：基準內的檔案比允許的更長 */
  reason: 'over-limit' | 'grew';
  allowed: number;
}

export interface FileSizeReport {
  errors: FileSizeViolation[];
  warnings: FileLines[];
  /** 基準內已變短的檔案，可以收緊基準 */
  shrunk: Array<FileLines & { allowed: number }>;
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

export function isCheckedFile(path: string): boolean {
  const normalized = normalizePath(path);
  return CHECKED_FILE.test(normalized) && !EXCLUDED_FILES.some((rule) => rule.test(normalized));
}

/** 與 `wc -l` 相同，但最後一行沒有換行字元時也算一行 */
export function countLines(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
    newlines += 1;
  }
  return text.endsWith('\n') ? newlines : newlines + 1;
}

export function evaluateFileSizes(
  files: readonly FileLines[],
  baseline: FileSizeBaseline,
): FileSizeReport {
  const report: FileSizeReport = { errors: [], warnings: [], shrunk: [] };
  for (const file of files) {
    const allowed = baseline[file.path];
    if (file.lines > FILE_LINE_LIMIT) {
      if (allowed === undefined) {
        report.errors.push({ ...file, reason: 'over-limit', allowed: FILE_LINE_LIMIT });
      } else if (file.lines > allowed) {
        report.errors.push({ ...file, reason: 'grew', allowed });
      } else if (file.lines < allowed) {
        report.shrunk.push({ ...file, allowed });
      }
    } else {
      if (allowed !== undefined) report.shrunk.push({ ...file, allowed });
      if (file.lines > FILE_LINE_WARNING) report.warnings.push(file);
    }
  }
  return report;
}

function sortedBaseline(entries: Iterable<[string, number]>): FileSizeBaseline {
  return Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
}

/** 以目前所有檔案建立基準：只收錄已超過上限的檔案 */
export function createBaseline(files: readonly FileLines[]): FileSizeBaseline {
  return sortedBaseline(
    files.filter((file) => file.lines > FILE_LINE_LIMIT).map((file) => [file.path, file.lines]),
  );
}

/**
 * 收緊基準：每個檔案取允許行數與目前行數的較小值；已刪除或降到上限以內的檔案移除。
 * 不會新增檔案，也不會放寬任何檔案。
 */
export function tightenBaseline(
  baseline: FileSizeBaseline,
  files: readonly FileLines[],
): FileSizeBaseline {
  const current = new Map(files.map((file) => [file.path, file.lines]));
  const next: Array<[string, number]> = [];
  for (const [path, allowed] of Object.entries(baseline)) {
    const lines = current.get(path);
    if (lines === undefined || lines <= FILE_LINE_LIMIT) continue;
    next.push([path, Math.min(allowed, lines)]);
  }
  return sortedBaseline(next);
}

/** 驗證基準檔內容（從磁碟讀入，不信任格式） */
export function parseBaseline(raw: unknown): FileSizeBaseline {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('檔案行數基準必須是「路徑 → 行數」的物件');
  }
  const entries: Array<[string, number]> = [];
  for (const [path, lines] of Object.entries(raw)) {
    if (typeof lines !== 'number' || !Number.isInteger(lines) || lines <= FILE_LINE_LIMIT) {
      throw new Error(`檔案行數基準的 ${path} 必須是大於 ${FILE_LINE_LIMIT} 的整數`);
    }
    entries.push([normalizePath(path), lines]);
  }
  return sortedBaseline(entries);
}
