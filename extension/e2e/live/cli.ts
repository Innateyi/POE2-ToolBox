/**
 * `pnpm poe <command>`：在 `pnpm dev` 開的瀏覽器（CDP 9222）上快速查看與操作官方交易頁。
 * 給臨時驗證用；固定的回歸檢查請寫成 `e2e/*.e2e.ts`。執行 `pnpm poe help` 看指令說明。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { flagInt, flagString, parseCliArgs, type CliArgs } from './cli-args.ts';
import {
  clearSearch,
  LAYOUTS,
  loadMore,
  runSearch,
  setFiltersVisible,
  setLayout,
  setLiveSearch,
  type ActionResult,
  type ResultLayout,
} from './official-actions.ts';
import { evaluateInExtensionWorker, readExtensionStorage } from './extension-storage.ts';
import { captureResponses } from './network-capture.ts';
import { measureDrag } from './drag-perf.ts';
import { snapshotStore, summarizeTradePage } from './page-probes.ts';
import {
  allPages,
  isCloudflareChallenge,
  pickTradePage,
  requirePageByUrl,
  requireTradePage,
  tradePages,
  ensureUsableViewport,
  waitForTradeReady,
  withDevBrowser,
  type DevBrowserConnection,
} from './trade-page.ts';
import { parseTradeUrl, resolveOpenTarget } from './trade-url.ts';
import {
  buildBookmarkExport,
  matchNinjaMods,
  readNinjaModShares,
  readOfficialData,
  splitLocalizedStat,
  toNinjaLeagueSlug,
} from './ninja-bookmarks.ts';
import { buildLabelers, readGearProfiles, readOfficialLookups } from './ninja-gear.ts';
import { ninjaBuildsUrl } from './ninja-page.ts';

const SHOTS_DIR = path.resolve(import.meta.dirname, '../.shots');
const NINJA_DIR = path.resolve(import.meta.dirname, '../.ninja');

const HELP = `用法：pnpm poe <command> [參數] [--tab N]

唯讀（不發官方請求）：
  status                    分頁清單、擴充是否注入、篩選區、結果數、store 摘要
  store [path] [--depth 3] [--items 5]
                            印出官方 Vuex state（例：store persistent.stats）
  eval "<expr>"             在主世界求值並印出 JSON（可用 await）
  eval --file x.js          執行檔案內容作為 async 函式本體（用 return 回傳）
  shot [selector] [--full] [--out file.png]
                            截圖到 e2e/.shots/（selector 會穿透 open shadow DOM）
  close-trade               關閉所有官方搜尋分頁（改擴充程式碼前用，避免熱更新一直刷新）
  net [--filter /api/] [--seconds 10] [--file x.js] [--max-body 600] [--full-url]
                            監聽分頁的網路回應（含擴充發出的請求）；--file 在監聽期間於主世界執行，
                            用來觸發要觀察的請求（本身不發請求，觸發的動作可能會）
  ext-storage [key ...]     讀擴充的 chrome.storage.local；不給 key 時列出所有 key
  ext-eval "<body>" | --file x.js
                            在擴充 service worker 執行 async 函式本體（用 return 回傳），
                            驗證背景 fetch、Web Crypto 等只有背景能做的事

會發官方請求（注意速率限制）：
  open <url|poe1|poe2|searchId> [--new]
                            重用（或 --new 新開）分頁前往並等擴充就緒；searchId 沿用目前聯盟
  reload                    重新整理目前搜尋頁並等擴充就緒
  act search                按官方「搜尋」並等結果
  act load-more             按「載入更多」
  act live on|off           切換官方線上搜尋

不發請求的官方操作：
  act filters show|hide     展開／收合篩選區
  act layout ${LAYOUTS.join('|')}
  act clear                 按官方「清除」
  perf-drag <from> <to> [--steps 40] [--commit] [--profile out.cpuprofile] [--trace]
                            [--hold ms] [--shot out.png] [--to-at x,y]
                            以真實滑鼠拖曳 from 到 to 並量測影格（selector 穿透 open shadow DOM）；
                            預設最後按 Escape 取消、不寫入資料，--commit 才放下；
                            --profile 另錄 CPU profile 並列出自身耗時最多的函式；
                            --trace 逐格記錄佔位元素位置（檢查排序動畫）；
                            --hold 到終點後停留、--shot 停留結束時截圖（放開或取消之前）；
                            --to-at 終點改為 to 元素左上角加位移（可為負，指到縮排區或間隙）

個人工具（產出寫到 e2e/.ninja/，不進版控、不打包）：
  ninja-bookmarks "<唯一物品英文名>" [--tiers 2,0.5,0.2] [--singles 0.5] [--ninja-league slug]
                            讀 poe.ninja 流派頁該物品的詞綴占比，依占比分級產生 PoeXD 書籤檔；
                            聯盟預設取目前官方搜尋分頁，需要一個官方搜尋分頁取 stat 定義
  ninja-gear [--min 1] [--ninja-league slug]
                            讀 poe.ninja 每個稀有部位（使用率 ≥ --min %）的底材與詞綴占比，
                            附官方中文名稱，寫成 e2e/.ninja/gear-<聯盟>-<日期>.json

--tab N：有多個官方搜尋分頁時指定第 N 個（從 0 起，順序同 status）。
--url <子字串>：改選網址包含該子字串的分頁（例：--url pobb.in），支援 shot／eval／net／reload。`;

function print(value: unknown): void {
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

async function status({ browser, cdpUrl }: DevBrowserConnection, args: CliArgs): Promise<void> {
  const trade = tradePages(browser);
  const selected = pickTradePage(browser, flagInt(args, 'tab'));
  print({
    cdpUrl,
    tabs: allPages(browser).map((page) => ({
      tradeIndex: trade.indexOf(page) >= 0 ? trade.indexOf(page) : undefined,
      url: page.url(),
    })),
  });
  if (!selected) return print('沒有官方搜尋分頁；可用 `pnpm poe open poe2` 開啟。');
  if (await isCloudflareChallenge(selected))
    return print('選取的分頁停在 Cloudflare 驗證頁，請手動通過。');
  print({ url: parseTradeUrl(selected.url()), page: await selected.evaluate(summarizeTradePage) });
}

async function open({ browser }: DevBrowserConnection, args: CliArgs): Promise<void> {
  const target = args.positionals[0];
  if (!target) throw new Error('用法：pnpm poe open <url|poe1|poe2|searchId>');
  const current = pickTradePage(browser, flagInt(args, 'tab'));
  const url = resolveOpenTarget(target, current ? parseTradeUrl(current.url()) : null);
  const page = !args.flags.new && current ? current : await browser.contexts()[0].newPage();
  await page.goto(url);
  await page.bringToFront();
  await waitForTradeReady(page);
  print({ opened: page.url(), page: await page.evaluate(summarizeTradePage) });
}

async function closeTrade({ browser }: DevBrowserConnection): Promise<void> {
  const trade = tradePages(browser);
  // 關掉最後一個分頁會連帶關掉 dev 瀏覽器視窗，先留一個空白分頁
  if (trade.length > 0 && trade.length === allPages(browser).length) {
    await browser.contexts()[0].newPage();
  }
  for (const page of trade) await page.close();
  print(`已關閉 ${trade.length} 個官方搜尋分頁`);
}

async function reload(page: Page, args: CliArgs): Promise<void> {
  await page.reload();
  if (flagString(args, 'url')) {
    await page.waitForLoadState('networkidle').catch(() => undefined);
    print({ reloaded: page.url() });
    return;
  }
  await waitForTradeReady(page);
  print({ reloaded: page.url(), page: await page.evaluate(summarizeTradePage) });
}

async function store(page: Page, args: CliArgs): Promise<void> {
  const snapshot = await page.evaluate(snapshotStore, {
    path: args.positionals[0] ?? '',
    depth: flagInt(args, 'depth') ?? 3,
    maxItems: flagInt(args, 'items') ?? 5,
  });
  print(snapshot === undefined ? `store 裡沒有路徑「${args.positionals[0]}」` : snapshot);
}

async function net(page: Page, args: CliArgs): Promise<void> {
  const file = flagString(args, 'file');
  print(
    await captureResponses(page, {
      filter: flagString(args, 'filter') ?? '/api/',
      seconds: flagInt(args, 'seconds') ?? 10,
      maxBody: flagInt(args, 'max-body') ?? 600,
      fullUrl: Boolean(args.flags['full-url']),
      script: file ? await readFile(file, 'utf8') : undefined,
    }),
  );
}

async function evaluate(page: Page, args: CliArgs): Promise<void> {
  const file = flagString(args, 'file');
  const expr = args.positionals.join(' ');
  if (!file && !expr) throw new Error('用法：pnpm poe eval "<expr>" 或 pnpm poe eval --file x.js');
  const source = file
    ? `(async () => {\n${await readFile(file, 'utf8')}\n})()`
    : `(async () => (${expr}))()`;
  print((await page.evaluate(source)) ?? null);
}

async function extensionEval(conn: DevBrowserConnection, args: CliArgs): Promise<unknown> {
  const file = flagString(args, 'file');
  const body = file ? await readFile(file, 'utf8') : args.positionals.join(' ');
  if (!body.trim())
    throw new Error('用法：pnpm poe ext-eval "<body>" 或 pnpm poe ext-eval --file x.js');
  return (await evaluateInExtensionWorker(conn.browser, body)) ?? null;
}

/**
 * 量出元素在視窗中的位置。不用 `locator.screenshot()`：dev 瀏覽器在背景時 rAF 很慢，
 * Playwright 的「元素穩定」檢查會一直等到逾時。
 */
