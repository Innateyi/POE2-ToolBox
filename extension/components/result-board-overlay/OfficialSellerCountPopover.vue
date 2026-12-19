<script setup lang="ts">
/**
 * 官方結果數列「賣家數量」箭頭開啟的浮動面板：
 * 提供快捷門檻（≥ 2／≥ 3／≥ 5 件）與步進微調，點選即刻直接過濾官方結果列。
 */
import { X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import ResultBoardThresholdControls from '@/components/sidebar/result-board/ResultBoardThresholdControls.vue';
import { t } from '@/utils/i18n';

const { minCount, sellerCount, matchedCount, totalCount, active } = defineProps<{
  minCount: number;
  /** 符合目前門檻的賣家數 */
  sellerCount: number;
  matchedCount: number;
  totalCount: number;
  /** 官方賣家數量篩選目前是否開啟 */
  active: boolean;
}>();

const emit = defineEmits<{
  'update:minCount': [value: number];
  close: [];
}>();
</script>

<template>
  <section
    class="flex w-auto min-w-[min(var(--pxd-result-board-seller-popover-width,260px),calc(100vw-16px))] max-w-[calc(100vw-16px)] flex-col gap-[var(--pxd-space-sm)] rounded-md border border-border bg-popover p-[var(--pxd-space-md)] text-popover-foreground shadow-xl"
    role="dialog"
    :aria-label="t('resultBoard.officialFilter.sellerCount')"
    data-board-official-seller-count-popover
  >
    <header class="flex items-center justify-between gap-[var(--pxd-space-sm)]">
      <span class="text-[length:var(--pxd-font-body)] font-semibold text-foreground">
        {{ t('resultBoard.officialFilter.sellerCount') }}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground"
        :title="t('resultBoard.officialFilter.close')"
        :aria-label="t('resultBoard.officialFilter.close')"
        data-board-official-popover-close
        @click="emit('close')"
      >
        <X />
      </Button>
    </header>

    <ResultBoardThresholdControls
      :threshold="minCount"
      :active="active"
      preset-attr="data-board-official-seller-preset"
      @select="emit('update:minCount', $event)"
    />

    <p
      v-if="totalCount === 0"
      class="m-0 text-[length:var(--pxd-font-micro)] text-muted-foreground"
      data-board-official-seller-summary
    >
      {{ t('resultBoard.officialFilter.noResultsHint') }}
    </p>
    <p
      v-else-if="active"
      class="m-0 text-[length:var(--pxd-font-micro)] tabular-nums text-muted-foreground"
      data-board-official-seller-summary
    >
      {{
        t('resultBoard.officialFilter.sellerMatchedSummary', {
          sellers: sellerCount,
          matched: matchedCount,
          total: totalCount,
        })
      }}
    </p>
  </section>
</template>
