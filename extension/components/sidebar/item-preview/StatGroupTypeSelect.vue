<script setup lang="ts">
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { STAT_GROUP_TYPE_LABELS } from '@/components/injected/criteria-overlay-labels';
import { isStatGroupType, type StatGroupType } from '@/utils/trade-query-tuning';
import { PREVIEW_COMPACT_SELECT_CLASS } from './preview-classes';

/**
 * 詞綴群組類別的下拉選單（且、非、若、計數、加權總和），名稱同市集。
 * PoB 物品預覽只提供且／計數，搜尋預覽提供全部類別。額外屬性套在觸發鈕上。
 */
defineOptions({ inheritAttrs: false });

const {
  type,
  options,
  disabled = false,
} = defineProps<{
  type: StatGroupType | (string & {});
  options: readonly (StatGroupType | (string & {}))[];
  disabled?: boolean;
}>();

const emit = defineEmits<{ select: [type: StatGroupType] }>();

const labelOf = (groupType: string) => STAT_GROUP_TYPE_LABELS[groupType] ?? groupType;

function onSelect(value: unknown): void {
  const nextType = String(value);
  if (nextType !== type && options.includes(nextType) && isStatGroupType(nextType)) {
    emit('select', nextType);
  }
}
</script>

<template>
  <Select :model-value="type" :disabled="disabled" @update:model-value="onSelect">
    <SelectTrigger
      size="sm"
      :class="[PREVIEW_COMPACT_SELECT_CLASS, 'font-semibold']"
      v-bind="$attrs"
    >
      <SelectValue>{{ labelOf(type) }}</SelectValue>
    </SelectTrigger>
    <SelectContent>
      <SelectItem v-for="option in options" :key="option" :value="option">
        {{ labelOf(option) }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
