<script setup lang="ts">
/**
 * 官方結果頁 `.row.row-total` 下方的內嵌賣家與倉庫搜尋 Regex 工作帶：
 * - 以正常文件流嵌入於 `.resultset` 上方，絕不遮擋下方官方結果卡。
 * - 件數優先（件數 → 總價 → 分頁數 → 靜音賣家名稱），僅 1 位符合賣家時自動展開其分頁操作區。
 * - 每個倉庫分頁各自提供「前往分頁」與「複製搜尋字串」，搭配內嵌挑選物品勾選清單。
 */
import { computed, shallowRef, watch } from 'vue';
import { ChevronDown, ChevronUp, EyeOff, Users, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ScrollAreaRoot, ScrollAreaViewport, ScrollBar } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import BoardTotalAmount from '@/components/sidebar/result-board/BoardTotalAmount.vue';
import {
  buildGroupStashRegex,
  buildSellerStashSections,
  type StashSection,
} from '@/components/sidebar/result-board/stash-section';
import { t } from '@/utils/i18n';
import type { BoardEntry } from '@/utils/result-board/board-entry';
import { MIN_OFFICIAL_SELLER_COUNT } from '@/utils/result-board/board-filter-store';
import { sumPrices, type SellerSummary } from '@/utils/result-board/board-projection';
import { useSellerStripContext } from './quick-filter-overlay-context';
import OfficialSellerStashRow from './OfficialSellerStashRow.vue';

const strip = useSellerStripContext();
const { sellerStripView } = strip;

const collapsed = shallowRef(false);

// 換新搜尋時恢復展開，避免前一次搜尋收合後新搜尋看不到賣家帶內容
watch(
  () => sellerStripView.value?.searchKey,
  () => {
    collapsed.value = false;
  },
);

const showChipRail = computed(() => sellerChipViews.value.length > 1);

const selectedSeller = computed(() => {
  const view = sellerStripView.value;
  if (!view) return null;
  if (view.selectedSellerAccount) {
    return view.sellers.find((seller) => seller.account === view.selectedSellerAccount) ?? null;
  }
  return view.sellers.length === 1 ? view.sellers[0] : null;
});

const totalQualifyingItems = computed(() => {
  const view = sellerStripView.value;
  if (!view) return 0;
  return view.sellers.reduce((sum, seller) => sum + seller.instantBuyoutCount, 0);
});

function isPicked(entry: BoardEntry): boolean {
  const view = sellerStripView.value;
  if (!view) return false;
  return entry.instantBuyout && view.marks[entry.id] !== 'sold' && !view.unpickedIds.has(entry.id);
}

function sellerIdentityTitle(seller: SellerSummary): string {
  return seller.character && seller.character !== seller.account
    ? `${seller.character} (${seller.account})`
    : seller.account;
}

interface SellerChipView {
  readonly seller: SellerSummary;
  readonly selected: boolean;
  readonly visited: boolean;
  readonly allSold: boolean;
  readonly identityTitle: string;
}

/** 預先計算每張賣家晶片的衍生狀態，避免 v-for 模板反覆執行 .some()/.every() */
const sellerChipViews = computed<readonly SellerChipView[]>(() => {
  const view = sellerStripView.value;
  if (!view) return [];
  return view.sellers.map((seller) => {
    let visited = false;
    let allSold = seller.allSold;
    if (!allSold && seller.entries.length > 0) {
      allSold = true;
      for (const entry of seller.entries) {
        const mark = view.marks[entry.id];
        if (mark === 'visited') visited = true;
        if (mark !== 'sold') allSold = false;
      }
    } else {
      visited = seller.entries.some((entry) => view.marks[entry.id] === 'visited');
    }
    return {
      seller,
      selected: view.selectedSellerAccount === seller.account,
      visited,
      allSold,
      identityTitle: sellerIdentityTitle(seller),
    };
  });
});

