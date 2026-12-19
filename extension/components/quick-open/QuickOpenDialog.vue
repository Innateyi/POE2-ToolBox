<script setup lang="ts">
import { computed, nextTick, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue';
import {
  Layers,
  Pin,
  PinOff,
  Radio,
  Send,
  Settings,
  ChartColumn,
  type LucideIcon,
} from '@lucide/vue';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  useCriteriaOverlayManager,
  type CriteriaOverlayManager,
} from '@/entrypoints/content/logic/criteria-overlay-manager';
import {
  openLiveSearchConsole,
  openMarketAnalyticsPage,
} from '@/entrypoints/content/logic/extension-pages';
import { sendCurrentSearchToConsole } from '@/entrypoints/content/logic/send-to-console';
import { listenPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { isImeComposing } from '@/utils/ime';
import type { SidebarModuleId } from '@/utils/sidebar-modules';
import { getPoeVersion } from '@/utils/trade-context';
import { isTradeSearchFormUrl } from '@/utils/trade-search-identity';
import type { QuickOpenActionId, QuickOpenItem } from './quick-open-items';
import { useQuickOpen } from './useQuickOpen';

const { sidebarPinned, isModuleEnabled } = defineProps<{
  sidebarPinned: boolean;
  isModuleEnabled: (id: SidebarModuleId) => boolean;
}>();

const emit = defineEmits<{
  'open-settings': [];
  'toggle-pinning': [];
}>();

const version = getPoeVersion();
/** 常用詞綴群組的管理器第一次開啟才建立，沒用過 Quick Open 的頁面不必讀範本 */
const templateManager = shallowRef<CriteriaOverlayManager | null>(null);

const runAction = (action: QuickOpenActionId) => {
  switch (action) {
    case 'open-console':
      void openLiveSearchConsole(version);
      return;
    case 'send-to-console':
      void sendCurrentSearchToConsole(version);
      return;
    case 'open-market-analytics':
      void openMarketAnalyticsPage();
      return;
    case 'open-settings':
      emit('open-settings');
      return;
    case 'toggle-sidebar-pinning':
      emit('toggle-pinning');
      return;
    default: {
      const unhandled: never = action;
      console.warn('[PoeXD QuickOpen] 未處理的動作:', unhandled);
    }
  }
};

const actions = computed(() => [
  ...(isModuleEnabled('live-search')
    ? [
        { id: 'open-console' as const, label: t('sidebar.nav.openLiveSearch') },
        { id: 'send-to-console' as const, label: t('common.sendToConsole') },
      ]
    : []),
  ...(isModuleEnabled('market-analytics')
    ? [{ id: 'open-market-analytics' as const, label: t('sidebar.nav.openMarketAnalytics') }]
    : []),
  { id: 'open-settings' as const, label: t('quickOpen.action.openSettings') },
  {
    id: 'toggle-sidebar-pinning' as const,
    label: t(sidebarPinned ? 'quickOpen.action.unpinSidebar' : 'quickOpen.action.pinSidebar'),
  },
]);

const quickOpen = useQuickOpen({
  actions,
  ports: {
    readTemplates() {
      if (!isModuleEnabled('stat-group-template')) return [];
      templateManager.value ??= useCriteriaOverlayManager();
      return templateManager.value.templates.value;
    },
    hasSearchForm: () => isTradeSearchFormUrl(window.location.href),
    applyTemplate(template) {
      void templateManager.value?.applyTemplate(template);
    },
    runAction,
  },
});
const { isOpen, query, activeIndex, visibleItems, isDisabled, moveActive, run } = quickOpen;

// 常用詞綴群組在管理器讀完後才有資料：第一次開啟時範本可能晚一步到
watch(
  () => templateManager.value?.templates.value,
  () => {
    if (isOpen.value) quickOpen.refreshTemplates();
  },
);

const stopListening = listenPoeEvent('poexd-open-quick-open', () => {
  if (isOpen.value) return;
  quickOpen.open();
});
onScopeDispose(stopListening);

const ACTION_ICONS: Record<QuickOpenActionId, LucideIcon> = {
  'open-console': Radio,
  'send-to-console': Send,
  'open-market-analytics': ChartColumn,
  'open-settings': Settings,
  'toggle-sidebar-pinning': Pin,
};
const iconOf = (item: QuickOpenItem): LucideIcon => {
  if (item.kind === 'template') return Layers;
  if (item.action === 'toggle-sidebar-pinning') return sidebarPinned ? PinOff : Pin;
  return ACTION_ICONS[item.action];
};
const KIND_LABEL_KEYS = {
  template: 'quickOpen.kind.template',
  action: 'quickOpen.kind.action',
} as const;

const listEl = useTemplateRef<HTMLElement>('list');
watch(activeIndex, async (index) => {
  await nextTick();
  listEl.value
    ?.querySelector<HTMLElement>(`[data-quick-open-index="${index}"]`)
    ?.scrollIntoView({ block: 'nearest' });
});

const handleKeydown = (event: KeyboardEvent) => {
  if (isImeComposing(event)) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    moveActive(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    run(quickOpen.activeItem.value);
  }
};

const optionId = (index: number) => `poexd-quick-open-option-${index}`;
</script>

<template>
  <Dialog v-model:open="isOpen">
    <DialogContent
      layer="system"
      class="top-[15vh] max-w-[560px] translate-y-0 gap-0 overflow-hidden p-0 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100"
      close-class="hidden"
      data-quick-open
    >
      <DialogTitle class="sr-only">{{ t('quickOpen.title') }}</DialogTitle>
      <DialogDescription class="sr-only">{{ t('quickOpen.hint') }}</DialogDescription>
      <input
        v-model="query"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="poexd-quick-open-list"
        :aria-expanded="visibleItems.length > 0"
        :aria-activedescendant="visibleItems.length > 0 ? optionId(activeIndex) : undefined"
        :placeholder="t('quickOpen.placeholder')"
        :aria-label="t('quickOpen.title')"
        class="h-12 w-full border-0 border-b border-border bg-transparent px-[var(--pxd-space-lg)] text-[length:var(--pxd-font-body)] text-foreground outline-none placeholder:text-muted-foreground"
        data-quick-open-input
        @keydown="handleKeydown"
      />
      <ul
        id="poexd-quick-open-list"
        ref="list"
        role="listbox"
        :aria-label="t('quickOpen.title')"
        class="max-h-[min(60vh,420px)] overflow-y-auto p-[var(--pxd-space-xs)]"
      >
        <li
          v-for="(item, index) in visibleItems"
          :id="optionId(index)"
          :key="item.key"
          role="option"
          :aria-selected="index === activeIndex"
          :aria-disabled="isDisabled(item) || undefined"
          :data-quick-open-index="index"
          :data-quick-open-kind="item.kind"
          :title="isDisabled(item) ? t('quickOpen.templateUnavailable') : undefined"
          class="flex h-9 cursor-pointer items-center gap-[var(--pxd-space-sm)] rounded-md px-[var(--pxd-space-sm)] text-[length:var(--pxd-font-secondary)] text-foreground transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-selected:bg-accent"
          @mousemove="activeIndex = index"
          @click="run(item)"
        >
          <component :is="iconOf(item)" class="size-4 shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
          <span class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
            {{ t(KIND_LABEL_KEYS[item.kind]) }}
          </span>
        </li>
        <li
          v-if="visibleItems.length === 0"
          class="px-[var(--pxd-space-sm)] py-[var(--pxd-space-lg)] text-center text-[length:var(--pxd-font-secondary)] text-muted-foreground"
          data-quick-open-empty
        >
          {{ t('quickOpen.empty') }}
        </li>
      </ul>
      <p
        class="border-t border-border px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
      >
        {{ t('quickOpen.hint') }}
      </p>
    </DialogContent>
  </Dialog>
</template>
