import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { t } from '@/utils/i18n';
import { extensionMessaging } from '@/utils/extension-protocol';
import { callMarketAnalytics } from '@/utils/market-analytics/client';
import {
  isSameLeagueKey,
  partitionKeyString,
  UNIDENTIFIED_ACCOUNT,
  type LeagueKey,
  type SalePartition,
} from '@/utils/market-analytics/sale-record';
import type {
  SaleLedgerStatus,
  SalePollingSettings,
} from '@/utils/market-analytics/sale-ledger-coordinator';
import type { SalesAnalyticsHost } from './sales-workspace/host';
import type { SalesAnalyticsWorkspace } from './sales-workspace/workspace';
import { accountLabel, describeSyncOutcome } from './format';
import { groupStoredLedger, type PartitionSizes } from './ledger-storage';

const CHANGE_DEBOUNCE_MS = 400;

/** 清理匯出檔名段落：保留各語系文字與數字（含中文聯盟與帳號名稱），僅將路徑／檔名不安全字元轉為底線 */
export function sanitizeBackupSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'ledger';
}

/** 狀態類讀取失敗不擋畫面：記錄後以 fallback 顯示「未知」 */
function orFallback<T, F>(promise: Promise<T>, fallback: F, what: string): Promise<T | F> {
  return promise.catch((error: unknown) => {
    console.warn(`[MarketAnalytics] 無法讀取${what}:`, error);
    return fallback;
  });
}

export type LedgerWorkspacePort = Pick<
  SalesAnalyticsWorkspace,
  'partition' | 'partitions' | 'syncPartition' | 'reload' | 'refreshPartitions' | 'selectPartition'
>;

export type LedgerHostPort = Pick<SalesAnalyticsHost, 'toast' | 'now' | 'downloadText'>;

/**
 * 市集統計頁的帳本管理：同步狀態與立即同步、自動同步設定、未辨識帳號合併、
 * 已存資料（各聯盟各帳號的筆數）與逐聯盟、逐帳號刪除、備份還原。
 * Background 廣播變動時重新整理 Workspace。
 */
