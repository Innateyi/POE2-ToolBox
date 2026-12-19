import { computed, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { StatGroupTemplate } from '@/utils/stat-group-template-store';
import {
  buildQuickOpenItems,
  filterQuickOpenItems,
  type QuickOpenActionId,
  type QuickOpenItem,
} from './quick-open-items';

/** Quick Open 對外的依賴：讀範本、套用範本與執行動作，正式環境由元件接上官方頁面 */
export interface QuickOpenPorts {
  readTemplates(): readonly StatGroupTemplate[];
  /** 目前頁面有沒有官方搜尋表單；沒有時常用詞綴群組無從套用 */
  hasSearchForm(): boolean;
  applyTemplate(template: StatGroupTemplate): void;
  runAction(action: QuickOpenActionId): void;
}

export interface UseQuickOpenOptions {
  ports: QuickOpenPorts;
  actions: MaybeRefOrGetter<readonly { id: QuickOpenActionId; label: string }[]>;
}

export function useQuickOpen({ ports, actions }: UseQuickOpenOptions) {
  const isOpen = shallowRef(false);
  const query = shallowRef('');
  const activeIndex = shallowRef(0);
  const templates = shallowRef<readonly StatGroupTemplate[]>([]);
  const hasSearchForm = shallowRef(false);

  const items = computed(() =>
    buildQuickOpenItems({ templates: templates.value, actions: toValue(actions) }),
  );
  const visibleItems = computed(() => filterQuickOpenItems(items.value, query.value));
  const activeItem = computed<QuickOpenItem | null>(
    () => visibleItems.value[activeIndex.value] ?? null,
  );

  watch(visibleItems, () => {
    activeIndex.value = 0;
  });

  const refreshTemplates = () => {
    templates.value = ports.readTemplates();
  };

  /** 每次開啟都重讀，範本在別的分頁變動後也能立刻找到 */
  const open = () => {
    query.value = '';
    activeIndex.value = 0;
    hasSearchForm.value = ports.hasSearchForm();
    refreshTemplates();
    isOpen.value = true;
  };

  const close = () => {
    isOpen.value = false;
  };

  const isDisabled = (item: QuickOpenItem) => item.kind === 'template' && !hasSearchForm.value;

  const moveActive = (delta: number) => {
    const count = visibleItems.value.length;
    if (count === 0) return;
    activeIndex.value = (activeIndex.value + delta + count) % count;
  };

  /** 範本套到目前搜尋；動作直接執行 */
  const run = (item: QuickOpenItem | null) => {
    if (!item || isDisabled(item)) return;
    close();
    if (item.kind === 'action') {
      ports.runAction(item.action);
      return;
    }
    const template = templates.value.find((entry) => entry.id === item.source.id);
    if (template) ports.applyTemplate(template);
  };

  return {
    isOpen,
    query,
    activeIndex,
    activeItem,
    visibleItems,
    open,
    close,
    refreshTemplates,
    isDisabled,
    moveActive,
    run,
  };
}
