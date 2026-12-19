<script setup lang="ts">
import { computed } from 'vue';
import {
  useCriteriaOverlayManager,
  type CriteriaOverlayManager,
} from '@/entrypoints/content/logic/criteria-overlay-manager';
import {
  useSearchPreviewDraft,
  type TradeSearchPreviewData,
} from '../composables/useTradeSearchPreview';
import ItemPreviewPopover from '../item-preview/ItemPreviewPopover.vue';
import TradeSearchPreviewContent from './TradeSearchPreviewContent.vue';
import { provideTradeSearchPreviewContext } from './search-preview-context';

/**
 * 以點擊切換、固定顯示的 Search Preview（見 GLOSSARY.md）。可從中把條件疊加到目前搜尋。
 */
const {
  open = false,
  side = 'right',
  previewData = null,
  reference = null,
  sourceName = '',
  manager: managerProp = null,
  readUrl = () => window.location.href,
  canOpenSearch = false,
  rawQuery = null,
  canOverwrite = false,
  overwriteBusy = false,
  overwriteLabel = '',
  overwriteTitle = '',
  tunable = false,
  statsOnly = false,
} = defineProps<{
  open?: boolean;
  side?: 'left' | 'right' | 'top' | 'bottom';
  previewData?: TradeSearchPreviewData | null;
  reference?: HTMLElement | null;
  /** 預覽來源的名稱，用於疊加後的提示。 */
  sourceName?: string;
  /** 測試可注入；正式環境使用頁面共用的管理器。 */
  manager?: CriteriaOverlayManager | null;
  /** 測試可注入；預設讀取目前網址。 */
  readUrl?: () => string;
  /** 是否在預覽工具列顯示前往搜尋／開新分頁按鈕。 */
  canOpenSearch?: boolean;
  /** 解碼後的原始 query JSON，供書籤／歷史臨時微調條件。 */
  rawQuery?: Record<string, unknown> | null;
  /** 書籤預覽允許把微調結果覆蓋寫回書籤。 */
  canOverwrite?: boolean;
  overwriteBusy?: boolean;
  overwriteLabel?: string;
  overwriteTitle?: string;
  /** 沒有搜尋網址也允許以 rawQuery 暫時微調（常用詞綴群組）。 */
  tunable?: boolean;
  /** 條件只有詞綴群組（常用詞綴群組），不提供上架狀態微調。 */
  statsOnly?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  'open-search': [
    payload: { mode: 'current' | 'new-tab'; modifiedQuery: Record<string, unknown> | null },
  ];
  'overwrite-search': [modifiedQuery: Record<string, unknown>];
}>();

const manager = managerProp ?? useCriteriaOverlayManager();

const draft = useSearchPreviewDraft({
  open: () => open,
  previewData: () => previewData,
  rawQuery: () => rawQuery,
  reference: () => reference,
  sourceName: () => sourceName,
  canOpenSearch: () => canOpenSearch,
  tunable: () => tunable,
  manager,
  readUrl: () => readUrl(),
});

function handleOpenSearch(mode: 'current' | 'new-tab'): void {
  emit('open-search', { mode, modifiedQuery: draft.getModifiedQuery() });
}

function handleOverwriteBookmark(): void {
  const cloned = draft.consumeDraftForOverwrite();
  if (cloned) emit('overwrite-search', cloned);
}

provideTradeSearchPreviewContext({
  previewData: draft.effectivePreviewData,
  resetKey: computed(() => previewData),
  canOverlay: draft.canOverlay,
  canUndo: manager.canUndo,
  overlayBusy: manager.busy,
  overlayHint: draft.overlayHint,
  sourceName: computed(() => sourceName),
  closable: computed(() => true),
  canOpenSearch: computed(() => canOpenSearch),
  canTune: draft.canTune,
  isModified: draft.isModified,
  canOverwrite: computed(() => canOverwrite),
  overwriteBusy: computed(() => overwriteBusy),
  overwriteLabel: computed(() => overwriteLabel),
  overwriteTitle: computed(() => overwriteTitle),
  canTuneStatus: computed(() => !statsOnly),
  onClose: () => emit('update:open', false),
  onOverlay: draft.overlay,
  onUndo: () => {
    void manager.undo();
  },
  onOpenSearch: handleOpenSearch,
  onSetStatus: draft.setStatus,
  onSetStatGroupDisabled: draft.setStatGroupDisabled,
  onSetStatGroupBound: draft.setStatGroupBound,
  onSetStatGroupType: draft.setStatGroupType,
  onSetStatFilterDisabled: draft.setStatFilterDisabled,
  onSetStatFilterBound: draft.setStatFilterBound,
  onSetStatFilterDomain: draft.setStatFilterDomain,
  onResetTune: draft.resetTune,
  onOverwriteBookmark: handleOverwriteBookmark,
});
</script>

<template>
  <ItemPreviewPopover
    :open="open"
    :side="side"
    :reference="reference"
    data-test="search-preview-popover"
    @update:open="(val: boolean) => emit('update:open', val)"
  >
    <TradeSearchPreviewContent />
  </ItemPreviewPopover>
</template>
