<script setup lang="ts">
import { Download, Trash2 } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import type { LeagueKey, SalePartition } from '@/utils/market-analytics/sale-record';
import { accountLabel, formatMegabytes, sourceLabel } from './format';
import type { StoredAccount, StoredLeague, StoredSource } from './ledger-storage';

/**
 * 已存資料樹狀清單：依「遊戲版本／伺服器 → 聯盟 → 帳號」列出筆數與紀錄大小，
 * 每個聯盟與帳號都支援單獨匯出標準 JSON 備份（匯入時自動去重合併）與確認刪除。
 */
const { stored } = defineProps<{ stored: readonly StoredSource[] }>();
const emit = defineEmits<{
  exportLeague: [league: LeagueKey];
  exportPartition: [partition: SalePartition];
  deleteLeague: [league: LeagueKey];
  deletePartition: [partition: SalePartition];
}>();

const confirmLeague = (source: StoredSource, entry: StoredLeague) => {
  const message = t('marketAnalytics.settings.deleteLeagueConfirm', {
    league: entry.league.league,
    source: sourceLabel(source),
    count: entry.count,
  });
  if (window.confirm(message)) emit('deleteLeague', entry.league);
};
const confirmAccount = (source: StoredSource, entry: StoredAccount) => {
  const message = t('marketAnalytics.settings.deleteAccountConfirm', {
    account: accountLabel(entry.partition.account),
    league: entry.partition.league,
    source: sourceLabel(source),
    count: entry.count,
  });
  if (window.confirm(message)) emit('deletePartition', entry.partition);
};

/** 「12 筆 · 0.34 MB」；大小還沒量到時只顯示筆數 */
const amountText = (entry: Pick<StoredAccount, 'count' | 'bytes'>) =>
  [
    t('marketAnalytics.settings.storedCount', { count: entry.count }),
    ...(entry.bytes === undefined ? [] : [formatMegabytes(entry.bytes)]),
  ].join(' · ');

const COUNT = 'shrink-0 text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground';
</script>

<template>
  <p
    v-if="stored.length === 0"
    data-ma-stored-empty
    class="m-0 py-2 text-[length:var(--pxd-font-caption)] text-muted-foreground"
  >
    {{ t('marketAnalytics.settings.storedEmpty') }}
  </p>
  <div
    v-for="source in stored"
    :key="source.key"
    data-ma-stored-source
    class="flex flex-col border border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-base)]"
  >
    <div
      class="flex items-center justify-between gap-3 border-b border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-cell)] px-3 py-2"
    >
      <span class="font-medium text-[var(--pxd-o-title,var(--foreground))]">{{
        sourceLabel(source)
      }}</span>
      <span :class="COUNT" data-ma-stored-amount>{{ amountText(source) }}</span>
    </div>
    <ul class="m-0 flex list-none flex-col divide-y divide-[var(--pxd-o-divider-soft)] p-0">
      <li
        v-for="entry in source.leagues"
        :key="entry.key"
        data-ma-stored-league
        class="px-3 py-2.5"
      >
        <div class="flex items-center gap-2">
          <span
            class="min-w-0 flex-1 truncate font-medium text-foreground"
            :title="entry.league.league"
            >{{ entry.league.league }}</span
          >
          <span :class="COUNT" data-ma-stored-amount>{{ amountText(entry) }}</span>
          <span class="flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground hover:text-[var(--pxd-o-title,var(--foreground))]"
              :aria-label="
                t('marketAnalytics.settings.exportLeague', { league: entry.league.league })
              "
              :title="t('marketAnalytics.settings.exportLeague', { league: entry.league.league })"
              data-ma-export-league
              @click="emit('exportLeague', entry.league)"
            >
              <Download aria-hidden="true" />
            </Button>
            <Button
              variant="ghost-destructive"
              size="icon-sm"
              :aria-label="
                t('marketAnalytics.settings.deleteLeague', { league: entry.league.league })
              "
              :title="t('marketAnalytics.settings.deleteLeague', { league: entry.league.league })"
              data-ma-delete-league
              @click="confirmLeague(source, entry)"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </span>
        </div>

        <ul
          class="m-0 mt-1.5 flex list-none flex-col gap-0.5 border-l-2 border-[var(--pxd-o-divider)] p-0 pl-2.5"
        >
          <li
            v-for="account in entry.accounts"
            :key="account.partition.account"
            data-ma-stored-account
            class="flex items-center gap-2 text-[length:var(--pxd-font-caption)] text-muted-foreground"
          >
            <span class="min-w-0 flex-1 truncate" :title="accountLabel(account.partition.account)">
              {{ accountLabel(account.partition.account) }}
            </span>
            <span :class="COUNT" data-ma-stored-amount>{{ amountText(account) }}</span>
            <span class="flex shrink-0 items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground hover:text-[var(--pxd-o-title,var(--foreground))]"
                :aria-label="
                  t('marketAnalytics.settings.exportAccount', {
                    account: accountLabel(account.partition.account),
                  })
                "
                :title="
                  t('marketAnalytics.settings.exportAccount', {
                    account: accountLabel(account.partition.account),
                  })
                "
                data-ma-export-account
                @click="emit('exportPartition', account.partition)"
              >
                <Download aria-hidden="true" />
              </Button>
              <Button
                variant="ghost-destructive"
                size="icon-sm"
                :aria-label="
                  t('marketAnalytics.settings.deleteAccount', {
                    account: accountLabel(account.partition.account),
                  })
                "
                :title="
                  t('marketAnalytics.settings.deleteAccount', {
                    account: accountLabel(account.partition.account),
                  })
                "
                data-ma-delete-account
                @click="confirmAccount(source, account)"
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </span>
          </li>
        </ul>
      </li>
    </ul>
  </div>
</template>
