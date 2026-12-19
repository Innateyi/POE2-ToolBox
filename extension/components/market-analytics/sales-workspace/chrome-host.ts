import { shallowRef } from 'vue';
import { downloadTextFile } from '@/utils/download-file';
import { callMarketAnalytics } from '@/utils/market-analytics/client';
import type { SalesAnalyticsHost, SalesToastTone } from './host';

export interface PageToast {
  readonly id: number;
  readonly message: string;
  readonly tone: SalesToastTone;
}

const TOAST_DURATION_MS = 3500;

/** 市集統計頁的 SalesAnalyticsHost：帳本經 Background，toast 顯示在頁面右下 */
export function createChromeSalesHost() {
  const toasts = shallowRef<PageToast[]>([]);
  let toastSeq = 0;

  const host: SalesAnalyticsHost = {
    listPartitions: () => callMarketAnalytics('listPartitions'),
    listSyncSources: () => callMarketAnalytics('listSyncSources'),
    listRecords: (partition) => callMarketAnalytics('listRecords', partition),
    downloadText: (filename, content, mimeType) =>
      downloadTextFile({ filename, content, mimeType }),
    toast(message, tone = 'default') {
      const id = ++toastSeq;
      toasts.value = [...toasts.value, { id, message, tone }];
      setTimeout(() => {
        toasts.value = toasts.value.filter((toast) => toast.id !== id);
      }, TOAST_DURATION_MS);
    },
    now: () => Date.now(),
  };
  return { host, toasts };
}
