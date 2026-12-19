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
import {
  ChevronDown,
  ChevronUp,
  MousePointer2,
  MoveHorizontal,
  MoveVertical,
  X,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import PageGuideOfficialResult from './PageGuideOfficialResult.vue';
import PageGuideSetupControls from './PageGuideSetupControls.vue';
import {
  isWideGuideSetupLayout,
  resolveGuideBubbleWidthPx,
  type MockShowcaseLayoutMode,
} from './page-guide-layout';
import { usePageGuide, type PageGuideSession } from './usePageGuide';
import { usePageGuideOverlayGeometry } from './usePageGuideOverlayGeometry';

const { portalTarget, guide: injectedGuide } = defineProps<{
  /** 側欄 shadow root 內的唯一 portal；內容區有 container 查詢會困住 fixed 定位 */
  portalTarget: HTMLElement | null;
  /** 測試可注入隔離的 PageGuideSession；正式環境預設使用共用單例 */
  guide?: PageGuideSession;
}>();

const GUIDE_EASE_CLASS = 'motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]';
const GUIDE_ACTION_CALLOUT_CLASS =
  'pointer-events-none fixed z-(--pxd-z-guide-overlay) flex min-h-[var(--control-height-default)] -translate-y-1/2 items-center gap-[var(--pxd-space-md)] rounded-md border border-primary/80 bg-popover px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] font-medium whitespace-nowrap text-popover-foreground shadow-md';

const guide = injectedGuide ?? usePageGuide();
const anchor = useTemplateRef<HTMLElement>('anchor');
const bubble = useTemplateRef<HTMLElement>('bubble');
const primaryButton = useTemplateRef<InstanceType<typeof Button>>('primaryButton');
const mockLayoutMode = shallowRef<MockShowcaseLayoutMode>('stack');
const viewportWidth = shallowRef(typeof window !== 'undefined' ? window.innerWidth : 1280);

const {
  ringRect,
  spotlightRect,
  bubblePosition,
  sidebarCallouts,
  calloutMetrics,
  resizeIndicator,
  collapseIndicator,
  ringTransitioning,
  bubbleTransitioning,
  cleanup: cleanupOverlayGeometry,
} = usePageGuideOverlayGeometry({
  guide,
  portalTarget: () => portalTarget,
  anchor,
  bubble,
  mockLayoutMode,
});

const mode = computed(() => guide.state.mode);
const step = computed(() => guide.currentStep.value);
const isTour = computed(() => mode.value === 'tour');
const isPreview = computed(() => mode.value === 'preview');
const isLastStep = computed(() => guide.stepNumber.value >= guide.stepCount.value);
const bubbleWidthPx = computed(() =>
  resolveGuideBubbleWidthPx(step.value?.id, mockLayoutMode.value),
);
const isWideSetupLayout = computed(() => {
  const effectiveWidth = Math.min(bubbleWidthPx.value, Math.max(0, viewportWidth.value - 16));
  return isWideGuideSetupLayout(effectiveWidth, guide.setup.fontSizeScale);
});
const progressPercent = computed(() => {
  const total = guide.stepCount.value;
  return total <= 0 ? 0 : Math.min(100, Math.max(0, (guide.stepNumber.value / total) * 100));
});
/** 需要使用者直接操作側欄或官方頁面的步驟，不放頂層全頁遮罩 */
const isInteractive = computed(() => isTour.value && Boolean(step.value?.interactive));
/** 僅開放操作擴充側欄／微縮拉耳、同時於 #poexd-app-root 內側欄之前蓋整面無挖洞黑幕封鎖官方頁 */
const usesUnderlayBackdrop = computed(() => isTour.value && step.value?.interactive === 'sidebar');
/** 開放直接操作官方頁面時，仍保留不擋點擊的輕量遮罩與全視窗主色外框，維持導覽進行中的視覺連續性 */
const usesInteractivePageFrame = computed(() => isTour.value && step.value?.interactive === 'page');
const showReload = computed(() => isTour.value && isLastStep.value && guide.setup.reloadRequired);
const demoCursor = computed(() => (isTour.value ? guide.setup.demoCursor : null));
const resultBilingualPreview = computed(() =>
  Boolean(guide.setup.marketTranslation && guide.setup.marketTranslationResultBilingual),
);

watch(
  () => [mode.value, guide.state.stepId] as const,
  async ([value]) => {
    if (value !== 'tour') return;
    await nextTick();
    primaryButton.value?.focus({ preventScroll: true });
  },
);

function isEditableTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const target = (path[0] ?? event.target) as EventTarget | null;
  if (!(target instanceof HTMLElement)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

function handleKeydown(event: KeyboardEvent) {
  if (mode.value === 'idle') return;
  if (event.key === 'Escape') {
    const portalRoot = portalTarget ?? document;
    const sidebarRoot = anchor.value?.getRootNode();
    const floatingSelectors =
      '[data-slot="select-content"][data-state="open"], [data-slot="popover-content"][data-state="open"]';
    const hasOpenFloating = Boolean(
      portalRoot.querySelector(floatingSelectors) ||
      (sidebarRoot instanceof ShadowRoot && sidebarRoot.querySelector(floatingSelectors)),
    );
    if (hasOpenFloating) return;
    event.preventDefault();
    void guide.stop();
    return;
  }
  if (!isTour.value) return;
  if (event.altKey || event.ctrlKey || event.metaKey || isEditableTarget(event)) return;
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    void guide.nextStep();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    void guide.previousStep();
  }
}

function handleViewportResize() {
  viewportWidth.value = window.innerWidth;
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, true);
  window.addEventListener('resize', handleViewportResize, { passive: true });
});

