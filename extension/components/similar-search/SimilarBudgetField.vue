<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PREVIEW_BOUND_INPUT_CLASS } from '@/components/sidebar/item-preview/preview-classes';
import { trackNestedMenuOpen } from '@/components/sidebar/stat-domain/nested-menu-guard';
import { t, type I18nKey } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import {
  SIMILAR_BUDGET_CURRENCIES,
  type SimilarBudget,
  type SimilarBudgetCurrency,
} from '@/utils/similar-item-search';
import type { PoeVersion } from '@/utils/trade-context';
import {
  formatOptionalNumber,
  parseDraftNumberInput,
  parseDraftNumberText,
  syncDraftInputText,
} from './draft-rows';

/** 找相似草稿的價格預算：金額（留空為不限）＋官方直購價篩選的通貨選項 */
const {
  budget,
  version = 'poe1',
  disabled = false,
} = defineProps<{
  budget?: SimilarBudget;
  version?: PoeVersion;
  disabled?: boolean;
}>();

const emit = defineEmits<{ update: [budget: SimilarBudget | undefined] }>();

const currencies = computed(() => SIMILAR_BUDGET_CURRENCIES[version]);

/** 還沒填金額時也記住使用者選的通貨，填金額後一起送出 */
const currency = shallowRef<SimilarBudgetCurrency>(budget?.currency ?? 'equivalent');
const amountDraft = shallowRef<string>(formatOptionalNumber(budget?.max));

watch(
  () => budget?.currency,
  (next) => {
    if (next) currency.value = next;
  },
);
watch(
  () => budget?.max,
  (max) => {
    amountDraft.value = formatOptionalNumber(max);
  },
);
watch(currencies, (list) => {
  if (!list.includes(currency.value)) currency.value = 'equivalent';
});

const currencyLabel = (value: SimilarBudgetCurrency): string =>
  t(
    (value === 'equivalent'
      ? `similarSearch.budgetCurrency.equivalent.${version}`
      : `similarSearch.budgetCurrency.${value}`) as I18nKey,
  );

function syncAmountDraft(nextText: string, input: HTMLInputElement | null): void {
  syncDraftInputText(
    amountDraft.value,
    nextText,
    (next) => {
      amountDraft.value = next;
    },
    input,
  );
}

function onAmountInput(payload: string | number): void {
  amountDraft.value = String(payload);
}

function commitAmount(event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const parsed = input ? parseDraftNumberInput(event) : parseDraftNumberText(amountDraft.value);
  if (parsed === 'incomplete' && event.type !== 'blur') return;
  if (parsed === 'invalid' || parsed === 'incomplete') {
    syncAmountDraft(formatOptionalNumber(budget?.max), input);
    return;
  }
  if (parsed === undefined || parsed <= 0) {
    if (budget) emit('update', undefined);
    syncAmountDraft('', input);
    return;
  }
  syncAmountDraft(String(parsed), input);
  if (budget?.max !== parsed || budget?.currency !== currency.value) {
    emit('update', { max: parsed, currency: currency.value });
  }
}

function selectCurrency(value: unknown): void {
  onOpenChange(false);
  const next = currencies.value.find((candidate) => candidate === value);
  if (!next) return;
  currency.value = next;
  if (budget) emit('update', { max: budget.max, currency: next });
}

const isOpen = shallowRef(false);
function onOpenChange(open: boolean): void {
  if (open === isOpen.value) return;
  isOpen.value = open;
  trackNestedMenuOpen(open);
}
onBeforeUnmount(() => onOpenChange(false));

function blurTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}
</script>

<template>
  <div
    class="inline-flex items-center gap-[var(--pxd-space-sm)] justify-self-start"
    data-similar-budget
  >
    <Input
      size="sm"
      type="number"
      inputmode="decimal"
      step="any"
      min="0"
      :class="PREVIEW_BOUND_INPUT_CLASS"
      data-similar-budget-max
      :placeholder="t('similarSearch.budgetPlaceholder')"
      :model-value="amountDraft"
      :disabled="disabled"
      :title="t('similarSearch.budgetTitle')"
      :aria-label="t('similarSearch.budgetTitle')"
      @update:model-value="onAmountInput"
      @change="commitAmount"
      @blur="commitAmount"
      @keydown.enter="runIfNotComposing($event, () => blurTarget($event), { prevent: true })"
    />
    <Select
      :open="isOpen"
      :model-value="currency"
      :disabled="disabled"
      @update:open="onOpenChange"
      @update:model-value="selectCurrency"
    >
      <SelectTrigger
        size="sm"
        data-similar-budget-currency
        :title="t('similarSearch.budgetCurrencyTitle')"
        :aria-label="t('similarSearch.budgetCurrencyTitle')"
      >
        <SelectValue>{{ currencyLabel(currency) }}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectItem
          v-for="option in currencies"
          :key="option"
          :value="option"
          :data-similar-budget-option="option"
          >{{ currencyLabel(option) }}</SelectItem
        >
      </SelectContent>
    </Select>
  </div>
</template>
