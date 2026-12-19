import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { BuildOutput, WxtDevServer } from 'wxt';

const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const CSS_IMPORT_RE =
  /@import\s+(?:url\(\s*(?:'([^']+)'|"([^"]+)"|([^)\s'"]+))\s*\)|'([^']+)'|"([^"]+)")/gi;

function toComparablePath(filePath: string, caseInsensitive: boolean): string {
  const normalized = resolve(filePath).replace(/\\/g, '/');
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

/**
 * 解析 CSS 內容裡所有相對路徑的 `@import`（忽略註解、套件名稱與遠端網址）。
 */
export function parseLocalCssImports(cssSource: string): string[] {
  const withoutComments = cssSource.replace(CSS_COMMENT_RE, '');
  const imports: string[] = [];
  for (const match of withoutComments.matchAll(CSS_IMPORT_RE)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
    if (!specifier) continue;
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      imports.push(specifier);
    }
  }
  return imports;
}

/**
 * 從 WXT 建置輸出中收集入口 JS/TS 直接引入的專案內 CSS 模組路徑（保留原本的大小寫以精確匹配 `chunk.moduleIds`）。
 */
export function collectOutputCssModules(output: BuildOutput | undefined): string[] {
  const cssFiles = new Set<string>();
  for (const step of output?.steps ?? []) {
    for (const chunk of step.chunks) {
      if (chunk.type !== 'chunk') continue;
      for (const moduleId of chunk.moduleIds) {
        if (moduleId.startsWith('\0')) continue;
        const cleanId = moduleId.split('?')[0];
        if (!cleanId.toLowerCase().endsWith('.css')) continue;
        if (cleanId.includes('/node_modules/') || cleanId.includes('\\node_modules\\')) continue;
        cssFiles.add(cleanId);
      }
    }
  }
  return [...cssFiles];
}

function defaultReadFile(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * 找出所有直接或間接透過 CSS `@import` 引入 `changedFile` 的根 CSS 檔案。
 * 回傳值保留 `rootCssFiles` 裡的原始路徑字串（不含 `changedFile` 本身，避免遞迴觸發）。
 */
export function findCssImporters(
  changedFile: string,
  rootCssFiles: readonly string[],
  options: {
    readFile?: (filePath: string) => string | undefined;
    caseInsensitive?: boolean;
  } = {},
): string[] {
  const readFile = options.readFile ?? defaultReadFile;
  const caseInsensitive = options.caseInsensitive ?? process.platform === 'win32';
  const targetKey = toComparablePath(changedFile, caseInsensitive);
  const importers: string[] = [];

  for (const rootCss of rootCssFiles) {
    const rootKey = toComparablePath(rootCss, caseInsensitive);
    if (rootKey === targetKey) continue;

    const visited = new Set<string>([rootKey]);
    const queue: string[] = [resolve(rootCss)];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const source = readFile(current);
      if (source == null) continue;

      const currentDir = dirname(current);
      let matched = false;
      for (const specifier of parseLocalCssImports(source)) {
        const nextPath = resolve(currentDir, specifier);
        const nextKey = toComparablePath(nextPath, caseInsensitive);
        if (nextKey === targetKey) {
          importers.push(rootCss);
          matched = true;
          break;
        }
        if (!visited.has(nextKey)) {
          visited.add(nextKey);
          queue.push(nextPath);
        }
      }
      if (matched) break;
    }
  }

  return importers;
}

/**
 * 讓透過 CSS `@import` 載入的子樣式檔（如 `assets/themes/trade-skin.css`）在 `pnpm dev` 中也能熱重載。
 *
 * WXT 的 `detectDevChanges` 只比對 bundler 的 `chunk.moduleIds`；被 `@tailwindcss/vite` 內聯展開的
 * CSS `@import` 子檔案不會出現在 `moduleIds` 裡，修改時會被 WXT 忽略。此處監聽子 CSS 檔變動，
 * 將事件轉發給引入它的根 CSS 檔（例如 `assets/main.css`），觸發正常的增量重建與熱重載。
 */
export function attachCssImportHotReload(server: WxtDevServer): void {
  server.watcher.on('all', (event: string, changedFile: unknown) => {
    if (event !== 'change' && event !== 'add' && event !== 'unlink') return;
    if (typeof changedFile !== 'string' || !changedFile.toLowerCase().endsWith('.css')) return;

    const rootCssFiles = collectOutputCssModules(server.currentOutput);
    if (rootCssFiles.length === 0) return;

    const importers = findCssImporters(changedFile, rootCssFiles);
    for (const importer of importers) {
      server.watcher.emit('all', 'change', importer);
      server.watcher.emit('change', importer);
    }
  });
}
