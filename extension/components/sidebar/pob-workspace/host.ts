import type {
  LiveSearchEnqueueRequest,
  LiveSearchEnqueueResponse,
} from '@/utils/live-search-contract';
import type { PobShareFetchOutcome } from '@/utils/pob-share-fetch';

export type PobToastTone = 'default' | 'error';
export type PobNavigationTarget = 'current' | 'new-tab';

/** 目前頁面的原始位置；聯盟由 Workspace 自己從 pathname 解析。 */
export interface PobPageLocation {
  url: string;
  origin: string;
  pathname: string;
}

export interface PobNavigationHost {
  /** 在目前分頁或新分頁開啟網址。 */
  navigate(url: string, target: PobNavigationTarget): void;
  readLocation(): PobPageLocation;
}

export interface PobFeedbackHost {
  confirm(message: string, title: string): Promise<boolean>;
  toast(message: string, tone?: PobToastTone): void;
}

export interface PobSourcesHost {
  /** 送進線上搜尋主控台。 */
  enqueueLiveSearch(request: LiveSearchEnqueueRequest): Promise<LiveSearchEnqueueResponse>;
  /** 在 background 取回分享網址的原始代碼。 */
  fetchShareCode(url: string): Promise<PobShareFetchOutcome>;
  /** 開啟選用權限（pastebin.com）的授權頁。 */
  openSharePermissionPage(): Promise<boolean>;
  /**
   * 等官方頁面完成首次載入：對照資料解析要佔住主執行緒數百毫秒，
   * 分頁一開就做會拖慢官方首屏。
   */
  waitForInitialPageLoad(): Promise<void>;
}

/**
 * PoB Workspace 與瀏覽器、官方頁面、擴充 messaging 互動的唯一出口，依職責分組；只放無狀態的副作用。
 * 持久化不在此：PoB build store、對照資料載入器與書籤橋接由 Workspace options 傳入。
 */
export interface PobWorkspaceHost {
  navigation: PobNavigationHost;
  feedback: PobFeedbackHost;
  sources: PobSourcesHost;
}
