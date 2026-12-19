<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import { t } from '@/utils/i18n';
import { PAGE_GUIDE_REVEAL_ATTR } from '@/utils/page-guide-reveal';
import { PAGE_GUIDE_MOCK_ATTR, PAGE_GUIDE_MOCK_Z_INDEX } from '@/utils/trade-results-root';
import {
  RESULT_MOD_HIGHLIGHT_COLOR_ATTR,
  RESULT_MOD_HIGHLIGHT_STYLE_ATTR,
} from '@/utils/result-mod-highlight';
import type {
  ResultModHighlightColor,
  ResultModHighlightStyle,
} from '@/utils/preferences-contract';
import {
  RESULT_MOD_HOVER_GUIDE_ATTR,
  RESULT_MOD_QUICK_FILTER_HOST_CLASS,
  RESULT_MOD_QUICK_FILTER_OFFSET_VAR,
  RESULT_MOD_RANGES_ATTR,
  ensureResultEnhancementStyles,
} from '@/entrypoints/content/logic/result-enhancement-styles';
import { resolveQuickFilterActionsOffsetPx } from '@/entrypoints/content/logic/result-mod-quick-filter';
import { SIDEBAR_LAYOUT_TRANSITION_MS } from '@/utils/sidebar-motion';
import {
  SIDEBAR_INSET_LEFT_ATTR,
  SIDEBAR_INSET_RIGHT_ATTR,
  SIDEBAR_LAYOUT_STYLE_ID,
  readSidebarViewportInsets,
} from '@/utils/sidebar-viewport-insets';
import {
  computeCenteredMockBounds,
  resolveMockShowcaseLayout,
  type MockShowcaseLayoutMode,
} from './page-guide-layout';
import { RESULT_FEATURE_KEYS, type ResultFeatureFlags } from './page-guide-setup';
import type { PageGuideDemoFocus } from './page-guide-tour';
import { queryTradeRoot } from '@/utils/trade-page-dom';

/**
 * 導覽用的示意結果列：沿用官方結果列的 DOM 結構與 class，放進官方市集根元素（`#trade` 或 `main.trade__main`）底下讓官方樣式直接套用，
 * 外觀與真的結果一致。標上 `data-poexd-guide-mock`，結果強化功能與官方搜尋都不會處理它；
 * 按鈕都不能點。哪些按鈕出現跟著目前的功能開關走。
 */
const props = defineProps<{
  features: ResultFeatureFlags;
  /** 是否在譯文下方附上英文原文副標（對應導覽步驟二的結果中英並列選項） */
  resultBilingual?: boolean;
  /** 結果詞綴高亮樣式與顏色（與設定面板即時協作） */
  highlightStyle?: ResultModHighlightStyle;
  highlightColor?: ResultModHighlightColor;
  /** 導覽模式中需與說明框協調上下或左右排版；設定預覽模式維持置中 */
  tourMode?: boolean;
  /** 導覽步驟目前聚焦的結果區（供估算配套說明框高度） */
  demoFocus?: PageGuideDemoFocus | null;
  /** 介面縮放比例（供導覽模式估算說明框高度並決定上下或並排） */
  fontSizeScale?: number;
}>();

const emit = defineEmits<{
  layoutModeChange: [mode: MockShowcaseLayoutMode];
}>();

const frameEl = useTemplateRef<HTMLElement>('frameEl');
const DEFAULT_MOCK_HEIGHT = 292;
let lastEmittedLayoutMode: MockShowcaseLayoutMode | null = null;

/** 精簡與雙欄精簡版面的一筆示意結果寬度 */
const MOCK_WIDTH_COMPACT = 620;
/** 官方預設（Default）三欄版面需要至少 ~820px 才能讓 400px 物品彈窗不擠到右側價格欄 */
const MOCK_WIDTH_DEFAULT = 840;
/** 可用寬度不足以容納三欄預設版面時，退回精簡版面避免欄位互相擠壓 */
const DEFAULT_LAYOUT_MIN_WIDTH = 680;
const EDGE_GAP = 16;
const ITEM_ICON =
  'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvV2VhcG9ucy9Ud29IYW5kV2VhcG9ucy9Ud29IYW5kTWFjZXMvQmFzZXR5cGVzLzJITWFjZTA5IiwidyI6MiwiaCI6NCwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/74817e8b14/2HMace09.png';
