<script lang="ts">
import type { Component } from 'vue';

export interface SidebarNavTab {
  id: string;
  readonly name: string;
  icon: Component;
}

export type LiveSearchPrimaryTab = 'connections' | 'pinned-items' | 'console-settings';
</script>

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
import { ChartColumn, Ellipsis, Pin, Plus, Radio, Settings } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { t } from '@/utils/i18n';
import type { TradePageRole } from '@/utils/live-search-contract';
import { computeVisibleUpperCount } from './nav-rail-overflow';

const props = withDefaults(
  defineProps<{
    pageRole: TradePageRole;
    activeTab: string;
    primaryActiveTab: LiveSearchPrimaryTab;
    navModuleTabs: readonly SidebarNavTab[];
    toolsTab?: SidebarNavTab;
    settingsTab?: SidebarNavTab;
    liveSearchEnabled: boolean;
    marketAnalyticsEnabled: boolean;
    pinnedItemsEnabled: boolean;
    sidebarPosition?: 'left' | 'right';
  }>(),
  {
    sidebarPosition: 'left',
  },
);

const emit = defineEmits<{
  collapse: [];
  'select-tab': [tabId: string];
  'tab-intent': [tabId: string];
  'open-live-search': [];
  'open-market-analytics': [];
  'select-primary-tab': [tab: LiveSearchPrimaryTab];
  'open-custom-search': [];
}>();

const collapseSlotEl = useTemplateRef<HTMLElement>('collapseSlotEl');
const navBodyEl = useTemplateRef<HTMLElement>('navBodyEl');
const visibleUpperCount = shallowRef(Number.POSITIVE_INFINITY);
const overflowOpen = shallowRef(false);

const totalUpperCount = computed(
  () =>
    props.navModuleTabs.length +
    (props.liveSearchEnabled ? 1 : 0) +
    (props.marketAnalyticsEnabled ? 1 : 0),
);

const effectiveVisibleUpperCount = computed(() =>
  Math.min(visibleUpperCount.value, totalUpperCount.value),
);

const visibleNavModuleTabs = computed(() =>
  props.navModuleTabs.slice(0, effectiveVisibleUpperCount.value),
);
const overflowTabs = computed(() => props.navModuleTabs.slice(visibleNavModuleTabs.value.length));

const visibleActionCount = computed(() =>
  Math.max(0, effectiveVisibleUpperCount.value - props.navModuleTabs.length),
);
const showLiveSearchInRail = computed(
  () => props.liveSearchEnabled && visibleActionCount.value >= 1,
);
const showMarketAnalyticsInRail = computed(() => {
  if (!props.marketAnalyticsEnabled) return false;
  return props.liveSearchEnabled ? visibleActionCount.value >= 2 : visibleActionCount.value >= 1;
});
const showLiveSearchInOverflow = computed(
  () => props.liveSearchEnabled && !showLiveSearchInRail.value,
);
const showMarketAnalyticsInOverflow = computed(
  () => props.marketAnalyticsEnabled && !showMarketAnalyticsInRail.value,
);
const hasOverflowActions = computed(
  () => showLiveSearchInOverflow.value || showMarketAnalyticsInOverflow.value,
);
const hasOverflow = computed(() => overflowTabs.value.length > 0 || hasOverflowActions.value);
const hasActiveOverflowTab = computed(() =>
  overflowTabs.value.some((tab) => tab.id === props.activeTab),
);

watch(hasOverflow, (overflowing) => {
  if (!overflowing) overflowOpen.value = false;
});

function measureNavRail() {
  const el = navBodyEl.value;
  if (!el || props.pageRole !== 'normal') {
    visibleUpperCount.value = Number.POSITIVE_INFINITY;
    return;
  }
  const availableHeight = el.clientHeight;
  if (availableHeight <= 0) {
    visibleUpperCount.value = Number.POSITIVE_INFINITY;
    return;
  }

  const style = getComputedStyle(el);
  const paddingY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  const gap = parseFloat(style.rowGap || style.gap) || 0;
  const sampleButton = el.querySelector<HTMLElement>('[data-sidebar-tab], [data-sidebar-action]');
  const itemHeight =
    sampleButton?.offsetHeight || parseFloat(style.getPropertyValue('--control-height-lg')) || 0;

  visibleUpperCount.value = computeVisibleUpperCount({
    availableHeight,
    paddingY,
    gap,
    itemHeight,
    dividerHeight: 1,
    moduleTabCount: props.navModuleTabs.length,
    actionCount: (props.liveSearchEnabled ? 1 : 0) + (props.marketAnalyticsEnabled ? 1 : 0),
    fixedTabCount: (props.toolsTab ? 1 : 0) + (props.settingsTab ? 1 : 0),
  });
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  measureNavRail();
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => measureNavRail());
    if (navBodyEl.value) resizeObserver.observe(navBodyEl.value);
    const collapseButton = collapseSlotEl.value?.querySelector('button');
    if (collapseButton) resizeObserver.observe(collapseButton);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', measureNavRail);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', measureNavRail);
  }
});

