import type { SupportedUiLocale } from './preferences-contract';
import type { PoeVersion } from './trade-context';

export interface BookmarkMigrationExampleFolder {
  id: string;
  name: string;
  parentId: string | null;
  bookmarks: Array<{
    name: string;
    poeVersion: 'Poe1' | 'Poe2';
    type: 'search' | 'exchange';
    league: string;
    endpoint: string;
  }>;
}

export interface BookmarkMigrationExample {
  folders: BookmarkMigrationExampleFolder[];
}

export function buildBookmarkMigrationExample(
  version: PoeVersion,
  locale: SupportedUiLocale = 'zh-TW',
): BookmarkMigrationExample {
  const poeVersion = version === 'poe2' ? 'Poe2' : 'Poe1';
  const labels =
    locale === 'en'
      ? {
          rootFolder: 'League Start',
          subFolder: 'Rings',
          searchBookmark: 'Life + Resist Ring',
          exchangeBookmark: 'Divine Orb Exchange',
        }
      : locale === 'zh-CN'
        ? {
            rootFolder: '开荒装备',
            subFolder: '戒指',
            searchBookmark: '生命抗性戒指',
            exchangeBookmark: '神圣石通货兑换',
          }
        : {
            rootFolder: '開荒裝備',
            subFolder: '戒指',
            searchBookmark: '生命抗性戒指',
            exchangeBookmark: '神聖石通貨兌換',
          };

  return {
    folders: [
      {
        id: 'folder-1',
        name: labels.rootFolder,
        parentId: null,
        bookmarks: [
          {
            name: labels.exchangeBookmark,
            poeVersion,
            type: 'exchange',
            league: 'Auto',
            endpoint: 'H4sIExampleExchange1',
          },
        ],
      },
      {
        id: 'folder-2',
        name: labels.subFolder,
        parentId: 'folder-1',
        bookmarks: [
          {
            name: labels.searchBookmark,
            poeVersion,
            type: 'search',
            league: 'Auto',
            endpoint: 'H4sIExampleSearch1',
          },
        ],
      },
    ],
  };
}