const EXALTED_ICON =
  'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lBZGRNb2RUb1JhcmUiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/ad7c366789/CurrencyAddModToRare.png';
const DIVINE_ICON =
  'https://webtw.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MX1d/ec48896769/CurrencyModValues.png';
const PIN_PATHS = [
  'M12 17v5',
  'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
];

const mods = [
  {
    key: 'pageGuide.mock.mod1',
    enKey: 'pageGuide.mock.mod1En',
    tier: 'P7',
    range: '[16—23 to 25—35]',
    kind: 'pr',
    highlight: true,
    hoverDemo: false,
  },
  {
    key: 'pageGuide.mock.mod2',
    enKey: 'pageGuide.mock.mod2En',
    tier: 'P6',
    range: '[34—47]',
    kind: 'pr',
    highlight: false,
    hoverDemo: true,
  },
  {
    key: 'pageGuide.mock.mod3',
    enKey: 'pageGuide.mock.mod3En',
    tier: 'S3',
    range: '[17—19]',
    kind: 'su',
    highlight: false,
    hoverDemo: false,
  },
] as const;

const teleportTarget = shallowRef<HTMLElement | null>(null);
const position = shallowRef({ left: 0, top: 0, width: MOCK_WIDTH_COMPACT });
/** 官方結果區目前是否為精簡模式；沒有結果區時用精簡模式（官方預設） */
const compact = shallowRef(true);
const effectiveCompact = computed(
  () => compact.value || position.value.width < DEFAULT_LAYOUT_MIN_WIDTH,
);

function readCompactMode(): boolean {
  const realResults = document.querySelector(`.results:not([${PAGE_GUIDE_MOCK_ATTR}])`);
  return realResults ? realResults.classList.contains('compact') : true;
}

function measure() {
  const trade = queryTradeRoot();
  const rect = trade?.getBoundingClientRect();
  const hasTradeBox = Boolean(rect && rect.width > 0);
  const viewportWidth = window.innerWidth;
  const insets = readSidebarViewportInsets();
  const rawLeft = hasTradeBox ? rect!.left : 0;
  const rawRight = hasTradeBox ? rect!.right : viewportWidth;
  const safeLeft = Math.max(0, rawLeft, insets.left);
  const safeRight = Math.min(viewportWidth, rawRight, viewportWidth - insets.right);
  const areaLeft = safeRight > safeLeft ? safeLeft : Math.max(0, insets.left);
  const areaRight =
    safeRight > safeLeft ? safeRight : Math.min(viewportWidth, viewportWidth - insets.right);
  const areaWidth = Math.max(0, areaRight - areaLeft);
  const targetWidth = compact.value ? MOCK_WIDTH_COMPACT : MOCK_WIDTH_DEFAULT;
  const maxWidth = areaWidth > EDGE_GAP * 2 ? areaWidth - EDGE_GAP * 2 : areaWidth;
  const width =
    maxWidth > 0
      ? Math.min(targetWidth, maxWidth)
      : Math.min(targetWidth, Math.max(320, viewportWidth - EDGE_GAP * 2));

  if (props.tourMode) {
    const measuredHeight = frameEl.value?.offsetHeight || DEFAULT_MOCK_HEIGHT;
    const tourAreaLeft = Math.max(0, insets.left);
    const tourAreaRight = Math.min(viewportWidth, viewportWidth - insets.right);
    const layoutAreaLeft = tourAreaRight > tourAreaLeft ? tourAreaLeft : areaLeft;
    const layoutAreaRight = tourAreaRight > tourAreaLeft ? tourAreaRight : areaRight;
    const layout = resolveMockShowcaseLayout({
      areaLeft: layoutAreaLeft,
      areaRight: layoutAreaRight,
      viewportHeight: window.innerHeight,
      mockWidth: width,
      mockHeight: measuredHeight,
      demoFocus: props.demoFocus,
      fontSizeScale: props.fontSizeScale,
      highlightExpanded: props.features.enableResultModHighlight,
      edgeGap: EDGE_GAP,
    });
    if (layout.mode !== lastEmittedLayoutMode) {
      lastEmittedLayoutMode = layout.mode;
      emit('layoutModeChange', layout.mode);
    }
    position.value = { left: layout.left, top: layout.top, width };
    return;
  }

  const { centeredLeft } = computeCenteredMockBounds(areaLeft, areaRight, width, EDGE_GAP);
  position.value = {
    left: centeredLeft,
    top: Math.round(Math.min(160, window.innerHeight * 0.18)),
    width,
  };
}

