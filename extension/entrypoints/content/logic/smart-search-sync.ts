import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import { setSmartSearchEnabled } from '@/utils/smart-search-dom';
import { serializePinyinTable } from '@/utils/smart-search-phonetic';
import { loadSmartSearchPinyinTable } from '@/utils/smart-search-pinyin-loader';

/**
 * 把 Smart Search 開關同步到 `<html>`，開啟時載入拼音對照表並送到主世界（ADR-0024 第 4 級）。
 * 主世界腳本可能比對照表晚安裝，所以每次 `poexd-history-changed`（主世界安裝時也會發出）都重送；
 * 主世界遇到相同內容不會重建索引。
 */
const whenIdle = (task: () => void) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 3000 });
  else setTimeout(task, 0);
};

function createSmartSearchSync(doc: Document) {
  let enabled = false;
  let tableJson: string | null = null;
  const send = () => {
    if (enabled && tableJson) dispatchPoeEvent('poexd-smart-search-pinyin-table', tableJson);
  };
  listenPoeEvent('poexd-history-changed', send);

  return (next: boolean) => {
    enabled = next;
    setSmartSearchEnabled(doc, next);
    if (!next || tableJson) {
      send();
      return;
    }
    // 等瀏覽器閒置再載入，不拖慢官方頁面；載入器本身只載入一次，重複呼叫會拿到同一個結果
    whenIdle(() => {
      void loadSmartSearchPinyinTable().then((loaded) => {
        if (loaded) tableJson = serializePinyinTable(loaded.table);
        send();
      });
    });
  };
}

let pageSmartSearchSync: ((enabled: boolean) => void) | null = null;

/** 預設的 runtime 依賴；測試以 `ContentPageRuntimeDeps.syncSmartSearchEnabled` 替換 */
export function syncSmartSearchEnabled(enabled: boolean): void {
  pageSmartSearchSync ??= createSmartSearchSync(document);
  pageSmartSearchSync(enabled);
}
