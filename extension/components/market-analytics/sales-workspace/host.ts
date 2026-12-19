import type { SalePartitionSummary } from '@/utils/market-analytics/ledger-store';
import type { SaleSyncSource } from '@/utils/market-analytics/sale-ledger-coordinator';
import type { SalePartition, SaleRecord } from '@/utils/market-analytics/sale-record';

export type SalesToastTone = 'default' | 'success' | 'error';

/**
 * SalesAnalyticsWorkspace 的瀏覽器邊界：帳本讀取（經 Background）、下載與頁面提示。
 * 遊戲資料的詞綴分析與翻譯不經過這裡，由 `SaleModAnalyzer` 以工作區選項傳入。
 */
export interface SalesAnalyticsHost {
  listPartitions(): Promise<SalePartitionSummary[]>;
  /** 開著的官方市集分頁（版本、伺服器、帳號）與它們的官方聯盟清單 */
  listSyncSources(): Promise<SaleSyncSource[]>;
  listRecords(partition: SalePartition): Promise<SaleRecord[]>;
  downloadText(filename: string, content: string, mimeType: string): void;
  toast(message: string, tone?: SalesToastTone): void;
  now(): number;
}