function syncCompactMode() {
  const next = readCompactMode();
  if (next === compact.value) return;
  compact.value = next;
  measure();
}

let tradeObserver: ResizeObserver | null = null;
let frameObserver: ResizeObserver | null = null;
let resultsClassObserver: MutationObserver | null = null;
let layoutStyleObserver: MutationObserver | null = null;
let layoutTransitionTimer: ReturnType<typeof setTimeout> | undefined;

function handleSidebarLayoutChange() {
  measure();
  clearTimeout(layoutTransitionTimer);
  layoutTransitionTimer = setTimeout(measure, SIDEBAR_LAYOUT_TRANSITION_MS + 40);
}

onMounted(() => {
  ensureResultEnhancementStyles();
  const trade = queryTradeRoot();
  teleportTarget.value = trade ?? document.body;
  compact.value = readCompactMode();
  measure();
  void nextTick(measure);
  window.addEventListener('resize', measure);
  if (trade && typeof ResizeObserver !== 'undefined') {
    tradeObserver = new ResizeObserver(measure);
    tradeObserver.observe(trade);
  }
  if (typeof ResizeObserver !== 'undefined') {
    frameObserver = new ResizeObserver(measure);
  }
  const realResults = document.querySelector(`.results:not([${PAGE_GUIDE_MOCK_ATTR}])`);
  if (realResults && typeof MutationObserver !== 'undefined') {
    resultsClassObserver = new MutationObserver(syncCompactMode);
    resultsClassObserver.observe(realResults, { attributes: true, attributeFilter: ['class'] });
  }
  const layoutStyle = document.getElementById(SIDEBAR_LAYOUT_STYLE_ID);
  if (layoutStyle && typeof MutationObserver !== 'undefined') {
    layoutStyleObserver = new MutationObserver(handleSidebarLayoutChange);
    layoutStyleObserver.observe(layoutStyle, {
      attributes: true,
      attributeFilter: [SIDEBAR_INSET_LEFT_ATTR, SIDEBAR_INSET_RIGHT_ATTR],
      childList: true,
      characterData: true,
      subtree: true,
    });
  }
});

watch(frameEl, (el, prev) => {
  if (prev) frameObserver?.unobserve(prev);
  if (el) {
    frameObserver?.observe(el);
    measure();
  }
});

watch(
  () =>
    [
      props.tourMode,
      props.demoFocus,
      props.resultBilingual,
      props.fontSizeScale,
      props.features.enableResultModHighlight,
    ] as const,
  () => {
    void nextTick(measure);
  },
);

onBeforeUnmount(() => {
  window.removeEventListener('resize', measure);
  clearTimeout(layoutTransitionTimer);
  tradeObserver?.disconnect();
  tradeObserver = null;
  frameObserver?.disconnect();
  frameObserver = null;
  resultsClassObserver?.disconnect();
  resultsClassObserver = null;
  layoutStyleObserver?.disconnect();
  layoutStyleObserver = null;
});

/** 功能開關變動時確保樣式存在並重建示意列，避免外部狀態殘留影響預覽 */
const featureKey = computed(() =>
  RESULT_FEATURE_KEYS.map((key) => (props.features[key] ? '1' : '0')).join(''),
);
watch(featureKey, () => {
  ensureResultEnhancementStyles();
});

const mockAttrs = computed(() => ({
  [PAGE_GUIDE_MOCK_ATTR]: '',
  ...(props.features.enableResultModRanges ? { [RESULT_MOD_RANGES_ATTR]: 'on' } : {}),
  ...(props.features.enableResultModHoverGuide ? { [RESULT_MOD_HOVER_GUIDE_ATTR]: 'on' } : {}),
}));
const quickFilterFallbackOffset = computed(() => `${resolveQuickFilterActionsOffsetPx(null)}px`);
const revealAttrs = { [PAGE_GUIDE_REVEAL_ATTR]: '' };
const highlightAttrs = computed(() => ({
  ...(props.highlightStyle ? { [RESULT_MOD_HIGHLIGHT_STYLE_ATTR]: props.highlightStyle } : {}),
  ...(props.highlightColor ? { [RESULT_MOD_HIGHLIGHT_COLOR_ATTR]: props.highlightColor } : {}),
}));
</script>

