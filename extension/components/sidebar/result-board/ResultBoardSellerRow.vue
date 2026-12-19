<script setup lang="ts">
/**
 * 看板賣家清單的一位賣家：以件數與總價為第一視覺錨點，賣家角色／帳號為靜音次要識別。
 * 收合時標題列提供一鍵前往藏身處；展開多頁賣家時，由各倉庫分頁列各自提供「前往分頁」與倉庫搜尋 Regex。
 */
import { computed } from 'vue';
import { ChevronDown, ChevronUp, EyeOff, Home, Loader2 } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import type { PriceTotal, SellerSummary } from '@/utils/result-board/board-projection';
import type { BoardMark } from '@/utils/result-board/board-session';
import BoardCurrencyAmount from './BoardCurrencyAmount.vue';
import BoardTotalAmount from './BoardTotalAmount.vue';
import ResultBoardStashGroup from './ResultBoardStashGroup.vue';
import { useResultBoardContext } from './result-board-context';
import { buildSellerStashSections, type StashSection } from './stash-section';
import { EMPTY_SELLER_MARKS, sliceEntriesRecord } from './useBoardSelection';
import { formatAmount } from './result-board-format';

const props = defineProps<{
  seller: SellerSummary;
  marks: Readonly<Record<string, BoardMark>>;
  pickedEntries: readonly BoardEntry[];
  pickedTotal: PriceTotal;
  travelStates: Readonly<Record<string, 'refreshing' | 'traveling'>>;
}>();

const open = defineModel<boolean>('expanded', { default: false });

const board = useResultBoardContext();
const { rates, currencies, conversionCurrency } = board;

function toggleOpen(): void {
  open.value = !open.value;
}

/** 僅抽取本賣家項目的標記並維持參考穩定，避免外層傳入全域 marks 時跨賣家重算分區與 regex */
const sellerMarks = computed<Readonly<Record<string, BoardMark>>>((previous) =>
  sliceEntriesRecord(props.seller.entries, props.marks, previous, EMPTY_SELLER_MARKS),
);

/** 直接由本賣家已穩定的 `pickedEntries` 衍生勾選集合，完全不訂閱全域 unpickedIds／marks */
const sellerPickedIdSet = computed<ReadonlySet<string>>(
  () => new Set(props.pickedEntries.map((entry) => entry.id)),
);

const isLocalPicked = (entry: BoardEntry): boolean => sellerPickedIdSet.value.has(entry.id);

/** 展開後按需依價格由低到高（無法比較時維持官方順序）並依倉庫分頁分區，已售出沉底 */
const stashSections = computed<StashSection[]>(() => {
  if (!open.value) return [];
  const localMarks = sellerMarks.value;
  const localPicked = sellerPickedIdSet.value;
  const checkPicked = (entry: BoardEntry) => localPicked.has(entry.id);
  return buildSellerStashSections({
    seller: props.seller,
    rates: rates.value,
    marks: localMarks,
    isPicked: checkPicked,
    regexForEntries: (entries) =>
      board.stashRegexForEntries(entries, { marks: localMarks, isPicked: checkPicked }),
  });
});

const sellerDisplayName = computed(() => props.seller.character || props.seller.account);

const sellerIdentityTitle = computed(() =>
  props.seller.character && props.seller.character !== props.seller.account
    ? `${props.seller.character} (${props.seller.account})`
    : props.seller.account,
);

const extraMeta = computed(() =>
  [
    props.seller.stashTabCount > 1
      ? t('resultBoard.seller.stashTabs', { count: props.seller.stashTabCount })
      : '',
    props.seller.soldCount > 0 && !props.seller.allSold
      ? t('resultBoard.seller.soldCount', { count: props.seller.soldCount })
      : '',
  ].filter(Boolean),
);

const isSameRangeValue = computed(() => {
  const value = props.seller.priceRange;
  return (
    value !== undefined &&
    value.min.currency === value.max.currency &&
    formatAmount(value.min.amount) === formatAmount(value.max.amount)
  );
});

const totalPrefix = computed(() => t('resultBoard.seller.total', { total: '' }).trim());
const pickedPrefix = computed(() =>
  t('resultBoard.seller.picked', { count: props.pickedEntries.length, total: '' }).trim(),
);
/** 全部可直購的都勾選時，勾選總價等於標題列的總價，不必再顯示一次 */
const showPickedSummary = computed(
  () =>
    props.seller.instantBuyoutCount > 0 &&
    props.pickedEntries.length !== props.seller.instantBuyoutCount,
);
const sellerBusy = computed(() =>
  props.seller.entries.some((entry) => Boolean(props.travelStates[entry.id])),
);

/** 展開且為多頁賣家時，由各倉庫分頁列各自提供「前往分頁」，避免標題列重複 */
const showHeaderTravel = computed(() => !(open.value && stashSections.value.length > 1));

const visited = computed(() =>
  props.seller.entries.some((entry) => sellerMarks.value[entry.id] === 'visited'),
);

const allSold = computed(
  () =>
    props.seller.allSold ||
    (props.seller.entries.length > 0 &&
      props.seller.entries.every((entry) => sellerMarks.value[entry.id] === 'sold')),
);
</script>

