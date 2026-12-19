import type {
  SimilarSearchAssets,
  SimilarSearchHost,
  SimilarSearchPage,
  SimilarSessionRpc,
} from '@/entrypoints/content/logic/similar-search-host';
import type { DisposableSimilarTransport } from '@/entrypoints/content/logic/similar-search-transport';
import type { SimilarBatchVisibility } from '@/utils/similar-search-ids';
import type { PoeVersion } from '@/utils/trade-context';
import { englishStatText } from './similar-search-fixtures';

/** 記憶體版的合成批次可見狀態：不碰結果看板讀取的模組狀態，測試之間互不影響 */
export interface FakeBatchVisibility extends SimilarBatchVisibility {
  readonly searchIds: ReadonlySet<string>;
  readonly active: boolean;
}

export function createFakeBatchVisibility(): FakeBatchVisibility {
  const searchIds = new Set<string>();
  let active = false;
  return {
    searchIds,
    get active() {
      return active;
    },
    markSearchId: (searchId) => {
      searchIds.add(searchId);
    },
    setActive: (next) => {
      active = next;
    },
  };
}

export interface FakeSimilarHostParts {
  version?: PoeVersion;
  rpc: SimilarSessionRpc;
  visibility?: SimilarBatchVisibility;
  createTransport: (league: string) => DisposableSimilarTransport;
  assets?: Partial<SimilarSearchAssets>;
  page: Partial<SimilarSearchPage> & Pick<SimilarSearchPage, 'cache'>;
}

/**
 * 記憶體版的找相似 host：測試只給關心的部分，其餘用不會干擾結果的預設
 * （PoE 1、聯盟 Covens、沒有販售狀態、預設偏好、英文 stat 來自 fixture、翻譯回傳 key）
 */
export function createFakeSimilarHost(parts: FakeSimilarHostParts): SimilarSearchHost {
  return {
    version: parts.version ?? 'poe1',
    store: { rpc: parts.rpc, visibility: parts.visibility ?? createFakeBatchVisibility() },
    transport: { create: parts.createTransport },
    assets: { loadEnglishStats: async () => englishStatText, ...parts.assets },
    page: {
      getLeague: () => 'Covens',
      readStatus: async () => undefined,
      readPreferences: () => ({ tolerance: 80, scope: 'category', weaponMode: 'auto' }),
      notify: () => undefined,
      translate: (key) => key,
      ...parts.page,
    },
  };
}