const selectedSellerStashSections = computed<StashSection[]>(() => {
  const view = sellerStripView.value;
  const seller = selectedSeller.value;
  if (!view || !seller) return [];
  return buildSellerStashSections({
    seller,
    rates: view.rates,
    marks: view.marks,
    isPicked,
    regexForEntries: (entries) => buildGroupStashRegex(entries, view.marks, isPicked, view.version),
  });
});

const selectedPickedEntries = computed(() => {
  const seller = selectedSeller.value;
  if (!seller) return [];
  return seller.entries.filter(isPicked);
});

const selectedPickedTotal = computed(() => {
  const view = sellerStripView.value;
  if (!view) return undefined;
  return sumPrices(
    selectedPickedEntries.value.map((entry) => entry.price),
    view.rates,
  );
});

const showSelectedPickedSummary = computed(() => {
  const seller = selectedSeller.value;
  return (
    seller !== null &&
    seller.instantBuyoutCount > 0 &&
    selectedPickedEntries.value.length !== seller.instantBuyoutCount
  );
});

const totalPrefix = computed(() => t('resultBoard.seller.total', { total: '' }).trim());
const pickedPrefix = computed(() =>
  t('resultBoard.seller.picked', { count: selectedPickedEntries.value.length, total: '' }).trim(),
);

function handlePickGroup(entries: readonly BoardEntry[]): void {
  const view = sellerStripView.value;
  if (!view) return;
  const ids = entries
    .filter((entry) => entry.instantBuyout && view.marks[entry.id] !== 'sold')
    .map((entry) => entry.id);
  strip.togglePickedGroup(ids);
}

/** 水平賣家晶片列以一般垂直滾輪即可左右捲動（僅在該方向仍有剩餘可捲空間時攔截，抵邊界即放行頁面捲動） */
function onSellerRailWheel(event: WheelEvent): void {
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  const maxScrollLeft = el.scrollWidth - el.clientWidth;
  if (maxScrollLeft <= 1) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  const canScrollLeft = event.deltaY < 0 && el.scrollLeft > 0;
  const canScrollRight = event.deltaY > 0 && el.scrollLeft < maxScrollLeft - 1;
  if (!canScrollLeft && !canScrollRight) return;
  el.scrollLeft += event.deltaY;
  event.preventDefault();
}
</script>

