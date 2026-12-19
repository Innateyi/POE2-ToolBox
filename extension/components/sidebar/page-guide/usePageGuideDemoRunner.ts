import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  reactive,
  readonly,
  shallowRef,
} from 'vue';
import { findFirstTierSlotKey, type PageGuideDemoState } from '@/utils/page-guide-demo-state';
import type { DisplayLocalePreference } from '@/utils/preferences-contract';
import type { PoeVersion } from '@/utils/trade-context';
import type {
  FilterPaneDemoHandle,
  FilterPaneSnapshot,
  PageGuideHostBridge,
} from './page-guide-host-bridge';
import type { PageGuideDemoCursor } from './page-guide-setup';
import type { PageGuideStepDemo } from './page-guide-tour';

const DEMO_CURSOR_MOVE_MS = 550;
const DEMO_STAT_ID = 'explicit.stat_3299347043';
const DEMO_CATEGORY = 'body-armour';

function centerOf(el: Element) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function escapeCssIdent(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value;
}

function resolveDemoSearchText(
  version: PoeVersion,
  displayLocale: DisplayLocalePreference,
  modLabel: string | undefined,
): string {
  if (modLabel) {
    if (modLabel.includes('最大生命')) return '最大生命';
    if (modLabel.includes('生命上限')) return '生命上限';
    if (modLabel.toLowerCase().includes('maximum life')) return 'maximum Life';
  }
  if (displayLocale === 'en') return 'maximum Life';
  if (version === 'poe2' && displayLocale === 'zh-CN') return '生命上限';
  return '最大生命';
}

export interface UsePageGuideDemoRunnerOptions {
  bridge: PageGuideHostBridge;
  getDisplayLocale: () => DisplayLocalePreference;
  getRunToken: () => number;
  ensureDemoStatFilter: (token: number) => Promise<boolean>;
  setDemoPlaying: (playing: boolean) => void;
  setDemoCursor: (cursor: PageGuideDemoCursor | null) => void;
}

/**
 * 負責導覽步驟的互動示範腳本（詞綴選擇器動畫與 T 階下拉示範）、
 * 示範高亮目標（`demoRingElements` / `demoSpotlightElement`）以及跨 App 唯讀鎖定狀態（`demoState`）。
 */