<template>
  <Teleport v-if="teleportTarget" :to="teleportTarget">
    <!-- 外層只負責定位；官方樣式依 .results 排版，直接把 .results 設成 fixed 會跑版 -->
    <div
      ref="frameEl"
      data-page-guide-mock-frame
      v-bind="highlightAttrs"
      aria-hidden="true"
      :style="{
        position: 'fixed',
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: `${position.width}px`,
        zIndex: PAGE_GUIDE_MOCK_Z_INDEX,
        pointerEvents: 'none',
        background: 'oklch(0.13 0 0)',
        border: '1px solid oklch(0.32 0 0)',
        boxShadow: '0 12px 40px oklch(0 0 0 / 0.6)',
        overflow: 'clip',
      }"
    >
      <!-- 不加 .two，讓單一示意列無論官方是預設、精簡或雙欄精簡都維持 width: 100% 貼齊外框 -->
      <div
        v-bind="mockAttrs"
        class="results"
        :class="{ compact: effectiveCompact }"
        :style="{
          width: '100%',
          margin: 0,
          [RESULT_MOD_QUICK_FILTER_OFFSET_VAR]: quickFilterFallbackOffset,
        }"
      >
        <div :key="featureKey" class="resultset">
          <div class="row" v-bind="revealAttrs">
            <div class="left">
              <button class="refresh" type="button" tabindex="-1"></button>
              <button class="searchBy" type="button" tabindex="-1"></button>
              <div
                class="newItemContainer itemPlaced iW2 iH4 ipW2 ipH4 poe2"
                style="background: none"
              >
                <div class="iconContainer">
                  <div class="icon"><img :src="ITEM_ICON" alt="" /></div>
                </div>
              </div>
              <!-- 與真實結果列相同：左上角主要列（釘選、找相似），左欄底部次要列（PoB、外部連結） -->
              <div
                data-mock-actions
                style="position: absolute; top: 0; bottom: 0; left: 0; width: 200px"
              >
                <div class="poexd-left-actions">
                  <button
                    v-if="features.sidebarModulePinnedItems"
                    type="button"
                    tabindex="-1"
                    class="poexd-left-actions-btn poexd-pin-btn"
                    aria-pressed="false"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path v-for="d in PIN_PATHS" :key="d" :d="d" />
                    </svg>
                  </button>
                  <button
                    v-if="features.enableResultSimilarSearch"
                    type="button"
                    tabindex="-1"
                    class="poexd-left-actions-btn poexd-similar-btn"
                  >
                    {{ t('similarSearch.button') }}
                  </button>
                </div>
                <div
                  v-if="features.enableResultPobCopy || features.enableResultExternalLinks"
                  class="poexd-left-actions poexd-left-actions--secondary"
                >
                  <button
                    v-if="features.enableResultPobCopy"
                    type="button"
                    tabindex="-1"
                    class="poexd-left-actions-btn poexd-pob-copy-btn"
                  >
                    PoB
                  </button>
                  <div v-if="features.enableResultExternalLinks" class="poexd-result-links">
                    <button
                      type="button"
                      tabindex="-1"
                      class="poexd-left-actions-btn poexd-result-link-btn"
                    >
                      {{ t('resultLinks.poedb.button') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="middle">
              <div
                class="item-popup item-popup--rare item-popup--poe2"
                :style="
                  effectiveCompact ? undefined : { minWidth: 'min(400px, 100%)', maxWidth: '100%' }
                "
              >
                <div
                  class="item-popup__header item-popup__header--item item-popup__header--double item-popup__header--rare"
                >
                  <span></span>
                  <div class="item-popup__header-line">{{ t('pageGuide.mock.itemName') }}</div>
                  <div class="item-popup__header-line">{{ t('pageGuide.mock.itemBase') }}</div>
                  <span></span>
                </div>
                <div class="item-popup__content">
                  <div class="item-property item-popup__property">
                    <span class="lc"><span>{{ t('pageGuide.mock.typeLine') }}</span></span>
                  </div>
                  <div class="item-property item-popup__property">
                    <span class="s lc"
                      ><span>{{ t('pageGuide.mock.physical') }}</span>:
                      <span style="color: var(--colour-value-default)">68-102</span></span
                    >
                  </div>
                  <div class="item-property item-popup__property">
                    <span class="s lc"
                      ><span>{{ t('pageGuide.mock.crit') }}</span>:
                      <span style="color: var(--colour-value-default)">6.50%</span></span
                    >
                  </div>
                  <div class="item-property item-popup__property">
                    <span class="s lc"
                      ><span>{{ t('pageGuide.mock.aps') }}</span>:
                      <span style="color: var(--colour-value-default)">1.10</span></span
                    >
                  </div>
                  <hr class="item-popup__separator" />
                  <div class="item-property item-popup__property">
                    <span class="s lc"
                      ><span>{{ t('pageGuide.mock.ilvl') }}</span
                      ><span style="color: var(--colour-value-default)">46</span></span
                    >
                  </div>
                  <hr class="item-popup__separator" />
                  <!-- 整塊詞綴區由 data-mock-mods 包裹供第 10 步導覽外框定位，與單行高亮外框／左側暖金線保持外圍淨空；
                       三行分工：第 1 行示範詞綴高亮、第 2 行示範懸停對齊與快篩、第 3 行示範非懸停常駐數值範圍 -->
                  <div data-mock-mods style="margin: 0 -4px; padding: 4px">
                    <div
                      v-for="mod in mods"
                      :key="mod.key"
                      class="item-mod item-mod--explicit"
                      :class="{
                        [RESULT_MOD_QUICK_FILTER_HOST_CLASS]: features.enableResultModQuickFilter,
                        'poexd-filter-mod-highlight':
                          mod.highlight && features.enableResultModHighlight,
                      }"
                      v-bind="mod.hoverDemo ? revealAttrs : {}"
                      :data-mock-mod="
                        mod.highlight ? 'highlight' : mod.hoverDemo ? 'hover' : undefined
                      "
                    >
                      <span class="s lc"
                        ><span>{{ t(mod.key) }}</span
                        ><span
                          v-if="resultBilingual && t(mod.key) !== t(mod.enKey)"
                          class="poexd-result-mod-en"
                          >{{ t(mod.enKey) }}</span
                        ></span
                      ><span class="lc l" :class="mod.kind"
                        >{{ mod.tier }}<span class="d">&nbsp;{{ mod.range }}</span></span
                      ><span
                        v-if="features.enableResultModQuickFilter"
                        class="poexd-result-mod-actions"
                        ><button
                          type="button"
                          tabindex="-1"
                          class="poexd-result-mod-btn"
                          data-poexd-quick-group="and"
                        >
                          {{ t('resultModQuickFilter.andButton') }}</button
                        ><button
                          type="button"
                          tabindex="-1"
                          class="poexd-result-mod-btn"
                          data-poexd-quick-group="not"
                        >
                          {{ t('resultModQuickFilter.notButton') }}
                        </button></span
                      >
                    </div>
                  </div>
                  <hr class="item-popup__separator" />
                  <div style="color: var(--colour-currency)">~b/o 1 exalted</div>
                </div>
              </div>
            </div>

            <div class="right">
              <div class="details">
                <div class="price">
                  <span class="s"
                    ><span class="price-label buyout-price">{{
                      t('pageGuide.mock.priceLabel')
                    }}</span
                    >&nbsp;<br /><span>1</span><span>×</span
                    ><span class="currency-text currency-image"
                      ><img :src="EXALTED_ICON" alt="" /><span>{{
                        t('pageGuide.mock.currency')
                      }}</span></span
                    ></span
                  >
                  <span v-if="features.enablePriceComparison" class="poexd-price-comparison"
                    >≈ 0.05<img class="poexd-price-comparison-icon" :src="DIVINE_ICON" alt=""
                  /></span>
                </div>
                <div class="btns">
                  <span class="character-name"
                    >Acc:&nbsp;<span class="profile-link"><a>PoeXD#0000</a></span></span
                  >
                  <div>
                    <button type="button" tabindex="-1" class="btn btn-xs btn-default direct-btn">
                      {{ t('pageGuide.mock.direct') }}
                    </button>
                  </div>
                  <span
                    ><button type="button" tabindex="-1" class="btn btn-default ignore-btn">
                      {{ t('pageGuide.mock.ignore') }}
                    </button></span
                  >
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
