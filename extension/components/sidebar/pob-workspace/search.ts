import { readonly, shallowRef } from 'vue';
import { DEFAULT_SEARCH_DEBOUNCE_MS } from '../composables/useDebouncedSearch';
import type { PobWorkspaceTimer } from './session';

/**
 * Workspace 內部的搜尋框部件：輸入字串、是否顯示，以及給篩選用的防抖字串。
 * 清空時立即生效，畫面零延遲復原；計時器可注入，測試不必等真實時間。
 */
export function createPobSearch(timers: PobWorkspaceTimer) {
  const query = shallowRef('');
  const debouncedQuery = shallowRef('');
  const isVisible = shallowRef(false);
  let timer: unknown;

  const cancel = () => {
    if (timer === undefined) return;
    timers.clearTimeout(timer);
    timer = undefined;
  };

  const setQuery = (next: string) => {
    query.value = next;
    cancel();
    if (!next.trim()) {
      debouncedQuery.value = next;
      return;
    }
    timer = timers.setTimeout(() => {
      timer = undefined;
      debouncedQuery.value = query.value;
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
  };

  const open = () => {
    isVisible.value = true;
  };

  const close = () => {
    isVisible.value = false;
    setQuery('');
  };

  return {
    query: readonly(query),
    debouncedQuery: readonly(debouncedQuery),
    isVisible: readonly(isVisible),
    setQuery,
    open,
    close,
    dispose: cancel,
  };
}