export function usePageGuideDemoRunner(options: UsePageGuideDemoRunnerOptions) {
  const {
    bridge,
    getDisplayLocale,
    getRunToken,
    ensureDemoStatFilter,
    setDemoPlaying,
    setDemoCursor,
  } = options;

  const demoRingElementsWritable = shallowRef<readonly Element[]>([]);
  const demoSpotlightElementWritable = shallowRef<Element | null>(null);
  const demoStateWritable = reactive({
    tierMenuSlotKey: null as string | null,
    tierTriggerSlotKey: null as string | null,
    affixMode: false,
    affixHoveredModId: null as string | null,
  });

  let activeDemoRun = 0;
  let affixSnapshot: FilterPaneSnapshot | null = null;
  let affixOpenedByDemo = false;

  const setDemoElements = (targets: {
    ring?: Element | readonly Element[] | null;
    spotlight?: Element | null;
  }) => {
    if ('ring' in targets) {
      if (!targets.ring) demoRingElementsWritable.value = [];
      else {
        demoRingElementsWritable.value = Array.isArray(targets.ring)
          ? targets.ring
          : [targets.ring];
      }
    }
    if ('spotlight' in targets) demoSpotlightElementWritable.value = targets.spotlight ?? null;
  };

  const restoreAffixDemoModal = () => {
    demoStateWritable.affixHoveredModId = null;
    if (affixOpenedByDemo) {
      affixOpenedByDemo = false;
      const handle = bridge.getFilterPaneHandle();
      if (affixSnapshot && handle) {
        handle.restoreSnapshot(affixSnapshot);
      }
      affixSnapshot = null;
      bridge.closeAffixModal();
    }
    demoStateWritable.affixMode = false;
  };

  const stopStepDemo = () => {
    activeDemoRun += 1;
    setDemoCursor(null);
    setDemoPlaying(false);
    demoStateWritable.tierMenuSlotKey = null;
    demoStateWritable.tierTriggerSlotKey = null;
    restoreAffixDemoModal();
    setDemoElements({ ring: null, spotlight: null });
  };

  if (getCurrentScope()) {
    onScopeDispose(stopStepDemo);
  }

  const moveAndPressCursor = async (
    target: { x: number; y: number },
    alive: () => boolean,
    opts: {
      startPos?: { x: number; y: number };
      movePauseMs?: number;
      pressHoldMs?: number;
      release?: boolean;
    } = {},
  ): Promise<boolean> => {
    if (opts.startPos) {
      setDemoCursor({ x: opts.startPos.x, y: opts.startPos.y, pressed: false });
      await bridge.wait(50);
      if (!alive()) return false;
    }
    setDemoCursor({ x: target.x, y: target.y, pressed: false });
    await bridge.wait(DEMO_CURSOR_MOVE_MS + (opts.movePauseMs ?? 120));
    if (!alive()) return false;
    setDemoCursor({ x: target.x, y: target.y, pressed: true });
    await bridge.wait(opts.pressHoldMs ?? 150);
    if (!alive()) return false;
    if (opts.release !== false) {
      setDemoCursor({ x: target.x, y: target.y, pressed: false });
    }
    return true;
  };

  const playAffixSelectorDemo = async () => {
    stopStepDemo();
    const run = activeDemoRun;
    const stepToken = getRunToken();
    const alive = () => run === activeDemoRun && stepToken === getRunToken();
    setDemoPlaying(true);
    try {
      const triggerBtn = bridge.queryPage('.poexd-filter-select-btn, .poexd-category-select-btn');
      if (!triggerBtn) return;

      // 雙欄模式下按鈕可能位於左欄捲動區外；立即捲動到視線中央再量取游標座標（含重播）
      bridge.scrollIntoView(triggerBtn, { instant: true });
      const btnCenter = centerOf(triggerBtn);
      if (
        !(await moveAndPressCursor(btnCenter, alive, {
          startPos: { x: btnCenter.x + 110, y: btnCenter.y + 80 },
        }))
      ) {
        return;
      }

      demoStateWritable.affixMode = true;
      affixOpenedByDemo = true;
      bridge.openAffixModal();

      // 等待 FilterPane 掛載與字典載入完成
      let handle: FilterPaneDemoHandle | null = null;
      for (let i = 0; i < 80; i += 1) {
        await nextTick();
        handle = bridge.getFilterPaneHandle();
        if (
          handle &&
          !handle.isLoading() &&
          bridge.querySidebar('[data-filter-action="open-type-dialog"]')
        ) {
          break;
        }
        await bridge.wait(50);
        if (!alive()) return;
      }
      if (!handle || handle.isLoading()) return;
      affixSnapshot = handle.getSnapshot();
      // 打開面板即直接顯示「胸甲」類別，不再另外開啟類別選單
      handle.selectTypeForDemo(DEMO_CATEGORY);
      await nextTick();
      await bridge.wait(180);
      if (!alive()) return;

      const affixDialog = bridge.querySidebar('[data-sidebar-dialog="affix"]');
      const searchInput = bridge.querySidebar('[data-filter-search]');
      if (!affixDialog || !searchInput) return;
      setDemoElements({ spotlight: affixDialog, ring: searchInput });

      const searchCenter = centerOf(searchInput);
      if (
        !(await moveAndPressCursor(searchCenter, alive, { movePauseMs: 100, pressHoldMs: 130 }))
      ) {
        return;
      }

      const lifeMod = handle.findDemoLifeMod();
      const searchTerm = resolveDemoSearchText(
        bridge.getPoeVersion(),
        getDisplayLocale(),
        lifeMod?.label,
      );
      for (let len = 1; len <= searchTerm.length; len += 1) {
        handle.setSearchQueryForDemo(searchTerm.slice(0, len));
        await bridge.wait(80);
        if (!alive()) return;
      }
      await nextTick();
      await bridge.wait(180);
      if (!alive()) return;

      const modRow =
        (lifeMod ? bridge.querySidebar(`[data-mod-id="${escapeCssIdent(lifeMod.id)}"]`) : null) ??
        bridge.querySidebar(`[data-mod-official-id="${DEMO_STAT_ID}"]`);
      if (modRow) {
        bridge.scrollIntoView(modRow);
        await nextTick();
        const modId = modRow.dataset.modId ?? lifeMod?.id ?? null;
        if (modId) demoStateWritable.affixHoveredModId = modId;
        await nextTick();
        await bridge.wait(100);
        if (!alive()) return;

        setDemoElements({ ring: modRow });
        const addBtn = modRow.querySelector<HTMLElement>('[data-mod-action="add-now"]');
        const target = addBtn ?? modRow;
        const addCenter = centerOf(target);
        if (!(await moveAndPressCursor(addCenter, alive, { pressHoldMs: 180 }))) {
          return;
        }
      }

      // 透過導覽示範通道真正插入第 7 步會用到的示範詞綴，方便第 7 步沿用與結束時一併清除
      await ensureDemoStatFilter(stepToken);
      if (!alive()) return;

      restoreAffixDemoModal();
      setDemoCursor(null);
      await nextTick();
      await bridge.wait(120);
      if (!alive()) return;

      const insertedRow = bridge.queryPage('[data-poexd-page-guide-demo="true"]');
      if (insertedRow) bridge.scrollIntoView(insertedRow, { instant: true });
      setDemoElements({
        spotlight: null,
        ring: insertedRow ?? triggerBtn,
      });
    } finally {
      if (alive()) {
        if (affixOpenedByDemo || demoStateWritable.affixMode) {
          restoreAffixDemoModal();
        }
        setDemoPlaying(false);
        setDemoCursor(null);
      }
    }
  };

  const playTierDemo = async () => {
    stopStepDemo();
    const run = activeDemoRun;
    const alive = () => run === activeDemoRun;
    const queryPageRoot = { querySelector: bridge.queryPage };
    let key = findFirstTierSlotKey(queryPageRoot, { demoOnly: true });
    if (!key) {
      for (let i = 0; i < 15; i += 1) {
        await bridge.wait(40);
        if (!alive()) return;
        key = findFirstTierSlotKey(queryPageRoot, { demoOnly: true });
        if (key) break;
      }
    }
    if (!key) return;
    const triggerSelector = `[data-poexd-page-guide-demo="true"] .poexd-tier-trigger[data-tier-slot-key="${key}"]`;
    const initialTrigger = bridge.queryPage(triggerSelector);
    const initialDemoRow =
      initialTrigger?.closest<HTMLElement>('[data-poexd-page-guide-demo="true"]') ??
      bridge.queryPage('[data-poexd-page-guide-demo="true"]');
    // 先把示範詞綴列捲進可視區再展開 T 階下拉選單，避免雙欄左欄未捲動時選單錨點落在視窗外
    if (initialDemoRow ?? initialTrigger) {
      bridge.scrollIntoView((initialDemoRow ?? initialTrigger)!, { instant: true });
    }
    demoStateWritable.tierTriggerSlotKey = key;
    demoStateWritable.tierMenuSlotKey = key;
    await nextTick();
    const trigger = bridge.queryPage(triggerSelector) ?? initialTrigger;
    const demoRow =
      trigger?.closest<HTMLElement>('[data-poexd-page-guide-demo="true"]') ?? initialDemoRow;
    for (let i = 0; i < 15; i += 1) {
      const menu = bridge.querySidebar('[data-slot="dropdown-menu-content"][data-state="open"]');
      if (menu && menu.getBoundingClientRect().width > 0) {
        const anchorEl = demoRow ?? trigger;
        setDemoElements({ ring: anchorEl ? [anchorEl, menu] : menu });
        return;
      }
      await bridge.wait(40);
      if (!alive()) return;
    }
    if (demoRow ?? trigger) setDemoElements({ ring: (demoRow ?? trigger)! });
  };

  const runStepDemo = async (demo: PageGuideStepDemo) => {
    if (demo === 'affix-selector') {
      void playAffixSelectorDemo();
      return;
    }
    if (demo === 'tier-menu') {
      await playTierDemo();
    }
  };

  const replayStepDemo = async (stepId: string): Promise<void> => {
    if (stepId === 'affix-selector') await playAffixSelectorDemo();
  };

  return {
    demoRingElements: computed(() => demoRingElementsWritable.value),
    demoSpotlightElement: computed(() => demoSpotlightElementWritable.value),
    demoState: readonly(demoStateWritable) as PageGuideDemoState,
    setDemoElements,
    stopStepDemo,
    runStepDemo,
    replayStepDemo,
  };
}
