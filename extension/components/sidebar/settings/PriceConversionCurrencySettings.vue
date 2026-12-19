<script setup lang="ts">
/** 價格換算的子設定：換算單位（Conversion Currency，見 GLOSSARY.md），依遊戲版本列出可選幣別 */
import { computed } from 'vue';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/utils/i18n';
import {
  getConversionCurrencyOptions,
  getPriceComparisonCurrency,
  type ConversionCurrency,
} from '@/utils/price-comparison';
import type { PoeVersion } from '@/utils/trade-context';
import SettingsRow from './SettingsRow.vue';
import SettingsSubgroup from './SettingsSubgroup.vue';

const { currency, version } = defineProps<{
  currency: ConversionCurrency;
  version: PoeVersion;
}>();

const emit = defineEmits<{
  'update:currency': [value: ConversionCurrency];
}>();

const options = computed(() =>
  getConversionCurrencyOptions(version).map((value) => ({
    value,
    label:
      value === 'auto'
        ? t('settings.priceConversionCurrency.auto')
        : t(getPriceComparisonCurrency(value, version).labelKey),
  })),
);

/** PoE 1 沒有崇高石選項：已存的值不在清單內時視為自動 */
const selected = computed(() =>
  options.value.some((opt) => opt.value === currency) ? currency : 'auto',
);

const handleChange = (value: unknown) => {
  const next = Array.isArray(value) ? value[0] : value;
  const match = options.value.find((opt) => opt.value === next);
  if (match && match.value !== currency) emit('update:currency', match.value);
};
</script>

<template>
  <SettingsSubgroup
    :extra-texts="[t('settings.priceComparison.label')]"
    data-settings-group="price-conversion-options"
    class="flex flex-col gap-[var(--pxd-space-sm)] pl-[var(--pxd-space-md)]"
  >
    <SettingsRow
      :label="t('settings.priceConversionCurrency.label')"
      :details="t('settings.priceConversionCurrency.tooltip')"
      :keywords="options.map((opt) => opt.label)"
      layout="stack"
    >
      <ToggleGroup
        type="single"
        variant="outline"
        :model-value="selected"
        data-test="price-conversion-currency"
        class="w-full"
        @update:model-value="handleChange"
      >
        <ToggleGroupItem
          v-for="opt in options"
          :key="opt.value"
          :value="opt.value"
          :aria-label="opt.label"
          size="sm"
          class="flex-1"
        >
          {{ opt.label }}
        </ToggleGroupItem>
      </ToggleGroup>
    </SettingsRow>
  </SettingsSubgroup>
</template>