export function useLedgerManagement(workspace: LedgerWorkspacePort, host: LedgerHostPort) {
  const status = shallowRef<SaleLedgerStatus | null>(null);
  const settings = shallowRef<SalePollingSettings | null>(null);
  const usageBytes = shallowRef<number | null>(null);
  const isSyncing = shallowRef(false);

  const unidentified = computed(() => {
    const current = workspace.partition.value;
    if (!current) return null;
    return (
      workspace.partitions.value.find(
        (entry) => entry.account === UNIDENTIFIED_ACCOUNT && isSameLeagueKey(entry, current),
      ) ?? null
    );
  });

  /** 未辨識紀錄可合併到同聯盟中已辨識的帳號 */
  const mergeTargets = computed(() => {
    const current = workspace.partition.value;
    if (!current) return [];
    return workspace.partitions.value
      .filter((entry) => entry.account !== UNIDENTIFIED_ACCOUNT && isSameLeagueKey(entry, current))
      .map((entry) => entry.account);
  });

  /**
   * 各分區紀錄大小要讀過全部紀錄才量得到，所以只在資料抽屜開著時量：
   * 抽屜呼叫 trackSizes 開始量，之後每次重新整理一起更新，關掉後停止。
   */
  const partitionSizes = shallowRef<PartitionSizes>(null);
  let sizeTrackers = 0;
  let sizeSeq = 0;
  const refreshSizes = async () => {
    const seq = ++sizeSeq;
    const next = await orFallback(callMarketAnalytics('partitionSizes'), null, '各分區大小');
    if (seq === sizeSeq && next) partitionSizes.value = next;
  };
  const trackSizes = () => {
    sizeTrackers += 1;
    void refreshSizes();
    let tracking = true;
    return () => {
      if (tracking) sizeTrackers -= 1;
      tracking = false;
      // 抽屜關掉後不留舊的大小，下次打開時不會在新的筆數旁顯示過時的 MB
      if (sizeTrackers === 0) {
        sizeSeq += 1;
        partitionSizes.value = null;
      }
    };
  };

  /** 資料抽屜列出的已存資料：所有版本、聯盟、帳號，與目前檢視的分區無關 */
  const stored = computed(() =>
    groupStoredLedger(workspace.partitions.value, partitionSizes.value),
  );

  // 看「全部帳號」時同步狀態與額度是分頁上登入的帳號；不能同步時沒有狀態
  let statusSeq = 0;
  const refreshStatus = async () => {
    const seq = ++statusSeq;
    const current = workspace.syncPartition.value;
    const next = current
      ? await orFallback(callMarketAnalytics('status', current), null, '同步狀態')
      : null;
    if (seq === statusSeq) status.value = next;
  };

  const refreshMeta = async () => {
    const [nextSettings, usage] = await Promise.all([
      orFallback(callMarketAnalytics('getSettings'), null, '自動同步設定'),
      orFallback(callMarketAnalytics('usage'), null, '儲存用量'),
    ]);
    settings.value = nextSettings;
    usageBytes.value = usage?.bytes ?? null;
  };

  const refreshAll = async () => {
    await workspace.refreshPartitions();
    await Promise.all([
      refreshStatus(),
      refreshMeta(),
      ...(sizeTrackers > 0 ? [refreshSizes()] : []),
    ]);
  };

  watch(
    () =>
      workspace.syncPartition.value ? partitionKeyString(workspace.syncPartition.value) : null,
    () => void refreshStatus(),
  );

  let debounce: ReturnType<typeof setTimeout> | undefined;
  const stopChanges = extensionMessaging.onMessage('marketAnalytics:change', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void refreshAll(), CHANGE_DEBOUNCE_MS);
  });
  onScopeDispose(() => {
    clearTimeout(debounce);
    stopChanges();
  });

  const run = async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await action();
    } catch (error) {
      host.toast(
        t('marketAnalytics.error', {
          message: error instanceof Error ? error.message : String(error),
        }),
        'error',
      );
      return undefined;
    }
  };

  const downloadBackup = async (
    scope: Parameters<typeof callMarketAnalytics<'exportBackup'>>[1],
    slugs: readonly string[],
  ) => {
    const backup = await run(() => callMarketAnalytics('exportBackup', scope));
    if (!backup) return;
    const stamp = new Date(host.now()).toISOString().slice(0, 10);
    const suffix = slugs.map(sanitizeBackupSlug).join('-');
    const filename = suffix
      ? `poexd-market-analytics-${suffix}-${stamp}.json`
      : `poexd-market-analytics-${stamp}.json`;
    host.downloadText(filename, JSON.stringify(backup), 'application/json');
  };

  return {
    status,
    settings,
    usageBytes,
    isSyncing,
    trackSizes,
    unidentified,
    mergeTargets,
    stored,
    refreshAll,

    async syncNow() {
      const current = workspace.partition.value;
      if (!current || isSyncing.value) return;
      isSyncing.value = true;
      try {
        const outcome = await run(() =>
          callMarketAnalytics('syncNow', {
            gameVersion: current.gameVersion,
            realm: current.realm,
            league: current.league,
          }),
        );
        if (outcome) {
          const { message, tone } = describeSyncOutcome(outcome);
          host.toast(message, tone);
          // 僅從未辨識帳號補齊成已登入帳號；不主動跳離使用者正在檢視的其他帳號
          if (
            outcome.ok &&
            current.account === UNIDENTIFIED_ACCOUNT &&
            outcome.partition.account !== current.account
          ) {
            await workspace.selectPartition(outcome.partition);
          }
        }
        await refreshStatus();
      } finally {
        isSyncing.value = false;
      }
    },

    async updateSettings(next: SalePollingSettings) {
      const saved = await run(() => callMarketAnalytics('setSettings', next));
      if (saved) settings.value = saved;
    },

    async mergeInto(account: string) {
      const source = unidentified.value;
      if (!source) return;
      const moved = await run(() =>
        callMarketAnalytics('mergeUnidentified', {
          league: { gameVersion: source.gameVersion, realm: source.realm, league: source.league },
          account,
        }),
      );
      if (moved !== undefined) {
        host.toast(t('marketAnalytics.unidentified.merged', { count: moved }), 'success');
        await refreshAll();
      }
    },

    /** 刪除整個聯盟（所有帳號） */
    async deleteLeague(league: LeagueKey) {
      const deleted = await run(() =>
        callMarketAnalytics('deleteLeague', {
          gameVersion: league.gameVersion,
          realm: league.realm,
          league: league.league,
        }),
      );
      if (deleted !== undefined) {
        host.toast(t('marketAnalytics.settings.deleted', { count: deleted }), 'success');
        await refreshAll();
      }
    },

    /** 只刪除一個帳號在這個聯盟的紀錄 */
    async deletePartition(partition: SalePartition) {
      const { gameVersion, realm, league, account } = partition;
      const deleted = await run(() =>
        callMarketAnalytics('deletePartition', { gameVersion, realm, league, account }),
      );
      if (deleted !== undefined) {
        host.toast(t('marketAnalytics.settings.deleted', { count: deleted }), 'success');
        await refreshAll();
      }
    },

    async clearLedger() {
      const deleted = await run(() => callMarketAnalytics('clearLedger'));
      if (deleted !== undefined) {
        host.toast(t('marketAnalytics.settings.deleted', { count: deleted }), 'success');
        await refreshAll();
      }
    },

    async exportBackup() {
      await downloadBackup(undefined, []);
    },

    /** 匯出單一聯盟（含所有帳號與對應匯率快取），使用同一份標準 JSON 備份格式 */
    async exportLeague(league: LeagueKey) {
      await downloadBackup(
        {
          kind: 'league',
          league: {
            gameVersion: league.gameVersion,
            realm: league.realm,
            league: league.league,
          },
        },
        [league.league],
      );
    },

    /** 匯出單一帳號在該聯盟的紀錄（含對應聯盟匯率快取），使用同一份標準 JSON 備份格式 */
    async exportPartition(partition: SalePartition) {
      await downloadBackup(
        {
          kind: 'partition',
          partition: {
            gameVersion: partition.gameVersion,
            realm: partition.realm,
            league: partition.league,
            account: partition.account,
          },
        },
        [partition.league, accountLabel(partition.account)],
      );
    },

    async importBackup(file: File) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        host.toast(t('marketAnalytics.settings.backupInvalid'), 'error');
        return;
      }
      const outcome = await run(() => callMarketAnalytics('importBackup', { backup: parsed }));
      if (!outcome) return;
      if (!outcome.ok) {
        host.toast(t('marketAnalytics.settings.backupInvalid'), 'error');
        return;
      }
      host.toast(
        t('marketAnalytics.settings.backupImported', {
          inserted: outcome.inserted,
          skipped: outcome.skipped,
        }),
        'success',
      );
      await refreshAll();
    },
  };
}

export type LedgerManagement = ReturnType<typeof useLedgerManagement>;