async function elementClip(page: Page, selector: string) {
  const target = page.locator(selector).first();
  if ((await target.count()) === 0) throw new Error(`頁面上找不到「${selector}」`);
  const box = await target.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  if (!box.width || !box.height) throw new Error(`「${selector}」沒有可見尺寸`);
  return { x: Math.max(0, box.x), y: Math.max(0, box.y), width: box.width, height: box.height };
}

async function shot(page: Page, args: CliArgs): Promise<void> {
  const selector = args.positionals[0];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.resolve(flagString(args, 'out') ?? path.join(SHOTS_DIR, `${stamp}.png`));
  await mkdir(path.dirname(out), { recursive: true });
  if (selector) await page.screenshot({ path: out, clip: await elementClip(page, selector) });
  else await page.screenshot({ path: out, fullPage: Boolean(args.flags.full) });
  print(`截圖：${out}`);
}

function onOff(value: string | undefined, on: string, off: string): boolean {
  if (value === on) return true;
  if (value === off) return false;
  throw new Error(`需要 ${on} 或 ${off}，收到「${value ?? ''}」`);
}

function parsePoint(value: string | undefined): { x: number; y: number } | undefined {
  if (value === undefined) return undefined;
  const [x, y] = value.split(',').map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`需要 x,y，收到「${value}」`);
  return { x, y };
}

