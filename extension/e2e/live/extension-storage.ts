/**
 * `pnpm poe ext-storage`：從擴充的 service worker 讀 `chrome.storage.local`（唯讀）。
 * 主世界的 eval 碰不到擴充儲存區，需要查看主控台連線紀錄、偏好設定等資料時使用。
 */
import type { Browser, Worker } from '@playwright/test';

/** PoeXD 的 manifest 標題；dev 瀏覽器可能也裝了其他擴充（例如廣告阻擋），不能拿第一個找到的背景 */
const POEXD_ACTION_TITLE = 'PoeXD';

async function isPoexdWorker(worker: Worker): Promise<boolean> {
  try {
    return await worker.evaluate(
      (title) => chrome.runtime.getManifest().action?.default_title === title,
      POEXD_ACTION_TITLE,
    );
  } catch {
    return false;
  }
}

async function findExtensionWorker(browser: Browser): Promise<Worker | null> {
  const workers = browser
    .contexts()
    .flatMap((context) => context.serviceWorkers())
    .filter((worker) => worker.url().startsWith('chrome-extension://'));
  for (const worker of workers) {
    if (await isPoexdWorker(worker)) return worker;
  }
  return null;
}

/**
 * `pnpm poe ext-eval`：在擴充的 service worker 執行一段 async 函式本體（用 return 回傳）。
 * 用來驗證只有背景才能做的事，例如不靠 host_permissions 的跨來源 fetch 或 Web Crypto。
 * 經由 CDP 求值，不受擴充 CSP 禁止 eval 的限制。
 */
export async function evaluateInExtensionWorker(browser: Browser, body: string): Promise<unknown> {
  const worker = await findExtensionWorker(browser);
  if (!worker) {
    throw new Error(
      '找不到擴充的 service worker；確認 `pnpm dev` 有在跑，或先開一個官方分頁喚醒擴充',
    );
  }
  return worker.evaluate(`(async () => {\n${body}\n})()`);
}

/** 不給 keys 時只列出所有 key，避免整包輸出 */
export async function readExtensionStorage(
  browser: Browser,
  keys: readonly string[],
): Promise<unknown> {
  const worker = await findExtensionWorker(browser);
  if (!worker) {
    throw new Error(
      '找不到擴充的 service worker；確認 `pnpm dev` 有在跑，或先開一個官方分頁喚醒擴充',
    );
  }
  return worker.evaluate(
    async (wanted: string[]) => {
      if (wanted.length === 0) return Object.keys(await chrome.storage.local.get(null)).sort();
      return chrome.storage.local.get(wanted);
    },
    [...keys],
  );
}
