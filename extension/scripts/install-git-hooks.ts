/**
 * 啟用 .githooks 內的 Git hooks（pnpm install 的 prepare 階段執行）。
 * 不在 Git 工作樹內（例如從壓縮檔建置）或使用者已自訂 core.hooksPath 時不更動，只提示。
 */
import { execFileSync } from 'node:child_process';

const HOOKS_PATH = '.githooks';

function git(args: string[]): string {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function readHooksPath(): string {
  try {
    return git(['config', '--get', 'core.hooksPath']);
  } catch {
    // 未設定時 git config 以非零狀態結束
    return '';
  }
}

try {
  git(['rev-parse', '--is-inside-work-tree']);
} catch {
  console.log('[hooks] 不在 Git 工作樹內，略過安裝');
  process.exit(0);
}

const current = readHooksPath();
if (current === HOOKS_PATH) {
  process.exit(0);
}
if (current) {
  console.warn(
    `[hooks] core.hooksPath 已設為 ${current}，未改成 ${HOOKS_PATH}；需要時請自行串接 ${HOOKS_PATH}/pre-commit`,
  );
  process.exit(0);
}
git(['config', 'core.hooksPath', HOOKS_PATH]);
console.log(`[hooks] 已啟用 ${HOOKS_PATH}（pre-commit：檔案行數檢查）`);
