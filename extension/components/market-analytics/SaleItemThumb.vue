<script setup lang="ts">
/**
 * 售出紀錄／營收排行／單品檢視共用的物品縮圖槽：有官方圖示時使用深色圖示槽（--pxd-o-icon-well），
 * 在深／淺主題下都能托出官方物品圖；缺少圖示時顯示安靜的框槽，不留空白灰塊。
 */
const { src, size = 'default' } = defineProps<{
  src?: string;
  size?: 'sm' | 'default' | 'lg';
}>();

const SIZE_CLASS: Readonly<Record<'sm' | 'default' | 'lg', string>> = {
  sm: 'size-6 p-[2px]',
  default: 'size-[var(--control-height-default)] p-[2px]',
  lg: 'size-10 p-1',
};
</script>

<template>
  <span
    aria-hidden="true"
    class="flex shrink-0 items-center justify-center"
    :class="[
      SIZE_CLASS[size],
      src ? 'ma-icon-well' : 'border border-[var(--pxd-o-divider-soft)] bg-[var(--pxd-o-well)]',
    ]"
  >
    <img
      v-if="src"
      :src="src"
      alt=""
      data-ma-item-thumb
      class="max-h-full max-w-full object-contain"
      loading="lazy"
      referrerpolicy="no-referrer"
      draggable="false"
    />
    <span v-else class="size-1.5 bg-[var(--pxd-o-divider)]" />
  </span>
</template>