async function perfDrag(page: Page, args: CliArgs): Promise<void> {
  const [from, to] = args.positionals;
  if (!from || !to) throw new Error('用法：pnpm poe perf-drag <from> <to> [--steps 40] [--commit]');
  print(
    await measureDrag(page, {
      from,
      to,
      steps: flagInt(args, 'steps') ?? 40,
      commit: Boolean(args.flags.commit),
      profilePath: flagString(args, 'profile'),
      tracePlaceholder: Boolean(args.flags.trace),
      holdMs: flagInt(args, 'hold'),
      screenshotPath: flagString(args, 'shot'),
      toAt: parsePoint(flagString(args, 'to-at')),
    }),
  );
}

async function act(page: Page, args: CliArgs): Promise<void> {
  const [name, value] = args.positionals;
  const actions: Record<string, () => Promise<ActionResult>> = {
    search: () => runSearch(page),
    'load-more': () => loadMore(page),
    live: () => setLiveSearch(page, onOff(value, 'on', 'off')),
    filters: () => setFiltersVisible(page, onOff(value, 'show', 'hide')),
    clear: () => clearSearch(page),
    layout: () => {
      if (!LAYOUTS.includes(value as ResultLayout))
        throw new Error(`版型需為 ${LAYOUTS.join('|')}`);
      return setLayout(page, value as ResultLayout);
    },
  };
  const run = name ? actions[name] : undefined;
  if (!run)
    throw new Error(`未知的 act「${name ?? ''}」；可用：${Object.keys(actions).join(', ')}`);
  print(await run());
  print(await page.evaluate(summarizeTradePage));
}

function parseTiers(value: string | undefined): number[] {
  const tiers = (value ?? '2,0.5,0.2').split(',').map(Number);
  if (tiers.some((tier) => !(tier > 0)) || tiers.some((tier, i) => i > 0 && tier >= tiers[i - 1]))
    throw new Error(`--tiers 需要由大到小的正數，例：2,0.5,0.2，收到「${value}」`);
  return tiers;
}

/** ninja 聯盟代號：--ninja-league 優先，否則由目前官方搜尋分頁的聯盟換算 */
function resolveNinjaSlug(trade: Page, args: CliArgs): string {
  const league = parseTradeUrl(trade.url())?.league;
  const slug = flagString(args, 'ninja-league') ?? (league ? toNinjaLeagueSlug(league) : undefined);
  if (!slug) throw new Error('讀不到目前聯盟，請加 --ninja-league <ninja 聯盟代號>');
  return slug;
}