onBeforeUnmount(() => {
  cleanupOverlayGeometry();
  window.removeEventListener('keydown', handleKeydown, true);
  window.removeEventListener('resize', handleViewportResize);
  void guide.stop();
});

const ringStyle = computed(() => {
  const rect = ringRect.value;
  if (!rect) return undefined;
  return {
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  };
});

const spotlightStyle = computed(() => {
  const rect = spotlightRect.value;
  if (!rect) return undefined;
  return {
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  };
});

const bubbleStyle = computed(() => {
  const position = bubblePosition.value;
  const widthStyle = isTour.value
    ? { width: `min(${bubbleWidthPx.value}px, calc(100vw - 16px))` }
    : {};
  // 第一次量到尺寸前先藏起來，避免閃在左上角
  if (!position) return { top: '0px', left: '0px', ...widthStyle, visibility: 'hidden' as const };
  return { top: `${position.top}px`, left: `${position.left}px`, ...widthStyle };
});

const calloutLayoutStyle = computed(() => {
  const m = calloutMetrics.value;
  if (!m) {
    return {
      gridTemplateColumns: 'auto 1px auto',
      minHeight: '34px',
    };
  }
  return {
    gridTemplateColumns: `${m.titleWidth}px 1px minmax(0, 1fr)`,
    width: `${m.cardWidth}px`,
    minHeight: `${m.height}px`,
  };
});