<template>
  <section
    v-if="sellerStripView"
    class="flex flex-col gap-[var(--pxd-space-sm)] rounded-md border border-border bg-card px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-card-foreground shadow-sm"
    :aria-label="t('resultBoard.officialFilter.sellerStripTitle')"
    data-board-official-seller-strip
  >
    <!-- 頂列：精簡摘要＋空狀態快捷引導／恢復隱藏／收合 -->
    <div class="flex flex-wrap items-center justify-between gap-[var(--pxd-space-sm)]">
      <div
        class="flex min-w-0 flex-wrap items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)]"
      >
        <span class="inline-flex items-center gap-[var(--pxd-space-xs)]">
          <Users class="size-[var(--control-icon-sm)] shrink-0 text-muted-foreground" />
          <span class="font-medium text-foreground tabular-nums" data-board-strip-summary>
            <template v-if="sellerStripView.sellers.length > 0">
              {{
                t('resultBoard.officialFilter.sellerStripSummaryShort', {
                  sellers: sellerStripView.sellers.length,
                  items: totalQualifyingItems,
                })
              }}
            </template>
            <template v-else>
              {{
                t('resultBoard.officialFilter.sellerStripEmpty', {
                  minCount: sellerStripView.minCount,
                })
              }}
            </template>
          </span>
        </span>

        <!-- 空狀態快捷引導：門檻 > 2 時可一鍵降回 ≥ 2（批次載入已整合在上方「看板篩選中」橫條） -->
        <Button
          v-if="
            sellerStripView.sellers.length === 0 &&
            sellerStripView.minCount > MIN_OFFICIAL_SELLER_COUNT
          "
          variant="outline"
          size="sm"
          class="tabular-nums"
          data-board-strip-lower-min
          @click="strip.setOfficialSellerThreshold(MIN_OFFICIAL_SELLER_COUNT)"
        >
          {{ t('resultBoard.filter.minCountShort', { count: MIN_OFFICIAL_SELLER_COUNT }) }}
        </Button>
      </div>

      <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
        <Button
          v-if="sellerStripView.hiddenSellerCount > 0"
          variant="link"
          size="sm"
          class="h-auto p-0 text-[length:var(--pxd-font-caption)]"
          data-board-strip-show-hidden
          @click="strip.showAllSellers()"
        >
          {{ t('resultBoard.hidden.restore', { count: sellerStripView.hiddenSellerCount }) }}
        </Button>
        <Button
          v-if="sellerStripView.sellers.length > 0"
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          :aria-expanded="!collapsed"
          data-board-strip-collapse
          @click="collapsed = !collapsed"
        >
          {{
            collapsed
              ? t('resultBoard.officialFilter.expandSellers')
              : t('resultBoard.officialFilter.collapseSellers')
          }}
          <ChevronDown v-if="collapsed" />
          <ChevronUp v-else />
        </Button>
      </div>
    </div>

    <!-- 賣家選擇晶片列（單行橫向 ScrollArea 不擠壓下方官方結果；未選中降噪，僅鎖定項目具表面層級） -->
    <template v-if="!collapsed && sellerStripView.sellers.length > 0">
      <ScrollAreaRoot v-if="showChipRail" class="w-full" data-board-strip-sellers-scroll>
        <ScrollAreaViewport
          data-slot="scroll-area-viewport"
          class="w-full pb-[var(--pxd-space-xs)]"
          @wheel="onSellerRailWheel"
        >
          <div
            class="flex w-max min-w-full flex-nowrap items-center gap-[var(--pxd-space-xs)]"
            role="group"
            :aria-label="t('resultBoard.officialFilter.sellerStripTitle')"
            data-board-strip-sellers
          >
            <Button
              :variant="sellerStripView.selectedSellerAccount === null ? 'secondary' : 'ghost'"
              size="sm"
              class="shrink-0 tabular-nums"
              :aria-pressed="sellerStripView.selectedSellerAccount === null"
              data-board-strip-seller-all
              @click="strip.selectSellerAccount(null)"
            >
              {{
                t('resultBoard.officialFilter.allSellers', {
                  count: sellerStripView.sellers.length,
                })
              }}
            </Button>

            <Button
              v-for="chip in sellerChipViews"
              :key="chip.seller.account"
              :variant="chip.selected ? 'secondary' : 'ghost'"
              size="sm"
              class="group shrink-0 tabular-nums"
              :class="chip.allSold ? 'opacity-55' : ''"
              :aria-pressed="chip.selected"
              :title="chip.identityTitle"
              :data-board-strip-seller="chip.seller.account"
              @click="strip.selectSellerAccount(chip.seller.account)"
            >
              <span class="font-semibold">
                {{
                  t('resultBoard.seller.countCompact', { count: chip.seller.instantBuyoutCount })
                }}
              </span>
              <span class="opacity-45" aria-hidden="true">·</span>
              <BoardTotalAmount
                :total="chip.seller.total"
                :currencies="sellerStripView.currencies"
                :rates="sellerStripView.rates"
                :conversion-currency="sellerStripView.conversionCurrency"
                class="opacity-90"
              />
              <template v-if="chip.seller.stashTabCount > 1">
                <span class="opacity-45" aria-hidden="true">·</span>
                <span class="text-[length:var(--pxd-font-micro)] opacity-75">
                  {{ t('resultBoard.seller.tabsCompact', { count: chip.seller.stashTabCount }) }}
                </span>
              </template>
              <span class="opacity-45" aria-hidden="true">·</span>
              <span class="max-w-[7.5em] truncate text-[length:var(--pxd-font-micro)] opacity-75">
                {{ chip.seller.character ?? chip.seller.account }}
              </span>
              <span
                v-if="chip.visited && !chip.allSold"
                class="size-1.5 shrink-0 rounded-full bg-primary"
                :title="t('resultBoard.mark.visited')"
              />
            </Button>
          </div>
        </ScrollAreaViewport>
        <ScrollBar orientation="horizontal" />
      </ScrollAreaRoot>

      <!-- 鎖定（或唯一）賣家的倉庫分頁操作區：晶片列可見時不重複件數／總價，僅剩單一賣家時呈現完整摘要 -->
      <template v-if="selectedSeller">
        <Separator v-if="showChipRail" />
        <div
          class="flex flex-col gap-[var(--pxd-space-xs)]"
          data-board-strip-selected-seller
          :data-board-strip-selected-account="selectedSeller.account"
        >
          <div class="flex flex-wrap items-center justify-between gap-[var(--pxd-space-sm)]">
            <div
              class="flex min-w-0 flex-wrap items-center gap-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)]"
            >
              <template v-if="!showChipRail">
                <span class="font-semibold tabular-nums text-foreground">
                  {{
                    t('resultBoard.seller.instantCount', {
                      count: selectedSeller.instantBuyoutCount,
                    })
                  }}
                </span>
                <span
                  class="inline-flex items-center gap-[var(--pxd-space-xs)] tabular-nums text-foreground/90"
                >
                  <span class="text-muted-foreground">{{ totalPrefix }}</span>
                  <BoardTotalAmount
                    :total="selectedSeller.total"
                    :currencies="sellerStripView.currencies"
                    :rates="sellerStripView.rates"
                    :conversion-currency="sellerStripView.conversionCurrency"
                  />
                </span>
              </template>
              <span
                v-if="showSelectedPickedSummary && selectedPickedTotal"
                class="inline-flex items-center gap-[var(--pxd-space-xs)] font-medium tabular-nums text-primary"
                data-board-strip-picked-summary
              >
                <span>{{ pickedPrefix }}</span>
                <BoardTotalAmount
                  :total="selectedPickedTotal"
                  :currencies="sellerStripView.currencies"
                  :rates="sellerStripView.rates"
                  :conversion-currency="sellerStripView.conversionCurrency"
                />
              </span>
              <span
                class="min-w-0 truncate text-muted-foreground"
                :title="sellerIdentityTitle(selectedSeller)"
              >
                {{ sellerIdentityTitle(selectedSeller) }}
              </span>
            </div>

            <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
              <Button
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground"
                :title="t('resultBoard.action.hideSeller')"
                :aria-label="t('resultBoard.action.hideSeller')"
                data-board-strip-hide-seller
                @click="strip.hideSeller(selectedSeller.account)"
              >
                <EyeOff />
              </Button>
              <Button
                v-if="showChipRail"
                variant="ghost"
                size="sm"
                class="text-muted-foreground"
                data-board-strip-clear-seller
                @click="strip.selectSellerAccount(null)"
              >
                <X />
                {{ t('resultBoard.officialFilter.clearSelectedSeller') }}
              </Button>
            </div>
          </div>

          <div
            class="flex flex-col divide-y divide-border/70 border-t border-border/70"
            data-board-strip-stash-list
          >
            <OfficialSellerStashRow
              v-for="group in selectedSellerStashSections"
              :key="group.key"
              :group="group"
              :currencies="sellerStripView.currencies"
              :marks="sellerStripView.marks"
              :is-picked="isPicked"
              :travel-states="sellerStripView.travelStates"
              :multi-tab="selectedSellerStashSections.length > 1"
              @pick="strip.togglePickedEntry($event)"
              @pick-group="handlePickGroup"
              @locate="strip.locate($event)"
              @travel-group="strip.travelEntries($event)"
            />
          </div>
        </div>
      </template>
    </template>
  </section>
</template>
