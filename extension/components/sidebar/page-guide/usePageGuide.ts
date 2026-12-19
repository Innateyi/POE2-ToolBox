import { computed, effectScope, nextTick, reactive, readonly, shallowRef } from 'vue';
import type { PageGuideDemoAction } from '@/utils/cross-world-rpc';
import { t } from '@/utils/i18n';
import { shouldOfferMarketTranslation } from '@/utils/onboarding';
import { SIDEBAR_LAYOUT_TRANSITION_MS } from '@/utils/sidebar-motion';
import { isTradeSearchFormUrl } from '@/utils/trade-search-identity';
import {
  createPageGuideHostBridge,
  type FilterPaneDemoHandle,
  type FilterPaneSnapshot,
  type PageGuideEnvironment,
  type PageGuideHost,
} from './page-guide-host-bridge';
import type { PageGuideSetupState } from './page-guide-setup';
import {
  findPageGuideElement,
  getPageGuideTarget,
  type PageGuideNeed,
  type PageGuideTargetId,
} from './page-guide-targets';
import {
  PAGE_GUIDE_TOUR_STEPS,
  type PageGuideDemoFocus,
  type PageGuideStepCondition,
  type PageGuideTourStep,
} from './page-guide-tour';
import { usePageGuideDemoRunner } from './usePageGuideDemoRunner';
import { usePageGuidePreferences } from './usePageGuidePreferences';

export type {
  FilterPaneDemoHandle,
  FilterPaneSnapshot,
  PageGuideEnvironment,
  PageGuideHost,
  PageGuideSetupState,
};

/** 單點指出的外框停留時間 */
const POINT_DURATION_MS = 3200;
/** 示範條件加入後，等官方與 T 階按鈕重新渲染 */
const DEMO_RENDER_WAIT_MS = 160;
/** 示範畫面出現後，找外框新目標的重試次數與間隔 */
const DEMO_TARGET_RETRIES = 10;
const DEMO_TARGET_RETRY_MS = 50;

export type GuideMode = 'idle' | 'point' | 'tour' | 'preview';

export interface PageGuideSessionOptions {
  steps?: readonly PageGuideTourStep[];
}

type ActiveDemoAction = Exclude<PageGuideDemoAction, 'restore'>;

/** 需要先在官方頁面暫時補出元素的位置，對應要送出的示範動作 */
const DEMO_ACTION_BY_NEED: Partial<Record<PageGuideNeed, ActiveDemoAction>> = {
  filters: 'show-filters',
  'stat-filter': 'add-stat-filter',
};

/**
 * Page Guide Session：以獨立 `effectScope` 統一管理導覽狀態機、偏好設定子模組、
 * 互動示範腳本子模組與 DOM 橋接，並支援完整 `dispose()` 釋放。
 */
