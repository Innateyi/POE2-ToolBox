<script setup lang="ts">
/**
 * 搜尋結果看板工具列的「賣家 ≥ N」成對開關控制組：
 * - 左側主按鈕一鍵開關賣家分組模式（與官方頁共用記憶門檻，最低 2）
 * - 右側箭頭展開門檻調整面板（快捷 ≥ 2 / ≥ 3 / ≥ 5 與步進器 min = 2）
 * - 兩個按鈕皆完整保留 Button primitive 的 Theme 圓角／陰影與 Scale 幾何，不做覆寫。
 */
import { shallowRef } from 'vue';
import { ChevronDown, Users } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { t } from '@/utils/i18n';
import ResultBoardThresholdControls from './ResultBoardThresholdControls.vue';

const { active, threshold } = defineProps<{
  /** 賣家分組篩選目前是否開啟 */
  active: boolean;
  /** 記住的門檻值（最低 2） */
  threshold: number;
}>();

const emit = defineEmits<{
  toggle: [];
  selectThreshold: [count: number];
}>();

const open = shallowRef(false);

function handleSelectThreshold(count: number): void {
  emit('selectThreshold', count);
}
</script>

<template>
  <div class="inline-flex shrink-0 items-center gap-[2px]" data-board-seller-filter-split>
    <Button
      :variant="active ? 'default' : 'outline'"
      size="sm"
      class="tabular-nums"
      :aria-pressed="active"
      :title="t('resultBoard.officialFilter.sellerToggleTitle')"
      data-board-seller-filter-toggle
      @click="emit('toggle')"
    >
      <Users />
      {{ t('resultBoard.officialFilter.sellerCountActive', { count: threshold }) }}
    </Button>
    <Popover v-model:open="open">
      <PopoverTrigger as-child>
        <Button
          :variant="active || open ? 'default' : 'outline'"
          size="icon-sm"
          :aria-expanded="open"
          :title="t('resultBoard.officialFilter.sellerCountMenuTitle')"
          :aria-label="t('resultBoard.officialFilter.sellerCountMenuTitle')"
          data-board-min-count-toggle
        >
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        :side-offset="6"
        :collision-padding="8"
        class="w-auto p-[var(--pxd-space-md)]"
        data-board-min-count-popover
      >
        <ResultBoardThresholdControls
          :threshold="threshold"
          :active="active"
          @select="handleSelectThreshold"
        />
      </PopoverContent>
    </Popover>
  </div>
</template>