async function ninjaBookmarks({ browser }: DevBrowserConnection, args: CliArgs): Promise<void> {
  const itemName = args.positionals.join(' ').trim();
  if (!itemName) throw new Error('用法：pnpm poe ninja-bookmarks "<唯一物品英文名>"');
  const tiers = parseTiers(flagString(args, 'tiers'));
  const singlesMin = Number(flagString(args, 'singles') ?? '0.5');
  if (!(singlesMin >= 0)) throw new Error('--singles 需要非負數');

  const trade = await requireTradePage(browser, flagInt(args, 'tab'));
  const slug = resolveNinjaSlug(trade, args);

  const official = await readOfficialData(trade, itemName);
  if (!official.item) throw new Error(`官方資料找不到唯一物品「${itemName}」（請用英文名）`);

  const ninja = await browser.contexts()[0].newPage();
  try {
    const url = ninjaBuildsUrl(slug, itemName);
    await ninja.goto(url);
    const shares = await readNinjaModShares(ninja, itemName);
    const { matched, missing } = matchNinjaMods(shares, official.stats);
    const date = new Date().toISOString().slice(0, 10);
    const item = {
      name: itemName,
      type: official.item.type,
      label: splitLocalizedStat(official.item.label).label,
    };
    const output = buildBookmarkExport(item, matched, { tiers, singlesMin }, date);

    const base = path.join(NINJA_DIR, `${itemName.replace(/[^\w]+/g, '-')}-${date}`);
    await mkdir(NINJA_DIR, { recursive: true });
    await writeFile(`${base}.ninja.json`, JSON.stringify({ url, shares, missing }, null, 2));
    await writeFile(`${base}.bookmarks.json`, JSON.stringify(output, null, 2));
    print({
      ninja: url,
      mods: shares.length,
      matched: matched.length,
      missing,
      folders: output.folders.map((folder) => `${folder.name}：${folder.bookmarks.length} 個書籤`),
      snapshot: `${base}.ninja.json`,
      bookmarks: `${base}.bookmarks.json`,
    });
  } finally {
    await ninja.close();
  }
}

async function ninjaGear({ browser }: DevBrowserConnection, args: CliArgs): Promise<void> {
  const minUsage = Number(flagString(args, 'min') ?? '1');
  if (!(minUsage >= 0)) throw new Error('--min 需要非負數');
  const trade = await requireTradePage(browser, flagInt(args, 'tab'));
  const slug = resolveNinjaSlug(trade, args);
  const label = buildLabelers(await readOfficialLookups(trade));

  const ninja = await browser.contexts()[0].newPage();
  try {
    const slots = await readGearProfiles(ninja, slug, { minUsage, label }, (message) =>
      console.error(message),
    );
    const date = new Date().toISOString().slice(0, 10);
    const file = path.join(NINJA_DIR, `gear-${slug}-${date}.json`);
    await mkdir(NINJA_DIR, { recursive: true });
    await writeFile(file, JSON.stringify({ league: slug, date, slots }, null, 2));
    print({
      league: slug,
      slots: slots.map(
        (slot) =>
          `${slot.item}（${slot.usage.toFixed(1)}%）：底材 ${slot.baseTypes.length}、詞綴 ${slot.mods.length}`,
      ),
      file,
    });
  } finally {
    await ninja.close();
  }
}

/** 依賴版面尺寸的指令：視窗太小時暫時模擬桌面尺寸 */
const VIEWPORT_COMMANDS = new Set(['shot', 'act', 'eval', 'net', 'perf-drag']);

const PAGE_COMMANDS: Record<string, (page: Page, args: CliArgs) => Promise<void>> = {
  reload,
  store,
  eval: evaluate,
  net,
  shot,
  act,
  'perf-drag': perfDrag,
};

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.command || args.command === 'help' || args.flags.help) return print(HELP);
  await withDevBrowser(async (conn) => {
    if (args.command === 'status') return status(conn, args);
    if (args.command === 'open') return open(conn, args);
    if (args.command === 'close-trade') return closeTrade(conn);
    if (args.command === 'ninja-bookmarks') return ninjaBookmarks(conn, args);
    if (args.command === 'ninja-gear') return ninjaGear(conn, args);
    if (args.command === 'ext-storage')
      return print(await readExtensionStorage(conn.browser, args.positionals));
    if (args.command === 'ext-eval') return print(await extensionEval(conn, args));
    const command = PAGE_COMMANDS[args.command ?? ''];
    if (!command) throw new Error(`未知的指令「${args.command}」，執行 pnpm poe help 查看`);
    const urlFilter = flagString(args, 'url');
    const page = urlFilter
      ? await requirePageByUrl(conn.browser, urlFilter)
      : await requireTradePage(conn.browser, flagInt(args, 'tab'));
    if (VIEWPORT_COMMANDS.has(args.command ?? '')) {
      const note = await ensureUsableViewport(page);
      if (note) console.error(note);
    }
    return command(page, args);
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
