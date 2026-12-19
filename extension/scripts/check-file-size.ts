/**
 * 檢查原始碼檔案行數上限（見 scripts/file-size/policy.ts）。
 *
 *   node scripts/check-file-size.ts                    檢查所有受版本控制的檔案
 *   node scripts/check-file-size.ts --staged           只檢查暫存區的檔案內容（pre-commit 使用）
 *   node scripts/check-file-size.ts --update-baseline  依目前行數收緊基準（只會變少或移除）
 *   node scripts/check-file-size.ts --init-baseline    以目前所有超標檔案重建基準（僅初次導入時使用）
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILE_LINE_LIMIT,
  FILE_LINE_WARNING,
  countLines,
  createBaseline,
  evaluateFileSizes,
  isCheckedFile,
  normalizePath,
  parseBaseline,
  tightenBaseline,
  type FileLines,
  type FileSizeBaseline,
} from './file-size/policy.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(repoRoot, 'scripts/file-size/baseline.json');
const args = new Set(process.argv.slice(2));
const staged = args.has('--staged');

function git(gitArgs: string[]): string {
  return execFileSync('git', gitArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
}

function splitNul(output: string): string[] {
  return output.split('\0').filter(Boolean).map(normalizePath);
}

function readTrackedFiles(): FileLines[] {
  const files: FileLines[] = [];
  for (const file of splitNul(git(['ls-files', '-z'])).filter(isCheckedFile)) {
    let text: string;
    try {
      text = readFileSync(path.join(repoRoot, file), 'utf8');
    } catch (error) {
      // 已從工作樹刪除但尚未提交的檔案不需檢查
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    files.push({ path: file, lines: countLines(text) });
  }
  return files;
}

function readStagedFiles(): FileLines[] {
  const paths = splitNul(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']));
  return paths
    .filter(isCheckedFile)
    .map((file) => ({ path: file, lines: countLines(git(['show', `:${file}`])) }));
}

function readBaseline(): FileSizeBaseline {
  let text: string;
  try {
    text = readFileSync(baselinePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  return parseBaseline(JSON.parse(text));
}

function writeBaseline(baseline: FileSizeBaseline) {
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
}

function main(): number {
  if (args.has('--init-baseline')) {
    const baseline = createBaseline(readTrackedFiles());
    writeBaseline(baseline);
    console.log(`已建立基準：${Object.keys(baseline).length} 個檔案超過 ${FILE_LINE_LIMIT} 行`);
    return 0;
  }

  const baseline = readBaseline();
  if (args.has('--update-baseline')) {
    const next = tightenBaseline(baseline, readTrackedFiles());
    writeBaseline(next);
    console.log(`已收緊基準：${Object.keys(baseline).length} → ${Object.keys(next).length} 個檔案`);
    return 0;
  }

  const files = staged ? readStagedFiles() : readTrackedFiles();
  const report = evaluateFileSizes(files, baseline);

  // 500 行只在手動檢查時顯示數量：pre-commit 逐檔提醒容易被當成待辦，導致過早拆檔
  if (!staged && report.warnings.length > 0) {
    console.log(
      `參考：${report.warnings.length} 個檔案介於 ${FILE_LINE_WARNING + 1}–${FILE_LINE_LIMIT} 行（不需處理）`,
    );
  }

  if (report.shrunk.length > 0) {
    console.log(
      `${report.shrunk.length} 個基準內的檔案已變短，可執行 pnpm check:size --update-baseline 收緊基準`,
    );
  }

  if (report.errors.length === 0) return 0;

  console.error(`\n檔案行數超過上限（${FILE_LINE_LIMIT} 行）：`);
  for (const error of report.errors) {
    const detail =
      error.reason === 'grew'
        ? `${error.lines} 行，基準允許 ${error.allowed} 行，既有超標檔案只能變短`
        : `${error.lines} 行`;
    console.error(`  ${error.path}：${detail}`);
  }
  console.error(
    [
      '',
      '處理方式：',
      '  1. 先刪除重複與不再使用的程式碼、簡化寫法。',
      '  2. 檔案確實承擔兩種以上職責時，才沿著會一起變動的行為拆出元件、composable 或純函式模組；',
      '     測試檔依受測的行為或情境拆成多個檔案。',
      '  3. 不要切成 part1／part2、不要建立只轉一手或只 re-export 的模組、不要為了省行數抽出只用一次的邏輯。',
      '  4. 找不到合理的拆分邊界時停下來說明，不要硬切，也不要放寬 scripts/file-size/baseline.json。',
    ].join('\n'),
  );
  return 1;
}

process.exitCode = main();
