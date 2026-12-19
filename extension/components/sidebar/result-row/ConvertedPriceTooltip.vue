<script setup lang="ts">
/**
 * 換算價（Converted Price）的懸停對照卡（釘選與看板共用）：
 * 每種主要通貨一行（圖示、金額、名稱），最下方為匯率來源；沒有內容時只渲染觸發元素。
 */
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ConvertedPriceBreakdown } from '@/utils/converted-price-tooltip';

defineProps<{
  breakdown?: ConvertedPriceBreakdown;
}>();
</script>

<template>
  <Tooltip v-if="breakdown">
    <TooltipTrigger as-child>
      <slot />
    </TooltipTrigger>
    <TooltipContent data-converted-price-tooltip class="flex flex-col gap-[var(--pxd-space-xs)]">
      <span
        v-for="row in breakdown.rows"
        :key="row.currency"
        class="flex items-center gap-[var(--pxd-space-xs)] whitespace-nowrap tabular-nums"
        data-converted-price-tooltip-row
      >
        <img
          :src="row.icon"
          alt=""
          class="size-[var(--control-icon-lg)] shrink-0 object-contain"
          referrerpolicy="no-referrer"
          draggable="false"
        />
        {{ row.amount }} {{ row.label }}
      </span>
      <span
        class="border-t border-border pt-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
      >
        {{ breakdown.source }}
      </span>
    </TooltipContent>
  </Tooltip>
  <slot v-else />
</template>
