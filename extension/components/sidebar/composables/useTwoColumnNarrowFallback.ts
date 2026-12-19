import { onBeforeUnmount, onMounted, shallowRef, type Ref } from 'vue';
import { TWO_COLUMN_NARROW_ATTR } from '@/utils/two-column-dom-contract';

function readTwoColumnNarrowAttr(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute(TWO_COLUMN_NARROW_ATTR) === 'true'
  );
}

/**
 * 監聽 `<html>` 上的雙欄窄視窗回退旗標（`data-poexd-two-column-narrow`），
 * 供設定頁與導覽步驟即時顯示窄螢幕提示。
 */
export function useTwoColumnNarrowFallback(): Readonly<Ref<boolean>> {
  const isNarrow = shallowRef(readTwoColumnNarrowAttr());
  let observer: MutationObserver | null = null;

  const sync = () => {
    isNarrow.value = readTwoColumnNarrowAttr();
  };

  onMounted(() => {
    sync();
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      observer = new MutationObserver(sync);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: [TWO_COLUMN_NARROW_ATTR],
      });
    }
  });

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });

  return isNarrow;
}
