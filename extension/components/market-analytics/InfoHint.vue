<script setup lang="ts">
import { Info } from '@lucide/vue';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * 區塊標題旁的說明圖示：較長的操作說明與計算方式收在提示框裡，滑過或用鍵盤聚焦才顯示，
 * 讓畫面只留下資料本身。
 */
const { text, label } = defineProps<{
  text: string;
  /** 圖示的無障礙名稱（例如「售價走勢說明」） */
  label: string;
}>();
</script>

<template>
  <Tooltip :delay-duration="150">
    <TooltipTrigger as-child>
      <button
        type="button"
        class="inline-flex shrink-0 cursor-help items-center border-0 bg-transparent p-1 align-middle text-muted-foreground transition-colors hover:text-[var(--pxd-o-title,var(--foreground))] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
        :aria-label="label"
        data-ma-info-hint
      >
        <Info class="size-3.5" aria-hidden="true" />
      </button>
    </TooltipTrigger>
    <TooltipContent side="bottom" align="start" class="max-w-[360px] whitespace-pre-line">
      {{ text }}
    </TooltipContent>
  </Tooltip>
</template>