const previewBarStyle = computed(() => {
  const rect = spotlightRect.value;
  if (!rect) return undefined;
  return {
    top: `${Math.max(8, rect.top - 42)}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
  };
});
</script>

<template>
  <span ref="anchor" hidden />
  <!-- 僅開放操作擴充的步驟（interactive === 'sidebar'）：就地渲染於 #poexd-app-root 內 .pxd-sidebar-wrapper 之前，100% 封鎖官方頁並讓側欄／拉耳自然浮在上方，維持單一 Portal 契約 -->
  <div
    v-if="usesUnderlayBackdrop"
    data-page-guide-underlay-blocker
    class="pointer-events-auto fixed inset-0 bg-black/72"
  />
  <Teleport :to="portalTarget" :disabled="!portalTarget">
    <template v-if="mode !== 'idle'">
      <!-- 導覽中擋住頁面與示範視窗點擊；沒有外框時整片變暗 -->
      <div
        v-if="isTour && !isInteractive"
        data-page-guide-blocker
        class="fixed inset-0 z-(--pxd-z-guide-blocker)"
        :class="ringRect || spotlightRect ? 'bg-transparent' : 'bg-black/72'"
      />

      <!-- 開放直接檢視與操作官方頁面的步驟：不擋點擊，以輕量遮罩與全視窗主色框線維持導覽進行中的視覺連續性 -->
      <div
        v-if="usesInteractivePageFrame"
        data-page-guide-page-frame
        aria-hidden="true"
        class="pointer-events-none fixed inset-0 z-(--pxd-z-guide-ring) bg-black/20 shadow-[inset_0_0_0_2px_var(--primary)]"
      />

      <div
        v-if="isTour && spotlightRect && !usesUnderlayBackdrop"
        data-page-guide-spotlight
        class="pointer-events-none fixed z-(--pxd-z-guide-ring) rounded-md shadow-[0_0_0_9999px_rgb(0_0_0/0.72)]"
        :style="spotlightStyle"
      />

      <div
        v-if="ringRect"
        data-page-guide-ring
        class="pointer-events-none fixed z-(--pxd-z-guide-ring) rounded-md border-2 border-primary"
        :class="[
          isTour && !spotlightRect && !usesUnderlayBackdrop
            ? 'shadow-[0_0_0_9999px_rgb(0_0_0/0.72)]'
            : '',
          ringTransitioning
            ? [
                'motion-safe:transition-[top,left,width,height] motion-safe:duration-200',
                GUIDE_EASE_CLASS,
              ]
            : '',
        ]"
        :style="ringStyle"
      >
        <span
          v-if="!isTour"
          class="absolute inset-[-4px] rounded-[inherit] border border-primary/55"
        />
      </div>

      <!-- 第 3 步：標示可拖曳調整寬度的側欄內側邊緣 -->
      <template v-if="resizeIndicator">
        <div
          data-page-guide-resize-handle
          aria-hidden="true"
          class="pointer-events-none fixed z-(--pxd-z-guide-overlay)"
          :style="{
            top: `${resizeIndicator.top}px`,
            left: `${resizeIndicator.left}px`,
            width: `${resizeIndicator.width}px`,
            height: `${resizeIndicator.height}px`,
          }"
        >
          <span class="absolute inset-y-0 left-1/2 w-[6px] -translate-x-1/2 bg-primary/15" />
          <span class="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-primary" />
        </div>

        <div
          data-page-guide-resize-grip
          aria-hidden="true"
          class="pointer-events-none fixed z-(--pxd-z-guide-overlay) flex h-8 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-none border border-primary bg-popover text-primary shadow-md"
          :style="{
            top: `${resizeIndicator.anchorY}px`,
            left: `${resizeIndicator.centerX}px`,
          }"
        >
          <MoveHorizontal class="size-[var(--control-icon-sm)]" />
        </div>

        <div
          data-page-guide-resize-callout
          :data-callout-side="resizeIndicator.side"
          :class="GUIDE_ACTION_CALLOUT_CLASS"
          :style="{
            top: `${resizeIndicator.anchorY}px`,
            ...(resizeIndicator.calloutLeft !== undefined
              ? { left: `${resizeIndicator.calloutLeft}px` }
              : {}),
            ...(resizeIndicator.calloutRight !== undefined
              ? { right: `${resizeIndicator.calloutRight}px` }
              : {}),
          }"
        >
          <span
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center"
            :class="
              resizeIndicator.side === 'right' ? '-left-3 flex-row' : '-right-3 flex-row-reverse'
            "
          >
            <span class="size-1.5 rounded-full bg-primary" />
            <span class="h-px w-1.5 bg-primary/70" />
          </span>
          <MoveHorizontal class="size-[var(--control-icon-sm)] shrink-0 text-primary" />
          <span>{{ t('pageGuide.tour.appearance.resizeCallout') }}</span>
        </div>
      </template>

      <!-- 第 5 步：微縮拉耳旁的靜態上下拖曳軌道與就地標註 -->
      <template v-if="collapseIndicator">
        <div
          v-if="collapseIndicator.upperRail"
          data-page-guide-collapse-track="upper"
          aria-hidden="true"
          class="pointer-events-none fixed z-(--pxd-z-guide-overlay) flex -translate-x-1/2 flex-col items-center text-primary/85"
          :style="{
            top: `${collapseIndicator.upperRail.top}px`,
            left: `${collapseIndicator.railX}px`,
            height: `${collapseIndicator.upperRail.height}px`,
          }"
        >
          <ChevronUp class="size-3.5 shrink-0" />
          <span class="mt-0.5 flex-1 border-l border-dashed border-primary/75" />
        </div>

        <div
          v-if="collapseIndicator.lowerRail"
          data-page-guide-collapse-track="lower"
          aria-hidden="true"
          class="pointer-events-none fixed z-(--pxd-z-guide-overlay) flex -translate-x-1/2 flex-col items-center text-primary/85"
          :style="{
            top: `${collapseIndicator.lowerRail.top}px`,
            left: `${collapseIndicator.railX}px`,
            height: `${collapseIndicator.lowerRail.height}px`,
          }"
        >
          <span class="mb-0.5 flex-1 border-l border-dashed border-primary/75" />
          <ChevronDown class="size-3.5 shrink-0" />
        </div>

        <div
          data-page-guide-collapse-callout
          :data-callout-side="collapseIndicator.edge === 'left' ? 'right' : 'left'"
          :class="GUIDE_ACTION_CALLOUT_CLASS"
          :style="{
            top: `${collapseIndicator.anchorY}px`,
            ...(collapseIndicator.calloutLeft !== undefined
              ? { left: `${collapseIndicator.calloutLeft}px` }
              : {}),
            ...(collapseIndicator.calloutRight !== undefined
              ? { right: `${collapseIndicator.calloutRight}px` }
              : {}),
          }"
        >
          <span
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center"
            :class="
              collapseIndicator.edge === 'left' ? '-left-3 flex-row' : '-right-3 flex-row-reverse'
            "
          >
            <span class="size-1.5 rounded-full bg-primary" />
            <span class="h-px w-1.5 bg-primary/70" />
          </span>
          <MoveVertical class="size-[var(--control-icon-sm)] shrink-0 text-primary" />
          <span>{{ t('pageGuide.tour.collapse.callout') }}</span>
        </div>
      </template>

      <!-- 第 4 步：側邊欄各功能圖示旁就地標註 -->
      <div
        v-for="callout in sidebarCallouts"
        :key="callout.id"
        data-page-guide-callout
        :data-callout-id="callout.id"
        class="pointer-events-none fixed z-(--pxd-z-guide-overlay) grid -translate-y-1/2 items-center gap-x-[var(--pxd-space-lg)] rounded-md border border-border bg-popover px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] leading-snug text-popover-foreground shadow-md"
        :style="{
          top: `${callout.top}px`,
          ...(callout.left !== undefined ? { left: `${callout.left}px` } : {}),
          ...(callout.right !== undefined ? { right: `${callout.right}px` } : {}),
          ...calloutLayoutStyle,
        }"
      >
        <span
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center"
          :class="callout.side === 'right' ? '-left-3 flex-row' : '-right-3 flex-row-reverse'"
        >
          <span class="size-1.5 rounded-full bg-primary" />
          <span class="h-px w-1.5 bg-primary/70" />
        </span>
        <span data-callout-title class="whitespace-nowrap font-medium text-foreground">
          {{ t(callout.titleKey) }}
        </span>
        <span data-callout-divider class="h-3.5 w-px bg-border" aria-hidden="true" />
        <span data-callout-desc class="text-muted-foreground">
          {{ t(callout.descKey) }}
        </span>
      </div>

      <section
        v-if="isTour && step"
        ref="bubble"
        data-page-guide-bubble
        :data-step-id="step.id"
        :data-interactive-page="usesInteractivePageFrame ? 'true' : undefined"
        role="dialog"
        aria-modal="true"
        :aria-label="t('pageGuide.nav.aria')"
        class="fixed z-(--pxd-z-guide-overlay) flex flex-col gap-[var(--pxd-space-xl)] overflow-hidden rounded-md border bg-popover p-[var(--pxd-pane-padding)] text-popover-foreground"
        :class="[
          usesInteractivePageFrame ? 'border-primary shadow-xl' : 'border-border shadow-lg',
          bubbleTransitioning
            ? ['motion-safe:transition-[top,left] motion-safe:duration-300', GUIDE_EASE_CLASS]
            : '',
        ]"
        :style="bubbleStyle"
      >
        <div
          data-page-guide-progress
          aria-hidden="true"
          class="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-muted/60"
        >
          <div
            :class="[
              'h-full w-full origin-left bg-primary motion-safe:transition-transform motion-safe:duration-200',
              GUIDE_EASE_CLASS,
            ]"
            :style="{ transform: `scaleX(${progressPercent / 100})` }"
          />
        </div>
        <div
          data-page-guide-header
          class="flex items-center justify-between gap-[var(--pxd-space-lg)]"
        >
          <h2
            data-page-guide-title
            class="m-0 text-[length:var(--pxd-font-heading)] font-medium leading-snug"
          >
            {{ t(step.titleKey) }}
          </h2>
          <div class="flex shrink-0 items-center gap-[var(--pxd-space-md)]">
            <span
              data-page-guide-counter
              class="text-[length:var(--pxd-font-secondary)] tabular-nums text-muted-foreground"
            >
              {{
                t('pageGuide.nav.counter', {
                  current: guide.stepNumber.value,
                  total: guide.stepCount.value,
                })
              }}
            </span>
            <button
              type="button"
              data-page-guide-action="close"
              :title="t('pageGuide.nav.close')"
              :aria-label="t('pageGuide.nav.close')"
              class="inline-flex size-[var(--control-height-sm)] items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              @click="guide.stop()"
            >
              <X class="size-[var(--control-icon-sm)]" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div class="flex flex-col gap-[var(--pxd-space-lg)]">
          <p class="m-0 text-[length:var(--pxd-font-body)] leading-[1.6] text-foreground">
            {{ t(step.bodyKey) }}
          </p>
          <PageGuideSetupControls
            v-if="step.setup"
            :guide="guide"
            :kind="step.setup"
            :step-id="step.id"
            :focus="step.demoFocus"
            :wide="isWideSetupLayout"
          />
        </div>
        <div
          v-if="showReload"
          data-page-guide-reload
          class="flex items-center justify-between gap-[var(--pxd-space-md)] rounded-sm border border-border bg-card px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)] text-[length:var(--pxd-font-secondary)] text-foreground"
        >
          <span>{{ t('common.reloadToApply') }}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-page-guide-action="reload"
            @click="guide.reload()"
          >
            {{ t('common.reload') }}
          </Button>
        </div>
        <div
          data-page-guide-footer
          class="flex items-center justify-between gap-[var(--pxd-space-lg)]"
        >
          <div class="flex items-center gap-[var(--pxd-space-md)]">
            <Button
              v-if="!isLastStep"
              type="button"
              variant="ghost"
              size="sm"
              data-page-guide-action="skip"
              @click="guide.stop()"
            >
              {{ t('pageGuide.nav.skip') }}
            </Button>
            <span v-if="!isLastStep" aria-hidden="true" class="h-3.5 w-px bg-border" />
            <span
              data-page-guide-shortcuts
              :title="t('pageGuide.nav.shortcutHint')"
              class="inline-flex items-center gap-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              <kbd
                class="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded border border-border bg-muted px-[4px] font-sans text-[length:var(--pxd-font-micro)] leading-none"
                aria-hidden="true"
              >
                ←
              </kbd>
              <kbd
                class="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded border border-border bg-muted px-[4px] font-sans text-[length:var(--pxd-font-micro)] leading-none"
                aria-hidden="true"
              >
                →
              </kbd>
            </span>
          </div>
          <div class="flex items-center gap-[var(--pxd-space-md)]">
            <Button
              v-if="guide.stepNumber.value > 1"
              type="button"
              variant="outline"
              size="sm"
              data-page-guide-action="previous"
              @click="guide.previousStep()"
            >
              {{ t('pageGuide.nav.previous') }}
            </Button>
            <Button
              ref="primaryButton"
              type="button"
              size="sm"
              :data-page-guide-action="isLastStep ? 'done' : 'next'"
              @click="guide.nextStep()"
            >
              {{ isLastStep ? t('pageGuide.nav.done') : t('pageGuide.nav.next') }}
            </Button>
          </div>
        </div>
      </section>

      <!-- 設定頁借用官方示意結果列時的輕量頂部預覽列：不遮罩頁面、可隨時關閉 -->
      <div
        v-if="isPreview && previewBarStyle"
        data-page-guide-preview-bar
        class="fixed z-(--pxd-z-guide-overlay) flex items-center justify-between gap-[var(--pxd-space-sm)] rounded-sm border border-border bg-popover px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] shadow-md"
        :style="previewBarStyle"
      >
        <span class="text-[length:var(--pxd-font-caption)] font-medium text-popover-foreground">
          {{ t('pageGuide.preview.badge') }}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-page-guide-preview-close
          @click="guide.closeResultPreview()"
        >
          <X />
          {{ t('pageGuide.preview.close') }}
        </Button>
      </div>

      <div
        v-else-if="!isTour && !isPreview && guide.state.label"
        ref="bubble"
        data-page-guide-label
        class="pointer-events-none fixed z-(--pxd-z-guide-overlay) max-w-[min(260px,calc(100vw-16px))] rounded-sm bg-primary px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] font-medium text-primary-foreground shadow-md"
        :style="bubbleStyle"
      >
        {{ guide.state.label }}
      </div>

      <!-- 收合／詞綴／階級示範的模擬滑鼠：位置變化用 transition 補間，按下時縮小並出現點擊圈 -->
      <div
        v-if="demoCursor"
        data-page-guide-cursor
        :data-pressed="demoCursor.pressed ? 'true' : undefined"
        class="pointer-events-none fixed top-0 left-0 z-(--pxd-z-guide-overlay)"
        :class="
          demoCursor.pressed
            ? ''
            : ['motion-safe:transition-transform motion-safe:duration-500', GUIDE_EASE_CLASS]
        "
        :style="{ transform: `translate(${demoCursor.x}px, ${demoCursor.y}px)` }"
      >
        <span
          v-if="demoCursor.pressed"
          class="absolute -top-3 -left-3 size-6 rounded-full border-2 border-primary motion-safe:animate-ping"
        />
        <MousePointer2
          :class="[
            'size-6 fill-foreground text-background drop-shadow-md motion-safe:transition-transform motion-safe:duration-150',
            GUIDE_EASE_CLASS,
            demoCursor.pressed ? 'scale-85' : '',
          ]"
        />
      </div>
    </template>
  </Teleport>

  <!-- 結果步驟的示意結果列：放在官方頁面裡，讓官方樣式套用 -->
  <PageGuideOfficialResult
    v-if="guide.state.demoFocus"
    :features="guide.setup.resultFeatures"
    :result-bilingual="resultBilingualPreview"
    :highlight-style="guide.setup.resultModHighlightStyle"
    :highlight-color="guide.setup.resultModHighlightColor"
    :tour-mode="isTour"
    :demo-focus="guide.state.demoFocus"
    :font-size-scale="guide.setup.fontSizeScale"
    @layout-mode-change="mockLayoutMode = $event"
  />
</template>
