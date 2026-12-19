<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { t } from '@/utils/i18n';
import LedgerSettingsPanel from './LedgerSettingsPanel.vue';
import type { LedgerManagement } from './useLedgerManagement';

/** 同步與資料的設定抽屜：從右側滑出、背景變暗，寬度足以從容容納聯盟／帳號的匯出與刪除操作 */
defineProps<{ ledger: LedgerManagement }>();
const open = defineModel<boolean>('open', { required: true });
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      placement="inset"
      data-ma-settings-drawer
      class="pxd-scrollbar inset-y-0 right-0 flex h-full w-[480px] max-w-[calc(100vw-48px)] flex-col gap-0 overflow-y-auto rounded-none border-0 border-l p-0 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
      overlay-class="bg-black/50"
    >
      <header class="ma-chrome-bar border-b px-6 py-4 pr-12">
        <DialogTitle class="ma-heading m-0 text-[length:var(--pxd-font-heading)]">
          {{ t('marketAnalytics.settings.title') }}
        </DialogTitle>
        <DialogDescription
          class="m-0 mt-1 text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          {{ t('marketAnalytics.privacyNote') }}
        </DialogDescription>
      </header>
      <div class="flex flex-1 flex-col p-5">
        <LedgerSettingsPanel :ledger="ledger" />
      </div>
    </DialogContent>
  </Dialog>
</template>