export function buildBookmarkMigrationPrompt(
  version: PoeVersion,
  locale: SupportedUiLocale = 'zh-TW',
): string {
  const defaultPoeVersion = version === 'poe2' ? 'Poe2' : 'Poe1';
  const exampleJson = JSON.stringify(buildBookmarkMigrationExample(version, locale), null, 2);

  if (locale === 'en') {
    return [
      'Write a conversion script to convert my old Path of Exile trade bookmarks into a PoeXD-compatible JSON file (`poexd-bookmarks.json`). Do NOT hand-convert large data in chat—use code so every folder and bookmark is converted accurately without truncation.',
      '',
      '## Target Output Format (`poexd-bookmarks.json`)',
      'The script must output valid UTF-8 JSON matching this structure:',
      '```json',
      exampleJson,
      '```',
      '',
      '## Conversion Rules',
      '1. **Folders (`folders`)**: Flat array using `id` (unique string) and `parentId` (`null` for root folders, or parent folder `id` for subfolders). Preserve original hierarchy and order. If there are no folders, put all bookmarks into one folder (e.g. `"Imported Bookmarks"`).',
      '2. **URL / Search ID parsing** (supports `pathofexile.com`, `pathofexile2.com`, `pathofexile.tw`, `poe.game.qq.com`, `poe.kakaogames.com`, `poe2.kakaogames.com`, and language subdomains):',
      '   - `/trade/search/<league>/<endpoint>` → `poeVersion: "Poe1"`, `type: "search"`',
      '   - `/trade/exchange/<league>/<endpoint>` → `poeVersion: "Poe1"`, `type: "exchange"`',
      '   - `/trade2/search/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`, `type: "search"`',
      '   - `/trade2/exchange/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`, `type: "exchange"`',
      '   - On PoE 2-only domains (`pathofexile2.com`, `poe2.kakaogames.com`) the same PoE 2 paths start with `/trade` instead of `/trade2` (e.g. `/trade/search/poe2/<league>/<endpoint>`) → `poeVersion: "Poe2"`',
      `   - If a source entry omits the URL path, default \`poeVersion\` to \`"${defaultPoeVersion}"\` and \`type\` to \`"search"\`.`,
      '   - Strip any trailing `/live` from URLs. `endpoint` must be only the search ID (no `/`, `?`, `#`, or whitespace).',
      '3. **League (`league`)**: Use `"Auto"` by default so bookmarks follow the active league. Only use a specific league name if I explicitly ask to pin it.',
      '4. **Names (`name`)**: Non-empty string, trimmed, max 200 characters.',
      '5. **Invalid / non-trade entries**: Skip them and print a summary of converted counts and skipped items.',
      '',
      '## How to Deliver',
      '- Write a Python 3 conversion script (standard library only; or Node.js if I ask) and **run it directly** on the file I upload or the local file path I provide to generate `poexd-bookmarks.json`.',
      '- Verify the generated JSON is valid, then give me the downloadable `poexd-bookmarks.json` (web AI) or its output path (local agent), along with converted and skipped counts.',
      '- Only if your current environment cannot execute code: output the single-file script and exact run command so I can run it locally.',
      '',
      '--- Upload your old bookmark file, paste a sample, or provide a local file path below ---',
    ].join('\n');
  }

  if (locale === 'zh-CN') {
    return [
      '请编写一个转换脚本，将我旧有的 Path of Exile 交易书签转换为 PoeXD 可直接导入的 JSON 文件（`poexd-bookmarks.json`）。不要在对话中手动逐笔转换，改用程序处理以确保完整、精准、不截断。',
      '',
      '## 目标输出格式（`poexd-bookmarks.json`）',
      '脚本产出的 UTF-8 JSON 需符合以下结构：',
      '```json',
      exampleJson,
      '```',
      '',
      '## 转换规则',
      '1. **文件夹（`folders`）**：扁平数组，使用 `id`（唯一字符串）与 `parentId`（顶层填 `null`，子文件夹填父文件夹的 `id`），保留原本层级与顺序。若原始资料没有文件夹，请放进一个默认文件夹（如 `"导入的书签"`）。',
      '2. **网址／搜索代码解析**（支持 `pathofexile.com`、`pathofexile2.com`、`pathofexile.tw`、`poe.game.qq.com`、`poe.kakaogames.com`、`poe2.kakaogames.com` 及各语言子域名）：',
      '   - `/trade/search/<league>/<endpoint>` → `poeVersion: "Poe1"`、`type: "search"`',
      '   - `/trade/exchange/<league>/<endpoint>` → `poeVersion: "Poe1"`、`type: "exchange"`',
      '   - `/trade2/search/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`、`type: "search"`',
      '   - `/trade2/exchange/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`、`type: "exchange"`',
      '   - PoE 2 专属域名（`pathofexile2.com`、`poe2.kakaogames.com`）的 PoE 2 路径以 `/trade` 开头而非 `/trade2`（如 `/trade/search/poe2/<league>/<endpoint>`）→ `poeVersion: "Poe2"`',
      `   - 若原始资料无法判断版本，默认 \`poeVersion\` 为 \`"${defaultPoeVersion}"\`、\`type\` 为 \`"search"\`。`,
      '   - 若网址结尾有 `/live` 请移除；`endpoint` 只保留搜索代码（不能含 `/`、`?`、`#` 或空白）。',
      '3. **赛季（`league`）**：默认一律填 `"Auto"`（自动跟随当前赛季），除非我特别指定要固定某个赛季。',
      '4. **名称（`name`）**：去除前后空白的非空字符串，最多 200 字。',
      '5. **无效或非交易项目**：请略过，并在执行结束后印出转换笔数与略过清单。',
      '',
      '## 交付方式',
      '- 请编写一个 Python 3 转换脚本（仅使用标准库；若我指定再改用 Node.js），并在我上传的文件或提供的本地文件路径上**直接执行**，产出 `poexd-bookmarks.json`。',
      '- 验证产出的 JSON 合法后，直接提供 `poexd-bookmarks.json` 下载链接（网页版 AI）或输出文件路径（本地 Agent），并回报转换笔数与略过清单。',
      '- 仅当目前环境无法执行代码时，才改为输出该单文件脚本与执行指令让我自行在本地执行。',
      '',
      '--- 请上传旧书签文件、粘贴部分样本，或提供本地文件路径 ---',
    ].join('\n');
  }

  return [
    '請撰寫一個轉換腳本，將我舊有的 Path of Exile 交易書籤轉換成 PoeXD 可直接匯入的 JSON 檔案（`poexd-bookmarks.json`）。不要在對話中手動逐筆轉換，改用程式處理以確保完整、精準、不截斷。',
    '',
    '## 目標輸出格式（`poexd-bookmarks.json`）',
    '腳本產出的 UTF-8 JSON 需符合以下結構：',
    '```json',
    exampleJson,
    '```',
    '',
    '## 轉換規則',
    '1. **資料夾（`folders`）**：扁平陣列，使用 `id`（唯一字串）與 `parentId`（最上層填 `null`，子資料夾填父資料夾的 `id`），保留原本階層與順序。若原始資料沒有資料夾，請放進一個預設資料夾（如 `"匯入的書籤"`）。',
    '2. **網址／搜尋代碼解析**（支援 `pathofexile.com`、`pathofexile2.com`、`pathofexile.tw`、`poe.game.qq.com`、`poe.kakaogames.com`、`poe2.kakaogames.com` 及各語言子網域）：',
    '   - `/trade/search/<league>/<endpoint>` → `poeVersion: "Poe1"`、`type: "search"`',
    '   - `/trade/exchange/<league>/<endpoint>` → `poeVersion: "Poe1"`、`type: "exchange"`',
    '   - `/trade2/search/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`、`type: "search"`',
    '   - `/trade2/exchange/poe2/<league>/<endpoint>` → `poeVersion: "Poe2"`、`type: "exchange"`',
    '   - PoE 2 專屬網域（`pathofexile2.com`、`poe2.kakaogames.com`）的 PoE 2 路徑以 `/trade` 開頭而非 `/trade2`（如 `/trade/search/poe2/<league>/<endpoint>`）→ `poeVersion: "Poe2"`',
    `   - 若原始資料無法判斷版本，預設 \`poeVersion\` 為 \`"${defaultPoeVersion}"\`、\`type\` 為 \`"search"\`。`,
    '   - 若網址結尾有 `/live` 請移除；`endpoint` 只保留搜尋代碼（不可含 `/`、`?`、`#` 或空白）。',
    '3. **聯盟（`league`）**：預設一律填 `"Auto"`（自動跟隨目前聯盟），除非我特別指定要固定某個聯盟。',
    '4. **名稱（`name`）**：去除前後空白的非空字串，最多 200 字。',
    '5. **無效或非交易項目**：請略過，並在執行結束後印出轉換筆數與略過清單。',
    '',
    '## 交付方式',
    '- 請撰寫一個 Python 3 轉換腳本（僅使用標準函式庫；若我指定再改用 Node.js），並在我上傳的檔案或提供的本地檔案路徑上**直接執行**，產出 `poexd-bookmarks.json`。',
    '- 驗證產出的 JSON 合法後，直接提供 `poexd-bookmarks.json` 下載連結（網頁版 AI）或輸出檔案路徑（本地 Agent），並回報轉換筆數與略過清單。',
    '- 僅當目前環境無法執行程式碼時，才改為輸出該單檔腳本與執行指令讓我自行在本機執行。',
    '',
    '--- 請上傳舊書籤檔案、貼上部分樣本，或提供本地檔案路徑 ---',
  ].join('\n');
}