watch(
  [
    () => props.pageRole,
    () => props.navModuleTabs.length,
    () => props.liveSearchEnabled,
    () => props.marketAnalyticsEnabled,
    () => Boolean(props.toolsTab),
    () => Boolean(props.settingsTab),
  ],
  () => {
    void nextTick(measureNavRail);
  },
);

const selectOverflowTab = (tabId: string) => {
  emit('select-tab', tabId);
  overflowOpen.value = false;
};

const runOverflowAction = (event: 'open-live-search' | 'open-market-analytics') => {
  if (event === 'open-live-search') {
    emit('open-live-search');
  } else {
    emit('open-market-analytics');
  }
  overflowOpen.value = false;
};
</script>

<template>
  <!-- 窄長功能導覽列 (Sidebar Panel) -->
  <div
    class="sidebar-nav w-[var(--pxd-sidebar-nav-width)] h-full bg-background flex flex-col items-center box-border"
  >
    <!-- 關閉按鈕槽位：與標題列等高並銜接底線 -->
    <div
      ref="collapseSlotEl"
      class="h-[var(--pxd-sidebar-header-height)] w-full shrink-0 border-b border-border flex items-center justify-center box-border"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        :title="t('sidebar.header.close')"
        :aria-label="t('sidebar.header.close')"
        data-sidebar-action="collapse"
        @click="emit('collapse')"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </Button>
    </div>

    <div
      ref="navBodyEl"
      class="flex-1 min-h-0 w-full flex flex-col items-center py-[var(--pxd-space-md)] gap-[var(--pxd-space-md)] box-border"
    >
      <!-- Normal 模式功能導覽列 -->
      <template v-if="pageRole === 'normal'">
        <Button
          v-for="tab in visibleNavModuleTabs"
          :key="tab.id"
          type="button"
          variant="ghost"
          size="icon-lg"
          :title="tab.name"
          :aria-label="tab.name"
          :aria-pressed="activeTab === tab.id"
          :data-sidebar-tab="tab.id"
          @mouseenter="emit('tab-intent', tab.id)"
          @focus="emit('tab-intent', tab.id)"
          @click="emit('select-tab', tab.id)"
        >
          <component :is="tab.icon" class="w-5 h-5" />
        </Button>

        <!-- 分隔線：區隔主要 pane tabs 與外部 action -->
        <div
          v-if="
            visibleNavModuleTabs.length > 0 && (showLiveSearchInRail || showMarketAnalyticsInRail)
          "
          class="nav-divider w-[60%] h-px bg-border"
        ></div>

        <!-- 開啟線上搜尋主控台入口 (Action，非 pane tab) -->
        <Button
          v-if="showLiveSearchInRail"
          type="button"
          variant="outline"
          size="icon-lg"
          :title="t('sidebar.nav.openLiveSearch')"
          :aria-label="t('sidebar.nav.openLiveSearch')"
          data-sidebar-action="open-live-search"
          @click="emit('open-live-search')"
        >
          <Radio class="w-5 h-5 text-primary" />
        </Button>

        <!-- 開啟市集統計入口 (Action，非 pane tab) -->
        <Button
          v-if="showMarketAnalyticsInRail"
          type="button"
          variant="outline"
          size="icon-lg"
          :title="t('sidebar.nav.openMarketAnalytics')"
          :aria-label="t('sidebar.nav.openMarketAnalytics')"
          data-sidebar-action="open-market-analytics"
          @click="emit('open-market-analytics')"
        >
          <ChartColumn class="w-5 h-5 text-primary" />
        </Button>

        <!-- 小視窗高度時把放不下的按鈕收進選單 Popover -->
        <Popover v-if="hasOverflow" v-model:open="overflowOpen">
          <PopoverTrigger as-child>
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              class="relative"
              :class="hasActiveOverflowTab ? 'bg-accent/60 text-primary' : ''"
              :title="t('sidebar.nav.more')"
              :aria-label="t('sidebar.nav.more')"
              data-sidebar-action="more-nav"
            >
              <Ellipsis class="w-5 h-5" />
              <span
                v-if="hasActiveOverflowTab"
                class="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
                aria-hidden="true"
              ></span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            :side="sidebarPosition === 'left' ? 'right' : 'left'"
            align="end"
            :side-offset="8"
            :collision-padding="8"
            data-sidebar-nav-overflow-popover
            class="flex w-max min-w-[var(--pxd-menu-min-width,128px)] max-w-[min(240px,var(--reka-popover-content-available-width,calc(100vw-32px)))] max-h-[var(--reka-popover-content-available-height,calc(100vh-32px))] flex-col gap-[var(--pxd-space-xs)] overflow-y-auto p-1.5"
          >
            <Button
              v-for="tab in overflowTabs"
              :key="tab.id"
              type="button"
              variant="ghost"
              size="sm"
              class="w-full justify-start"
              :aria-pressed="activeTab === tab.id"
              :data-sidebar-overflow-tab="tab.id"
              @mouseenter="emit('tab-intent', tab.id)"
              @focus="emit('tab-intent', tab.id)"
              @click="selectOverflowTab(tab.id)"
            >
              <component :is="tab.icon" class="shrink-0" aria-hidden="true" />
              <span class="truncate">{{ tab.name }}</span>
            </Button>
            <div
              v-if="overflowTabs.length > 0 && hasOverflowActions"
              class="my-[var(--pxd-space-xs)] h-px w-full bg-border"
              role="separator"
            ></div>
            <Button
              v-if="showLiveSearchInOverflow"
              type="button"
              variant="ghost"
              size="sm"
              class="w-full justify-start text-foreground"
              data-sidebar-overflow-action="open-live-search"
              @click="runOverflowAction('open-live-search')"
            >
              <Radio class="shrink-0 text-primary" aria-hidden="true" />
              <span class="truncate">{{ t('sidebar.nav.openLiveSearch') }}</span>
            </Button>
            <Button
              v-if="showMarketAnalyticsInOverflow"
              type="button"
              variant="ghost"
              size="sm"
              class="w-full justify-start text-foreground"
              data-sidebar-overflow-action="open-market-analytics"
              @click="runOverflowAction('open-market-analytics')"
            >
              <ChartColumn class="shrink-0 text-primary" aria-hidden="true" />
              <span class="truncate">{{ t('sidebar.nav.openMarketAnalytics') }}</span>
            </Button>
          </PopoverContent>
        </Popover>

        <!-- 底部功能區：工具與資訊置於系統設定上方 -->
        <Button
          v-if="toolsTab"
          type="button"
          variant="ghost"
          size="icon-lg"
          class="mt-auto"
          :title="toolsTab.name"
          :aria-label="toolsTab.name"
          :aria-pressed="activeTab === toolsTab.id"
          :data-sidebar-tab="toolsTab.id"
          @mouseenter="emit('tab-intent', toolsTab.id)"
          @focus="emit('tab-intent', toolsTab.id)"
          @click="emit('select-tab', toolsTab.id)"
        >
          <component :is="toolsTab.icon" class="w-5 h-5" />
        </Button>

        <!-- 系統設定置底 -->
        <Button
          v-if="settingsTab"
          type="button"
          variant="ghost"
          size="icon-lg"
          :title="settingsTab.name"
          :aria-label="settingsTab.name"
          :aria-pressed="activeTab === settingsTab.id"
          :data-sidebar-tab="settingsTab.id"
          @mouseenter="emit('tab-intent', settingsTab.id)"
          @focus="emit('tab-intent', settingsTab.id)"
          @click="emit('select-tab', settingsTab.id)"
        >
          <component :is="settingsTab.icon" class="w-5 h-5" />
        </Button>
      </template>

      <!-- 線上搜尋主控台專用導覽列 (不可顯示原普通導覽) -->
      <template v-else-if="pageRole === 'live-search-primary'">
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          :title="t('sidebar.nav.liveSearchConnections')"
          :aria-label="t('sidebar.nav.liveSearchConnections')"
          :aria-pressed="primaryActiveTab === 'connections'"
          data-sidebar-tab="connections"
          data-sidebar-primary-tab="connections"
          @click="emit('select-primary-tab', 'connections')"
        >
          <Radio class="w-5 h-5" />
        </Button>

        <Button
          v-if="pinnedItemsEnabled"
          type="button"
          variant="ghost"
          size="icon-lg"
          :title="t('sidebar.nav.pinnedItems')"
          :aria-label="t('sidebar.nav.pinnedItems')"
          :aria-pressed="primaryActiveTab === 'pinned-items'"
          data-sidebar-tab="pinned-items"
          data-sidebar-primary-tab="pinned-items"
          @click="emit('select-primary-tab', 'pinned-items')"
        >
          <Pin class="w-5 h-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          :title="t('sidebar.nav.addConnection')"
          :aria-label="t('sidebar.nav.addConnection')"
          data-sidebar-action="open-custom-search"
          data-sidebar-primary-action="custom-search"
          @click="emit('open-custom-search')"
        >
          <Plus class="w-5 h-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          class="mt-auto"
          :title="t('sidebar.nav.liveSearchSettings')"
          :aria-label="t('sidebar.nav.liveSearchSettings')"
          :aria-pressed="primaryActiveTab === 'console-settings'"
          data-sidebar-tab="console-settings"
          data-sidebar-primary-tab="console-settings"
          @click="emit('select-primary-tab', 'console-settings')"
        >
          <Settings class="w-5 h-5" />
        </Button>
      </template>
    </div>
  </div>
</template>
