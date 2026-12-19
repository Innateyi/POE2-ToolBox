import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  readonly,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
} from 'vue';
import {
  SIDEBAR_LAYOUT_TRANSITION_EASING,
  SIDEBAR_LAYOUT_TRANSITION_MS,
} from '@/utils/sidebar-motion';

export type SidebarCollapseAnimationState = 'collapsing' | 'expanding' | null;

export interface UseSidebarCollapseAnimationOptions {
  wrapperEl: MaybeRefOrGetter<HTMLElement | null>;
  isCollapsed: MaybeRefOrGetter<boolean>;
  sidebarPosition: MaybeRefOrGetter<'left' | 'right'>;
}

/**
 * 展開/收合動畫：面板維持完整寬度，整個往頁面外側平移（只動 transform，不重排版面），
 * 與官方頁面讓位用同樣的時間與曲線，而且在同一個畫格起跑，面板內緣剛好貼著頁面邊緣移動。
 * 用 Web Animations 起跑，不必先畫一格起點；收合時平移結束才換成收合標籤。
 */
export function useSidebarCollapseAnimation({
  wrapperEl,
  isCollapsed,
  sidebarPosition,
}: UseSidebarCollapseAnimationOptions) {
  const collapseAnimation = shallowRef<SidebarCollapseAnimationState>(null);
  const showCollapsedTab = computed(() => toValue(isCollapsed) && collapseAnimation.value === null);

  let runningCollapseAnimation: Animation | null = null;
  let collapseAnimationTimer: ReturnType<typeof setTimeout> | undefined;

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

  const finishCollapseAnimation = () => {
    clearTimeout(collapseAnimationTimer);
    collapseAnimationTimer = undefined;
    const animation = runningCollapseAnimation;
    runningCollapseAnimation = null;
    collapseAnimation.value = null;
    // 收合用 fill: forwards 停在畫面外；和換成收合標籤在同一次渲染移除
    animation?.cancel();
  };

  const playCollapseAnimation = (collapsing: boolean) => {
    finishCollapseAnimation();
    if (prefersReducedMotion()) return;
    collapseAnimation.value = collapsing ? 'collapsing' : 'expanding';
    // 沒有 Web Animations（或動畫沒結束事件）時的保險
    collapseAnimationTimer = setTimeout(
      finishCollapseAnimation,
      SIDEBAR_LAYOUT_TRANSITION_MS + 100,
    );
    void nextTick(() => {
      const el = toValue(wrapperEl);
      if (!el || typeof el.animate !== 'function' || collapseAnimation.value === null) return;
      const offscreen = `translateX(${toValue(sidebarPosition) === 'left' ? '-100%' : '100%'})`;
      const animation = el.animate(
        [
          { transform: collapsing ? 'translateX(0)' : offscreen },
          { transform: collapsing ? offscreen : 'translateX(0)' },
        ],
        {
          duration: SIDEBAR_LAYOUT_TRANSITION_MS,
          easing: SIDEBAR_LAYOUT_TRANSITION_EASING,
          fill: collapsing ? 'forwards' : 'none',
        },
      );
      runningCollapseAnimation = animation;
      // finishCollapseAnimation 會刻意 cancel()，依規格 finished 會以 AbortError reject；
      // 這是預期的結束方式，不是錯誤，接住避免成為未處理的 rejection
      animation.finished?.catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
      });
      animation.onfinish = () => {
        if (runningCollapseAnimation === animation) finishCollapseAnimation();
      };
    });
  };

  if (getCurrentScope()) {
    onScopeDispose(finishCollapseAnimation);
  }

  return {
    collapseAnimation: readonly(collapseAnimation),
    showCollapsedTab,
    playCollapseAnimation,
    finishCollapseAnimation,
  };
}