<template>
  <li
    class="pxd-board-seller-row overflow-hidden rounded-md border bg-card"
    :class="[
      open ? 'border-foreground/25 shadow-sm' : 'border-border hover:border-border/80',
      allSold ? 'opacity-60' : '',
    ]"
    :data-board-seller="seller.account"
    :data-board-seller-visited="visited ? '' : undefined"
    :data-board-seller-sold="allSold ? '' : undefined"
  >
    <div
      class="group/header relative flex cursor-pointer items-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] transition-colors hover:bg-muted/40"
      :class="open ? 'bg-muted/20' : ''"
      @click="toggleOpen"
    >
      <button
        type="button"
        class="flex min-w-0 flex-1 flex-col items-start gap-[var(--pxd-space-xs)] border-0 bg-transparent p-0 text-left outline-none cursor-pointer focus-visible:ring-1 focus-visible:ring-ring"
        :aria-expanded="open"
        data-board-seller-toggle
        @click.stop="toggleOpen"
      >
        <!-- 第一行：件數與總價為主決策資訊（永不被長帳號名擠掉） -->
        <span
          class="flex w-full min-w-0 flex-wrap items-baseline gap-x-[var(--pxd-space-sm)] gap-y-[var(--pxd-space-xs)]"
        >
          <span
            class="shrink-0 text-[length:var(--pxd-font-section-title)] font-semibold leading-snug tabular-nums text-foreground"
            data-board-seller-count
            >{{ t('resultBoard.seller.instantCount', { count: seller.instantBuyoutCount }) }}</span
          >
          <span
            class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] font-medium text-foreground/90 tabular-nums"
            data-board-seller-total
          >
            <span class="text-muted-foreground">{{ totalPrefix }}</span>
            <BoardTotalAmount
              :total="seller.total"
              :currencies="currencies"
              :rates="rates"
              :conversion-currency="conversionCurrency"
            />
          </span>
          <span
            v-if="allSold"
            class="shrink-0 text-[length:var(--pxd-font-micro)] font-medium text-destructive"
            data-board-seller-mark
            >{{ t('common.sold') }}</span
          >
          <span
            v-else-if="visited"
            class="shrink-0 text-[length:var(--pxd-font-micro)] font-medium text-primary"
            data-board-seller-mark
            >{{ t('resultBoard.mark.visited') }}</span
          >
        </span>

        <!-- 第二行：單價、分頁數與靜音賣家名稱 -->
        <span
          class="flex w-full min-w-0 items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
        >
          <span
            v-if="seller.priceRange"
            class="inline-flex shrink-0 items-center gap-[var(--pxd-space-xs)] tabular-nums"
            data-board-seller-price-range
          >
            <span>{{ t('resultBoard.seller.unitPrice') }}</span>
            <BoardCurrencyAmount
              v-if="isSameRangeValue"
              :amount="seller.priceRange.min.amount"
              :currency="seller.priceRange.min.currency"
              :currencies="currencies"
            />
            <template v-else-if="seller.priceRange.min.currency === seller.priceRange.max.currency">
              <span>{{ formatAmount(seller.priceRange.min.amount) }} –</span>
              <BoardCurrencyAmount
                :amount="seller.priceRange.max.amount"
                :currency="seller.priceRange.max.currency"
                :currencies="currencies"
              />
            </template>
            <template v-else>
              <BoardCurrencyAmount
                :amount="seller.priceRange.min.amount"
                :currency="seller.priceRange.min.currency"
                :currencies="currencies"
              />
              <span>–</span>
              <BoardCurrencyAmount
                :amount="seller.priceRange.max.amount"
                :currency="seller.priceRange.max.currency"
                :currencies="currencies"
              />
            </template>
          </span>
          <template v-for="(part, index) in extraMeta" :key="part">
            <span v-if="index > 0 || seller.priceRange" aria-hidden="true">·</span>
            <span class="shrink-0 tabular-nums">{{ part }}</span>
          </template>
          <span v-if="seller.priceRange || extraMeta.length > 0" aria-hidden="true">·</span>
          <span
            class="min-w-0 truncate text-muted-foreground/85"
            :title="sellerIdentityTitle"
            data-board-seller-name
          >
            {{ sellerDisplayName }}
          </span>
        </span>
      </button>

      <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
        <Button
          v-if="open"
          variant="ghost"
          size="icon-sm"
          class="shrink-0 text-muted-foreground"
          :title="t('resultBoard.action.hideSeller')"
          :aria-label="t('resultBoard.action.hideSeller')"
          data-board-seller-hide
          @click.stop="board.hideSeller(seller.account)"
        >
          <EyeOff />
        </Button>
        <Button
          v-if="showHeaderTravel"
          :variant="open ? 'secondary' : 'ghost'"
          size="icon-sm"
          class="shrink-0"
          :disabled="seller.instantBuyoutCount === 0 || sellerBusy"
          :title="t('common.travelToHideout')"
          :aria-label="t('common.travelToHideout')"
          data-board-seller-travel
          @click.stop="board.travelSeller(seller)"
        >
          <Loader2 v-if="sellerBusy" class="animate-spin" />
          <Home v-else />
        </Button>
        <component
          :is="open ? ChevronUp : ChevronDown"
          class="size-[var(--control-icon-sm)] shrink-0 text-muted-foreground/70 transition-colors group-hover/header:text-foreground"
          aria-hidden="true"
        />
      </div>
    </div>
    <div v-if="open" class="flex flex-col border-0 border-t border-border">
      <p
        v-if="showPickedSummary"
        class="m-0 inline-flex flex-wrap items-center gap-[var(--pxd-space-xs)] px-[var(--pxd-space-md)] pt-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] font-medium text-primary tabular-nums"
        data-board-seller-picked
      >
        <span>{{ pickedPrefix }}</span>
        <BoardTotalAmount
          :total="pickedTotal"
          :currencies="currencies"
          :rates="rates"
          :conversion-currency="conversionCurrency"
        />
      </p>
      <ResultBoardStashGroup
        v-for="group in stashSections"
        :key="group.key"
        :group="group"
        :marks="sellerMarks"
        :is-picked="isLocalPicked"
        :travel-states="travelStates"
        :multi-tab="stashSections.length > 1"
      />
    </div>
  </li>
</template>

<style scoped>
.pxd-board-seller-row {
  contain: layout style;
}
</style>
