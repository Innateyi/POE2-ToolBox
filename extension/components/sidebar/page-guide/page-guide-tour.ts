import type { I18nKey } from '@/utils/i18n';
import type { PageGuideNeed, PageGuideScope, PageGuideTargetId } from './page-guide-targets';

/**
 * 導覽中可以直接調整的基礎設定；說明框裡會放對應的控制項（見 PageGuideSetupControls）。
 * 設為 interactive 的步驟需要使用者直接操作側欄或官方頁面，因此不放擋點擊的遮罩。
 */
export type PageGuideSetupKind =
  | 'locale'
  | 'market-translation'
  | 'appearance'
  | 'page-layout'
  | 'demo-replay'
  | 'filter-shortcuts'
  | 'result-features';

/**
 * 步驟顯示後自動播放的示範：
 * affix-selector 示範開啟詞綴面板挑選胸甲與生命詞綴；
 * tier-menu 示範點擊 T 按鈕並展開清單，外框改框住清單。
 */
export type PageGuideStepDemo = 'affix-selector' | 'tier-menu';

/**
 * 只在特定條件下出現的步驟（見 usePageGuide 的 isConditionMet）：
 * market-translation-offer 是該建議開啟市集漢化時；trade-search-form 是一般搜尋頁（快捷篩選列只出現在這裡）。
 */
export type PageGuideStepCondition = 'market-translation-offer' | 'trade-search-form';

/** 結果步驟要顯示示意結果列（PageGuideOfficialResult），值為說明框要列出的功能開關組 */
export type PageGuideDemoFocus = 'actions' | 'mods' | 'price';

export interface PageGuideTourStep {
  id: string;
  /** 不指定時說明框置中（或依步驟自訂位置），沒有外框高亮 */
  targetId?: PageGuideTargetId;
  /** 無 targetId 時仍可指定步驟屬於側欄或官方頁面，讓導覽自動展開／收合側邊欄 */
  scope?: PageGuideScope;
  /** 無 targetId 時的前置頁面狀態需求（例如先展開官方篩選面板） */
  needs?: PageGuideNeed;
  titleKey: I18nKey;
  bodyKey: I18nKey;
  demoFocus?: PageGuideDemoFocus;
  demo?: PageGuideStepDemo;
  /** 示範播放後外框改指向的位置 */
  demoTargetId?: PageGuideTargetId;
  setup?: PageGuideSetupKind;
  /**
   * 步驟開放互動的範圍：
   * - `'sidebar'`：僅開放操作擴充側欄／微縮拉耳，於側欄下方蓋整面無挖洞黑幕封鎖官方頁面；
   * - `'page'`：開放直接檢視與操作官方頁面（不蓋遮罩）。
   */
  interactive?: PageGuideScope;
  when?: PageGuideStepCondition;
}

/**
 * 初始導覽：先調整語言、漢化與側欄外觀（後面的說明會用選好的語言顯示），
 * 再介紹功能。結果列一律用示意結果列說明，不依賴目前頁面有沒有搜尋結果。
 */
export const PAGE_GUIDE_TOUR_STEPS: readonly PageGuideTourStep[] = Object.freeze([
  {
    id: 'locale',
    titleKey: 'pageGuide.tour.locale.title',
    bodyKey: 'pageGuide.tour.locale.body',
    setup: 'locale',
  },
  {
    id: 'market-translation',
    titleKey: 'pageGuide.tour.marketTranslation.title',
    bodyKey: 'pageGuide.tour.marketTranslation.body',
    setup: 'market-translation',
    when: 'market-translation-offer',
  },
  {
    id: 'appearance',
    targetId: 'sidebar-panel',
    titleKey: 'pageGuide.tour.appearance.title',
    bodyKey: 'pageGuide.tour.appearance.body',
    setup: 'appearance',
    // 讓使用者能直接拖曳側欄內側邊緣調整寬度，同時封鎖背後官方頁面
    interactive: 'sidebar',
  },
  {
    id: 'sidebar',
    targetId: 'sidebar-nav',
    titleKey: 'pageGuide.tour.sidebar.title',
    bodyKey: 'pageGuide.tour.sidebar.body',
  },
  {
    id: 'collapse',
    targetId: 'sidebar-collapse',
    // 進入步驟時直接收合側邊欄，讓使用者實際看到貼邊 20px 微縮拉耳並可直接移入、點擊或上下拖曳
    scope: 'page',
    titleKey: 'pageGuide.tour.collapse.title',
    bodyKey: 'pageGuide.tour.collapse.body',
    interactive: 'sidebar',
  },
  {
    id: 'page-layout',
    scope: 'page',
    needs: 'filters',
    titleKey: 'pageGuide.tour.pageLayout.title',
    bodyKey: 'pageGuide.tour.pageLayout.body',
    setup: 'page-layout',
    // 保持整張官方頁面明亮且可直接滑過頂部 Logo 或拖曳雙欄分隔線
    interactive: 'page',
  },
  {
    id: 'affix-selector',
    targetId: 'affix-selector',
    titleKey: 'pageGuide.tour.affixSelector.title',
    bodyKey: 'pageGuide.tour.affixSelector.body',
    setup: 'demo-replay',
    demo: 'affix-selector',
  },
  {
    id: 'tier',
    targetId: 'tier-trigger',
    titleKey: 'pageGuide.tour.tier.title',
    bodyKey: 'pageGuide.tour.tier.body',
    demo: 'tier-menu',
    demoTargetId: 'tier-menu',
  },
  {
    id: 'filter-shortcuts',
    targetId: 'filter-shortcut-bar',
    titleKey: 'pageGuide.tour.filterShortcuts.title',
    bodyKey: 'pageGuide.tour.filterShortcuts.body',
    // 關閉時仍顯示此步，讓使用者直接在說明框開啟快捷篩選列
    setup: 'filter-shortcuts',
    when: 'trade-search-form',
  },
  {
    id: 'result-actions',
    targetId: 'mock-result-actions',
    titleKey: 'pageGuide.tour.resultActions.title',
    bodyKey: 'pageGuide.tour.resultActions.body',
    setup: 'result-features',
    demoFocus: 'actions',
  },
  {
    id: 'result-mods',
    targetId: 'mock-result-mods',
    titleKey: 'pageGuide.tour.resultMods.title',
    bodyKey: 'pageGuide.tour.resultMods.body',
    setup: 'result-features',
    demoFocus: 'mods',
  },
  {
    id: 'result-price',
    targetId: 'mock-result-price',
    titleKey: 'pageGuide.tour.resultPrice.title',
    bodyKey: 'pageGuide.tour.resultPrice.body',
    setup: 'result-features',
    demoFocus: 'price',
  },
  {
    id: 'settings',
    targetId: 'sidebar-settings-tab',
    titleKey: 'pageGuide.tour.settings.title',
    bodyKey: 'pageGuide.tour.settings.body',
  },
]);