export function createPageGuideSession(
  initialHost?: PageGuideHost,
  options: PageGuideSessionOptions = {},
) {
  const steps = options.steps ?? PAGE_GUIDE_TOUR_STEPS;
  const scope = effectScope(true);

  const session = scope.run(() => {
    const attachedHost = shallowRef<PageGuideHost | null>(null);
    const bridge = createPageGuideHostBridge(attachedHost);

    const stateWritable = reactive({
      mode: 'idle' as GuideMode,
      /** 目前步驟在「會出現的步驟」中的位置 */
      stepIndex: 0,
      stepId: '',
      label: '',
      /** 結果步驟或設定預覽顯示的示意結果列；null 時不顯示 */
      demoFocus: null as PageGuideDemoFocus | null,
    });
    const elementWritable = shallowRef<Element | null>(null);

    let activeDemoAction: PageGuideDemoAction | null = null;
    let pendingDemoStatFilter: { promise: Promise<boolean>; token: number } | null = null;
    let pointTimer: ReturnType<typeof setTimeout> | undefined;
    let runToken = 0;
    let expandOnTourExit = false;

    const currentStep = computed(() =>
      stateWritable.mode === 'tour'
        ? (steps.find((step) => step.id === stateWritable.stepId) ?? null)
        : null,
    );

    const prefs = usePageGuidePreferences({
      attachedHost,
      bridge,
      shouldRevealTwoColumnOnEnable: () =>
        stateWritable.mode === 'tour' && currentStep.value?.needs === 'filters',
    });

    const reconcileStaleDemo = (action: ActiveDemoAction) => {
      if (
        activeDemoAction === action ||
        (action === 'show-filters' && activeDemoAction === 'add-stat-filter')
      ) {
        return;
      }
      const reopenFilters = activeDemoAction === 'show-filters';
      activeDemoAction = null;
      const currentToken = runToken;
      void bridge.requestDemo('restore').then(() => {
        if (reopenFilters && currentToken === runToken && !activeDemoAction) {
          void requestDemoForToken('show-filters', currentToken);
        }
      });
    };

    const requestDemoForToken = async (
      action: ActiveDemoAction,
      token: number,
    ): Promise<boolean> => {
      const ok = await bridge.requestDemo(action);
      if (token !== runToken) {
        if (ok) reconcileStaleDemo(action);
        return false;
      }
      if (ok && (action === 'add-stat-filter' || !activeDemoAction)) activeDemoAction = action;
      return ok;
    };

    const restoreDemo = async () => {
      pendingDemoStatFilter = null;
      bridge.restoreTwoColumnFilters();
      if (!activeDemoAction) return;
      activeDemoAction = null;
      await bridge.requestDemo('restore');
    };

    /** 供第 6 步／第 7 步確保專用示範詞綴已插入，避免頁面上原有其他詞綴干擾第 7 步目標 */
    const ensureDemoStatFilter = async (token = runToken): Promise<boolean> => {
      bridge.ensureTwoColumnFiltersVisible();
      if (activeDemoAction === 'add-stat-filter') return token === runToken;
      if (pendingDemoStatFilter) {
        pendingDemoStatFilter.token = token;
        return pendingDemoStatFilter.promise;
      }
      const entry = { token, promise: Promise.resolve(false) };
      const run = (async () => {
        const ok = await bridge.requestDemo('add-stat-filter');
        if (entry.token !== runToken) {
          if (ok) reconcileStaleDemo('add-stat-filter');
          return false;
        }
        if (ok) {
          activeDemoAction = 'add-stat-filter';
          await bridge.wait(DEMO_RENDER_WAIT_MS);
          for (let attempt = 0; attempt < DEMO_TARGET_RETRIES; attempt += 1) {
            if (entry.token !== runToken) return false;
            if (bridge.queryPage('[data-poexd-page-guide-demo="true"] .poexd-tier-trigger')) break;
            await bridge.wait(DEMO_TARGET_RETRY_MS);
          }
        }
        return ok && entry.token === runToken;
      })();
      entry.promise = run;
      pendingDemoStatFilter = entry;
      try {
        return await run;
      } finally {
        if (pendingDemoStatFilter === entry) pendingDemoStatFilter = null;
      }
    };

    const demoRunner = usePageGuideDemoRunner({
      bridge,
      getDisplayLocale: prefs.getDisplayLocale,
      getRunToken: () => runToken,
      ensureDemoStatFilter,
      setDemoPlaying: prefs.setDemoPlaying,
      setDemoCursor: prefs.setDemoCursor,
    });

    // ---- Step visibility & state machine ----
    const isConditionMet = (condition: PageGuideStepCondition): boolean => {
      if (condition === 'trade-search-form') {
        // 快捷篩選列只出現在一般搜尋頁（以物易物等頁面不顯示），其他頁面跳過這一步
        const { pageUrl } = bridge.getEnvironment();
        return pageUrl === undefined || isTradeSearchFormUrl(pageUrl);
      }
      if (condition !== 'market-translation-offer') return false;
      const env = bridge.getEnvironment();
      return shouldOfferMarketTranslation({
        hostname: env.hostname,
        pathname: env.pathname,
        displayLocale: prefs.getDisplayLocale(),
        browserLocale: env.browserLocale,
      });
    };

    /** 條件會在導覽中改變（例如第一步換了語言），每次重新計算 */
    const visibleSteps = computed(() => {
      // 依賴 attachedHost 以在 attach/detach 後重新評估環境條件
      void attachedHost.value;
      return steps.filter((step) => !step.when || isConditionMet(step.when));
    });

    const locate = async (targetId: PageGuideTargetId, token: number): Promise<Element | null> => {
      const target = getPageGuideTarget(targetId);
      bridge.revealResults(target.needs === 'results');
      if (target.needs === 'filters' || target.needs === 'stat-filter') {
        bridge.ensureTwoColumnFiltersVisible();
      }
      const found = findPageGuideElement(target, bridge.roots());
      const demoAction = target.needs ? DEMO_ACTION_BY_NEED[target.needs] : undefined;
      if (found || !demoAction) return found;
      await requestDemoForToken(demoAction, token);
      if (token !== runToken) return null;
      await bridge.wait(DEMO_RENDER_WAIT_MS);
      return token === runToken ? findPageGuideElement(target, bridge.roots()) : null;
    };

    const prepareStep = async (step: PageGuideTourStep) => {
      const scopeKind =
        step.scope ?? (step.targetId ? getPageGuideTarget(step.targetId).scope : undefined);
      if (!scopeKind || !bridge.canToggleCollapse()) return;
      const collapsed = bridge.isCollapsed();
      const needsToggle =
        (scopeKind === 'sidebar' && collapsed) || (scopeKind === 'page' && !collapsed);
      if (!needsToggle) return;
      bridge.toggleCollapse();
      await bridge.wait(SIDEBAR_LAYOUT_TRANSITION_MS + 80);
    };

    const reset = () => {
      clearTimeout(pointTimer);
      demoRunner.stopStepDemo();
      stateWritable.demoFocus = null;
      stateWritable.mode = 'idle';
      stateWritable.label = '';
      stateWritable.stepId = '';
      elementWritable.value = null;
    };

    const stop = async () => {
      const wasTour = stateWritable.mode === 'tour';
      runToken += 1;
      reset();
      if (wasTour) {
        const shouldExpand = expandOnTourExit;
        expandOnTourExit = false;
        if (shouldExpand && bridge.isCollapsed()) {
          bridge.toggleCollapse();
        }
      }
      bridge.revealResults(false);
      await restoreDemo();
    };

    /** 設定旁的「在頁面上指出」：捲過去、框一下，幾秒後自動消失。 */
    const pointAt = async (targetId: PageGuideTargetId, label: string) => {
      const token = runToken + 1;
      await stop();
      if (token !== runToken) return;
      const found = await locate(targetId, token);
      if (token !== runToken) return;
      if (!found) {
        await restoreDemo();
        if (token !== runToken) return;
        const needsResults = getPageGuideTarget(targetId).needs === 'results';
        bridge.notify(
          t(needsResults ? 'pageGuide.point.needsResults' : 'pageGuide.point.notFound'),
        );
        return;
      }
      bridge.scrollIntoView(found);
      elementWritable.value = found;
      stateWritable.label = label;
      stateWritable.mode = 'point';
      pointTimer = setTimeout(() => {
        if (token === runToken) void stop();
      }, POINT_DURATION_MS);
    };

    const runDemo = async (step: PageGuideTourStep, token: number) => {
      if (!step.demo) return;
      await demoRunner.runStepDemo(step.demo);
      if (token !== runToken || !step.demoTargetId) return;
      const target = getPageGuideTarget(step.demoTargetId);
      for (let attempt = 0; attempt < DEMO_TARGET_RETRIES; attempt += 1) {
        const found = findPageGuideElement(target, bridge.roots());
        if (token !== runToken) return;
        if (found) {
          elementWritable.value = found;
          return;
        }
        await bridge.wait(DEMO_TARGET_RETRY_MS);
      }
    };

    const showStep = async (index: number) => {
      const token = ++runToken;
      clearTimeout(pointTimer);
      const step = visibleSteps.value[index];
      if (!step) return;
      const needs =
        step.needs ?? (step.targetId ? getPageGuideTarget(step.targetId).needs : undefined);
      const nextDemoAction = needs ? DEMO_ACTION_BY_NEED[needs] : undefined;
      demoRunner.stopStepDemo();
      if (
        !nextDemoAction ||
        (activeDemoAction === 'add-stat-filter' && nextDemoAction !== 'add-stat-filter')
      ) {
        await restoreDemo();
        if (token !== runToken) return;
      }
      await prepareStep(step);
      if (token !== runToken) return;
      // 示意結果列要先畫出來，外框才找得到裡面的按鈕
      stateWritable.demoFocus = step.demoFocus ?? null;
      if (step.demoFocus) {
        await nextTick();
        if (token !== runToken) return;
      }
      if (!step.targetId) bridge.revealResults(false);
      // 無單一目標但需要顯示官方篩選區（例如官方頁面版面步驟）時，確保篩選面板已展開以即時觀察雙欄效果
      if (!step.targetId && nextDemoAction === 'show-filters') {
        bridge.ensureTwoColumnFiltersVisible();
        if (!activeDemoAction) await requestDemoForToken('show-filters', token);
        if (token !== runToken) return;
      }
      // 導覽的階級步驟一律優先確保專用示範詞綴存在，避免在尚未等第 6 步播完就跳步時誤抓到頁面原本的其他詞綴
      if (nextDemoAction === 'add-stat-filter') {
        await ensureDemoStatFilter(token);
        if (token !== runToken) return;
      }
      const found = step.targetId ? await locate(step.targetId, token) : null;
      if (token !== runToken) return;
      if (found) {
        bridge.scrollIntoView(found, {
          instant: step.demo === 'affix-selector' || step.demo === 'tier-menu',
        });
      }
      stateWritable.mode = 'tour';
      stateWritable.stepIndex = index;
      stateWritable.stepId = step.id;
      stateWritable.label = '';
      elementWritable.value = found;
      if (step.demo) await runDemo(step, token);
    };

    /** 目前步驟在會出現的步驟中的位置；條件改變後步驟可能前移或消失 */
    const currentVisibleIndex = () => {
      const index = visibleSteps.value.findIndex((step) => step.id === stateWritable.stepId);
      return index >= 0 ? index : stateWritable.stepIndex;
    };

    const startTour = async () => {
      if (stateWritable.mode !== 'tour') {
        expandOnTourExit = !bridge.isCollapsed();
      }
      await showStep(0);
    };

    const nextStep = async () => {
      const index = currentVisibleIndex();
      if (index >= visibleSteps.value.length - 1) {
        await stop();
        return;
      }
      await showStep(index + 1);
    };

    const previousStep = async () => {
      const index = currentVisibleIndex();
      if (index > 0) await showStep(index - 1);
    };

    const stepCount = computed(() => visibleSteps.value.length);
    const stepNumber = computed(() => currentVisibleIndex() + 1);

    /**
     * 目標被移除或藏起來時（例如導覽中收合側欄）同步改找對照表裡下一個看得到的元素；
     * 不送示範動作，找不到就維持原樣。
     */
    const refreshElement = () => {
      const step = currentStep.value;
      if (!step?.targetId) return;
      const current = elementWritable.value;
      if (current?.isConnected) {
        const rect = current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return;
      }
      // 示範的畫面（例如 T 階清單）被關掉後，退回步驟原本的目標
      const found = findPageGuideElement(getPageGuideTarget(step.targetId), bridge.roots());
      if (found && found !== current) elementWritable.value = found;
    };

    /** 設定頁借用官方示意結果列當作即時預覽畫布：不蓋暗遮罩、不阻擋側邊欄操作 */
    const openResultPreview = (focus: PageGuideDemoFocus = 'mods') => {
      if (stateWritable.mode === 'tour') return;
      clearTimeout(pointTimer);
      runToken += 1;
      bridge.revealResults(false);
      void restoreDemo();
      elementWritable.value = null;
      demoRunner.setDemoElements({ ring: null, spotlight: null });
      stateWritable.label = '';
      stateWritable.stepId = '';
      stateWritable.demoFocus = focus;
      stateWritable.mode = 'preview';
    };

    /** 關閉設定頁開啟的示意結果預覽；進行中的導覽或指出不受影響 */
    const closeResultPreview = () => {
      if (stateWritable.mode !== 'preview') return;
      void stop();
    };

    // ---- Host attachment lifecycle ----
    const attachHost = (host: PageGuideHost) => {
      attachedHost.value = host;
      prefs.attach(host);
    };

    const detachHost = () => {
      expandOnTourExit = false;
      void stop();
      attachedHost.value = null;
      prefs.detach();
    };

    if (initialHost) {
      attachHost(initialHost);
    }

    const dispose = () => {
      detachHost();
      scope.stop();
    };

    return {
      state: readonly(stateWritable),
      element: computed(() => elementWritable.value),
      demoRingElements: demoRunner.demoRingElements,
      demoSpotlightElement: demoRunner.demoSpotlightElement,
      demoState: demoRunner.demoState,
      setup: prefs.setup,
      currentStep,
      stepCount,
      stepNumber,
      attachHost,
      detachHost,
      dispose,
      ensureDemoStatFilter,
      openResultPreview,
      closeResultPreview,
      pointAt,
      startTour,
      nextStep,
      previousStep,
      refreshElement,
      stop,
      setDisplayLocale: prefs.setDisplayLocale,
      setMarketTranslation: prefs.setMarketTranslation,
      setMarketTranslationBilingual: prefs.setMarketTranslationBilingual,
      setMarketTranslationResultBilingual: prefs.setMarketTranslationResultBilingual,
      setSidebarPosition: prefs.setSidebarPosition,
      setFontSizeScale: prefs.setFontSizeScale,
      setCompactDensity: prefs.setCompactDensity,
      setEnableTwoColumnLayout: prefs.setEnableTwoColumnLayout,
      setEnableAutoHideOfficialHeader: prefs.setEnableAutoHideOfficialHeader,
      setEnablePureBackground: prefs.setEnablePureBackground,
      setEnableFilterShortcuts: prefs.setEnableFilterShortcuts,
      setResultFeature: prefs.setResultFeature,
      setResultModHighlightStyle: prefs.setResultModHighlightStyle,
      setResultModHighlightColor: prefs.setResultModHighlightColor,
      replayStepDemo: demoRunner.replayStepDemo,
      reload: bridge.reload,
    };
  })!;

  return session;
}

export type PageGuideSession = ReturnType<typeof createPageGuideSession>;

let sharedGuide: PageGuideSession | null = null;

/** 整個側欄與跨 App 消費者（例如 TierDropdownHost）共用的導覽工作階段單例。 */
export function usePageGuide(): PageGuideSession {
  sharedGuide ??= createPageGuideSession();
  return sharedGuide;
}
