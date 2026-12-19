/**
 * PoB 購物清單的狀態：多份 build 並存，各自記住選用的套裝、已完成與已移除的項目，以及從
 * 搜尋結果擷取的圖片。代碼與進度都存在本機。
 */
import { computed, shallowRef, type ComputedRef, type Ref } from 'vue';
import {
  findAscendancyFolderIcon,
  isDefaultAscendancyBuildName,
  localizeAscendancyOrClassName,
} from '@/utils/folder-icons';
import { getActiveDisplayLocale, getActiveUiLocale, t, type I18nKey } from '@/utils/i18n';
import { PobBuildError, type PobBuild } from '@/utils/pob-build';
import { PobBuildCodeError } from '@/utils/pob-build-code';
import type { PobShareFetchError, PobShareFetchOutcome } from '@/utils/pob-share-fetch';
import { looksLikePobShareUrl } from '@/utils/pob-share-url';
import {
  isValidSearchCode,
  MAX_POB_BUILDS,
  PobBuildLimitError,
  toEntrySearchSelection,
  type PobBuildStore,
  type StoredPobBuild,
  type StoredPobBuildPatch,
} from '@/utils/pob-build-store';
import type { ItemArtData } from '@/utils/pob-item-art';
import {
  normalizeSearchDefaults,
  type BuildSearchDefaults,
  type EntrySearchSelection,
} from '@/utils/pob-entry-search';
import {
  buildTradeCodeUrl,
  migrateLegacyGemKeys,
  type ShoppingEntry,
  type TradeNameCatalog,
  type VisceraModIndex,
} from '@/utils/pob-shopping-list';
import type { ModLineTranslator } from '@/utils/pob-mod-translator';
import type { StatMatcher } from '@/utils/pob-stat-matcher';
import { getTradeLeague, type PoeVersion } from '@/utils/trade-context';
import { parseTradeSearchUrl } from '@/utils/trade-search-identity';
import { encodeQueryToGzipBase64Url } from '@/utils/trade-url-codec';
import { resolveSingleEnqueueToast } from '../live-search-presentation';
import type { PobBookmarkBridge, PobBookmarkFolder } from '../pob-build/pob-bookmark-bridge';
import type { PobDataLoader } from '../pob-build/pob-data-loader';
import {
  createPobBuildView,
  type BuildView,
  type PobBuildSession as Session,
  type PobBuildView,
} from '../pob-build/pob-build-view';
import type { PobNavigationTarget, PobWorkspaceHost } from './host';

/** 開啟搜尋的方式：目前分頁或新分頁 */
export type PobSearchOpenMode = PobNavigationTarget;

/** PoB build 的持久化與資料來源；不經 Host，由 Workspace options 傳入。 */
export interface PobBuildsOptions {
  version: PoeVersion;
  store: PobBuildStore;
  /** 對照資料、物品圖片與 build 解碼快取載入器 */
  dataLoader: PobDataLoader;
  /** 寫入 Bookmark Collection 的橋接；由本模組負責 dispose */
  bookmarks: PobBookmarkBridge;
}

/**
 * Workspace 內部的 build 部件：多份 build 的持久化、跨分頁同步、對照資料與搜尋網址。
 * 不處理搜尋草稿：草稿與已存條件的一致性由 Workspace 負責。
 */
export interface PobBuilds {
  builds: ComputedRef<BuildView[]>;
  errorKey: Ref<I18nKey | null>;
  isBusy: Ref<boolean>;
  /** 讀回上次匯入的 build 與進度；解不開的 build 略過 */
  restore(): Promise<void>;
  /**
   * 新增一份 build（PoB 代碼或分享網址）；可選填自訂名稱，留空則依昇華與主技能自動命名。
   * 成功回傳 true，失敗時 errorKey 說明原因，既有的 build 不受影響
   */
  importCode(code: string, name?: string): Promise<boolean>;
  /**
   * 預覽原始 PoB 代碼會產生的預設名稱（供匯入彈窗顯示 placeholder）；
   * 分享網址或無法解碼的代碼回傳 undefined，不影響錯誤狀態。
   */
  previewDefaultName(code: string): Promise<string | undefined>;
  /** 開啟分享網址的授權頁（pastebin.com 需要使用者同意） */
  openSharePermissionPage(): void;
  /**
   * 換成新的 PoB 代碼，保留名稱、進度與搜尋調整，清掉新代碼裡已不存在的項目；成功回傳 true，
   * 失敗時 errorKey 說明原因，原本的清單不受影響。
   */
  updateCode(buildId: string, code: string): Promise<boolean>;
  setHideDone(buildId: string, on: boolean): void;
  rename(buildId: string, name: string): void;
  removeBuild(buildId: string): void;
  toggleCollapsed(buildId: string): void;
  selectItemSet(buildId: string, setId: string): void;
  selectSkillSet(buildId: string, setId: string): void;
  toggleDone(buildId: string, key: string): void;
  removeEntry(buildId: string, key: string): void;
  /** 把目前套裝中移除的項目全部放回清單 */
  restoreRemoved(buildId: string): void;
  /** 整批將 Popover 微調後的搜尋條件存回此項目（undefined 表示回到預設） */
  saveSelection(buildId: string, key: string, selection: EntrySearchSelection | undefined): void;
  /** 清掉這一項的搜尋調整，回到預設 */
  resetSearch(buildId: string, key: string): void;
  /** 修改 build 整體搜尋設定；單件調整過的條件維持不變 */
  setSearchDefaults(buildId: string, defaults: BuildSearchDefaults): void;
  /** 開啟該項目的市集搜尋；頁面沒有聯盟或項目無法搜尋時回傳 false */
  openSearch(buildId: string, entry: ShoppingEntry, mode: PobSearchOpenMode): Promise<boolean>;
  /** 取得該項目對應的市集搜尋網址（供 `<a href>` 右鍵／中鍵原生開啟分頁）；無法搜尋或無聯盟時回傳 undefined */
  resolveSearchUrl(buildId: string, entry: ShoppingEntry): string | undefined;
  /** 在新分頁以線上搜尋開啟 */
  openLiveSearch(buildId: string, entry: ShoppingEntry): Promise<boolean>;
  /** 送進線上搜尋主控台，結果以提示訊息告知 */
  sendToLiveSearch(buildId: string, entry: ShoppingEntry): Promise<boolean>;
  /** 把目前頁面的市集搜尋存回這一格；目前頁面不是同版本的搜尋時回傳 false */
  saveCurrentSearch(buildId: string, entry: ShoppingEntry): boolean;
  listBookmarkFolders(): Promise<PobBookmarkFolder[]>;
  addToBookmarks(buildId: string, entry: ShoppingEntry, groupId: string): Promise<boolean>;
  addToNewBuildFolder(buildId: string, entry: ShoppingEntry): Promise<boolean>;
  /**
   * 以本機資料同步畫面（多半是其他分頁的變更）時，若某些項目被移除、已存條件改變，或整份 build
   * 換了代碼或被刪除，通知受影響的項目；`'all'` 表示整份 build。回傳取消訂閱。
   */
  onEntriesInvalidated(listener: PobEntriesInvalidatedListener): () => void;
  /** 停止等待搜尋結果圖片（元件卸載時呼叫） */
  dispose(): void;
}

export type PobEntriesInvalidatedListener = (
  buildId: string,
  keys: readonly string[] | 'all',
) => void;

class VersionMismatchError extends Error {}
class ShareFetchError extends Error {
  constructor(readonly code: PobShareFetchError) {
    super(`PoB share: ${code}`);
  }
}

const SHARE_ERROR_KEYS: Readonly<Record<PobShareFetchError, I18nKey>> = {
  'invalid-url': 'pobBuild.error.share.invalidUrl',
  permission: 'pobBuild.error.share.permission',
  'not-found': 'pobBuild.error.share.notFound',
  http: 'pobBuild.error.share.http',
  timeout: 'pobBuild.error.share.timeout',
  network: 'pobBuild.error.share.network',
  'too-large': 'pobBuild.error.tooLarge',
  invalid: 'pobBuild.error.share.invalid',
};
class TooManyBuildsError extends Error {}

function toErrorKey(error: unknown): I18nKey {
  if (error instanceof VersionMismatchError) return 'pobBuild.error.versionMismatch';
  if (error instanceof ShareFetchError) return SHARE_ERROR_KEYS[error.code];
  if (error instanceof TooManyBuildsError || error instanceof PobBuildLimitError) {
    return 'pobBuild.error.tooMany';
  }
  if (error instanceof PobBuildCodeError) {
    if (error.code === 'empty') return 'pobBuild.error.empty';
    if (error.code === 'too-large') return 'pobBuild.error.tooLarge';
    return 'pobBuild.error.invalid';
  }
  if (error instanceof PobBuildError) return 'pobBuild.error.invalid';
  return 'pobBuild.error.catalog';
}

const defaultName = (
  build: PobBuild,
  names?: TradeNameCatalog,
  locale = getActiveDisplayLocale(),
): string => {
  const classLabel =
    localizeAscendancyOrClassName(build.gameVersion, build.ascendancy, build.className, locale) ||
    'Build';
  if (build.mainSkill) {
    const skillLabel = names?.toTradeName(build.mainSkill) ?? build.mainSkill;
    return `${classLabel} · ${skillLabel}`;
  }
  return `${classLabel} Lv.${build.level}`;
};

const isDefaultBuildName = (
  build: PobBuild,
  storedName: string | undefined,
  names?: TradeNameCatalog,
): boolean => {
  const skillCandidates = build.mainSkill
    ? [
        build.mainSkill,
        ...(names?.toTradeName(build.mainSkill) ? [names.toTradeName(build.mainSkill)!] : []),
      ]
    : undefined;
  return isDefaultAscendancyBuildName(
    build.gameVersion,
    storedName,
    build.ascendancy,
    build.className,
    build.level,
    skillCandidates,
  );
};

/** 以 key 為鍵的物件只留下 keep 裡的 key */
const pickKeys = <T>(source: Readonly<Record<string, T>>, keep: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(source).filter(([key]) => keep.has(key)));

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const withToggled = (source: Iterable<string>, key: string, on: boolean): Set<string> => {
  const next = new Set(source);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

const withoutKey = <T>(source: Readonly<Record<string, T>>, key: string): Record<string, T> => {
  const { [key]: _removed, ...rest } = source;
  return rest;
};

const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((value) => right.has(value));

/** 本機存的 JSON 欄位（搜尋調整）以序列化結果比較 */
const sameJson = (left: unknown, right: unknown) =>
  left === right || JSON.stringify(left) === JSON.stringify(right);

/** 兩份 session 的畫面狀態是否相同（同一份 build 解碼結果） */
const isSameSession = (left: Session, right: Session): boolean =>
  left.build === right.build &&
  left.name === right.name &&
  left.code === right.code &&
  left.collapsed === right.collapsed &&
  left.hideDone === right.hideDone &&
  left.itemSetId === right.itemSetId &&
  left.skillSetId === right.skillSetId &&
  sameSet(left.done, right.done) &&
  sameSet(left.removed, right.removed) &&
  sameJson(left.searchSelections, right.searchSelections) &&
  sameJson(left.searchDefaults, right.searchDefaults) &&
  sameJson(left.searchOverrides, right.searchOverrides);

/** 兩份紀錄中值不同的 key（任一邊有即算） */
const changedKeys = <T>(left: Readonly<Record<string, T>>, right: Readonly<Record<string, T>>) =>
  [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
    (key) => !sameJson(left[key], right[key]),
  );

/**
 * 同步前後比較同一份 build，找出已存條件不再相同的項目：build 消失或換代碼時為整份，
 * 否則為新被移除、搜尋調整或存回搜尋有變的項目。
 */
const invalidatedEntries = (previous: Session, next: Session | undefined): string[] | 'all' => {
  if (!next || next.code !== previous.code) return 'all';
  const keys = new Set([
    ...[...next.removed].filter((key) => !previous.removed.has(key)),
    ...changedKeys(previous.searchSelections, next.searchSelections),
    ...changedKeys(previous.searchOverrides, next.searchOverrides),
  ]);
  return [...keys];
};

type PatchSource = StoredPobBuildPatch | ((current: StoredPobBuild) => StoredPobBuildPatch);

export function createPobBuilds(host: PobWorkspaceHost, options: PobBuildsOptions): PobBuilds {
  const { version, store, dataLoader, bookmarks } = options;
  const { navigation, feedback, sources } = host;
  const getLeague = () => getTradeLeague(navigation.readLocation().pathname);
  const sessions = shallowRef<Session[]>([]);
  const catalog = shallowRef<TradeNameCatalog | null>(null);
  const matcher = shallowRef<StatMatcher | undefined>(undefined);
  const visceraMods = shallowRef<VisceraModIndex | undefined>(undefined);
  const modTranslator = shallowRef<ModLineTranslator | undefined>(undefined);
  const displayNames = shallowRef<TradeNameCatalog | undefined>(undefined);
  const errorKey = shallowRef<I18nKey | null>(null);
  const isBusy = shallowRef(false);
  const itemArt = shallowRef<ItemArtData | undefined>(undefined);
  /** 這個分頁送出、尚未寫完的變更數；有未完成的寫入時，先不拿本機資料覆蓋畫面 */
  let pendingWrites = 0;
  let resyncRequested = false;
  /** 每次開始同步遞增；同步算完時不是最新一次就捨棄結果 */
  let syncGeneration = 0;
  let disposed = false;

  /** 以目前載入的對照資料與 UI 語系快取畫面投影，內含 WeakMap 避免單份 build 異動時重算其他 build */
  const activeView = computed<PobBuildView>(() => {
    void getActiveUiLocale();
    return createPobBuildView({
      version,
      catalog: catalog.value,
      matcher: matcher.value,
      visceraMods: visceraMods.value,
      modTranslator: modTranslator.value,
      displayNames: displayNames.value,
      itemArt: itemArt.value,
    });
  });

  /**
   * 名稱資料必要（載不到就無法搜尋）。詞綴對應與翻譯載不到時仍可用，只是稀有裝少了詞綴條件、
   * 詞綴維持英文。一律透過 dataLoader 載入，與背景預熱共用快取。
   */
  const ensureData = async (): Promise<void> => {
    if (disposed || catalog.value) return;
    // 圖片對照與名稱資料無關，背景載入；載完後清單重新計算即帶上圖片
    void dataLoader
      .loadItemArt(version)
      .then((art) => {
        if (!disposed) itemArt.value = art;
      })
      .catch(() => undefined);
    const loaded = await dataLoader.loadReferenceData(version);
    if (disposed) return;
    displayNames.value = loaded.displayNames;
    catalog.value = loaded.catalog;
    matcher.value = loaded.matcher;
    visceraMods.value = loaded.visceraMods;
    modTranslator.value = loaded.modTranslator;
  };

  const find = (buildId: string) => sessions.value.find((session) => session.id === buildId);

  /** 存回本機失敗：記下錯誤、提示使用者，寫入結束後以本機實際內容重新同步畫面 */
  const reportStorageError = (error: unknown) => {
    console.error('[PoeXD] PoB 購物清單無法存到本機:', error);
    feedback.toast(t('pobBuild.toast.saveFailed'), 'error');
    resyncRequested = true;
  };

  /**
   * 包住一段「寫入本機並更新畫面」的工作：進行中不讓跨分頁同步覆蓋畫面，
   * 全部結束後若期間有變更通知，再從本機重新同步一次。
   */
  const withPendingWrite = async <T>(task: () => Promise<T>, invalidateSync = true): Promise<T> => {
    pendingWrites += 1;
    if (invalidateSync) syncGeneration += 1;
    try {
      return await task();
    } finally {
      pendingWrites -= 1;
      if (pendingWrites === 0 && resyncRequested && !disposed) {
        resyncRequested = false;
        void syncFromStore();
      }
    }
  };

  /** 排入一個寫入本機的工作；失敗時提示使用者並在之後以本機內容重新同步 */
  const persist = (task: () => Promise<unknown>, invalidateSync = true) => {
    if (disposed) return;
    // 錯誤在 withPendingWrite 結束前處理，重新同步的旗標才來得及在寫入收尾時生效
    void withPendingWrite(() => task().catch(reportStorageError), invalidateSync);
  };

  /**
   * 更新一份 build 的畫面狀態並存回本機。patch 可以是函式：以本機最新的內容計算
   * （集合類的進度只增減這一項），不會用這個分頁的舊資料蓋掉其他分頁剛寫入的進度。
   */
  const update = (buildId: string, change: Partial<Session>, patch: PatchSource) => {
    if (!find(buildId)) return;
    sessions.value = sessions.value.map((session) =>
      session.id === buildId ? { ...session, ...change } : session,
    );
    const compute = typeof patch === 'function' ? patch : () => patch;
    persist(() => store.mutate(buildId, compute));
  };

  /** 輸入是分享網址時先取回原始代碼；其餘視為 PoB 代碼，去掉空白 */
  const resolveInputCode = async (input: unknown): Promise<string> => {
    const text = typeof input === 'string' ? input : '';
    if (!looksLikePobShareUrl(text)) return text.replace(/\s+/g, '');
    const outcome = await sources
      .fetchShareCode(text.trim())
      .catch((): PobShareFetchOutcome => ({ ok: false, error: 'network' }));
    if (!outcome?.ok) throw new ShareFetchError(outcome?.error ?? 'network');
    return outcome.code.replace(/\s+/g, '');
  };

  /** 解開代碼並確認遊戲版本與目前頁面相同 */
  const decodeBuild = async (code: string): Promise<PobBuild> => {
    const build = await dataLoader.decodeBuild(code);
    if (build.gameVersion !== version) throw new VersionMismatchError();
    return build;
  };

  /** 舊版的寶石 key 不含分組，讀回時換成新格式並存回本機 */
  const migrateStored = (stored: StoredPobBuild, build: PobBuild): StoredPobBuild => {
    if (disposed) return stored;
    const done = migrateLegacyGemKeys(build, stored.done);
    const removed = migrateLegacyGemKeys(build, stored.removed);
    if (sameList(done, stored.done) && sameList(removed, stored.removed)) {
      return stored;
    }
    persist(
      () =>
        store.mutate(stored.id, (current) => ({
          done: migrateLegacyGemKeys(build, current.done),
          removed: migrateLegacyGemKeys(build, current.removed),
        })),
      false,
    );
    return { ...stored, done, removed };
  };

  const toSession = async (source: StoredPobBuild): Promise<Session> => {
    const build = await decodeBuild(source.code);
    return sessionFrom(build, migrateStored(source, build));
  };

  const activeDisplayNames = (): TradeNameCatalog | undefined =>
    displayNames.value ?? catalog.value ?? undefined;

  const sessionFrom = (build: PobBuild, stored: StoredPobBuild): Session => {
    const pick = (
      sets: ReadonlyArray<{ id: string }>,
      wanted: string | undefined,
      active: string,
    ) => (wanted && sets.some((set) => set.id === wanted) ? wanted : active);
    const names = activeDisplayNames();
    const resolvedName = isDefaultBuildName(build, stored.name, names)
      ? defaultName(build, names)
      : stored.name;
    return {
      id: stored.id,
      name: resolvedName,
      code: stored.code,
      build,
      collapsed: stored.collapsed,
      hideDone: stored.hideDone,
      itemSetId: pick(build.itemSets, stored.itemSetId, build.activeItemSetId),
      skillSetId: pick(build.skillSets, stored.skillSetId, build.activeSkillSetId),
      done: new Set(stored.done),
      removed: new Set(stored.removed),
      searchSelections: stored.searchSelections,
      searchDefaults: stored.searchDefaults,
      searchOverrides: stored.searchOverrides,
    };
  };

  /** 修改一個項目的搜尋調整；調整完沒有內容時移除，回到預設 */
  const updateSelection = (
    buildId: string,
    key: string,
    change: (current: EntrySearchSelection) => EntrySearchSelection,
  ) => {
    const session = find(buildId);
    if (!session) return;
    const next = toEntrySearchSelection(change(session.searchSelections[key] ?? {}));
    const merge = (source: Readonly<Record<string, EntrySearchSelection>>) => {
      const rest = withoutKey(source, key);
      return next ? { ...rest, [key]: next } : rest;
    };
    update(buildId, { searchSelections: merge(session.searchSelections) }, (current) => ({
      searchSelections: merge(current.searchSelections),
    }));
  };

  /** 目前頁面的聯盟；沒有時記下錯誤並回傳 undefined */
  const requireLeague = (): string | undefined => {
    const league = getLeague();
    if (!league) {
      errorKey.value = 'pobBuild.error.noLeague';
      return undefined;
    }
    errorKey.value = null;
    return league;
  };

  /** 項目開搜尋的共同前提：有存回的搜尋或條件、頁面有聯盟；不符時回傳 undefined */
  const entryTarget = (buildId: string, entry: ShoppingEntry, reportNoLeague: boolean) => {
    const session = find(buildId);
    const override = session?.searchOverrides[entry.key];
    if (!session || (!override && !entry.query)) return undefined;
    const league = reportNoLeague ? requireLeague() : getLeague();
    return league ? { origin: navigation.readLocation().origin, league, override } : undefined;
  };

  /** 開搜尋、主控台、書籤、線上搜尋共用的代碼網址：有存回的搜尋就用它，否則把目前條件壓縮成代碼 */
  const resolveCodeUrl = async (buildId: string, entry: ShoppingEntry) => {
    const target = entryTarget(buildId, entry, true);
    if (!target) return undefined;
    const code = target.override ?? (await encodeQueryToGzipBase64Url(entry.query));
    return buildTradeCodeUrl({ origin: target.origin, version, league: target.league, code });
  };

  const updateOverrides = (
    buildId: string,
    change: (current: Record<string, string>) => Record<string, string>,
  ) => {
    const session = find(buildId);
    if (!session) return;
    update(buildId, { searchOverrides: change({ ...session.searchOverrides }) }, (current) => ({
      searchOverrides: change({ ...current.searchOverrides }),
    }));
  };

  /**
   * 以本機資料重新同步畫面（其他分頁的變更、或本分頁寫入失敗後）。代碼沒變的 build 不重新解碼；
   * 這個分頁還有未寫完的變更時延後到寫完再同步，避免畫面跳回舊狀態。
   */
  async function syncFromStore(): Promise<void> {
    if (disposed) return;
    if (pendingWrites > 0) {
      resyncRequested = true;
      return;
    }
    // 同時有多次同步時只採用最後開始的那次：較早的快照可能較晚算完（需要重新解碼），不能蓋掉較新的
    const generation = ++syncGeneration;
    const isStale = () => disposed || generation !== syncGeneration;
    let stored: StoredPobBuild[];
    try {
      stored = await store.list();
    } catch (error) {
      console.error('[PoeXD] 無法讀取本機的 PoB 購物清單:', error);
      return;
    }
    if (isStale()) return;
    if (stored.length > 0 && !catalog.value) {
      try {
        await ensureData();
      } catch (error) {
        console.error('[PoeXD] 無法載入 PoB 購物清單的名稱資料，略過這次同步:', error);
        return;
      }
      if (isStale()) return;
    }
    const current = new Map(sessions.value.map((session) => [session.id, session]));
    const next = await Promise.all(
      stored.map(async (entry): Promise<Session | undefined> => {
        const existing = current.get(entry.id);
        if (existing && existing.code === entry.code) {
          const synced = sessionFrom(existing.build, entry);
          // 內容沒變（多半是這個分頁自己剛寫入）時沿用原物件，畫面不重新計算
          return isSameSession(existing, synced) ? existing : synced;
        }
        try {
          return await toSession(entry);
        } catch (error) {
          // 解不開時保留畫面上原本的版本（若有），不讓 build 無聲消失
          console.error(`[PoeXD] 無法解碼本機的 PoB build ${entry.id}:`, error);
          return existing;
        }
      }),
    );
    if (isStale()) return;
    if (pendingWrites > 0) {
      resyncRequested = true;
      return;
    }
    const synced = next.filter((session): session is Session => session !== undefined);
    const unchanged =
      synced.length === sessions.value.length &&
      synced.every((session, index) => session === sessions.value[index]);
    if (unchanged) return;
    const previous = sessions.value;
    sessions.value = synced;
    notifyInvalidated(previous, synced);
  }

  const invalidationListeners = new Set<PobEntriesInvalidatedListener>();

  const notifyInvalidated = (previous: readonly Session[], next: readonly Session[]) => {
    if (invalidationListeners.size === 0) return;
    const nextById = new Map(next.map((session) => [session.id, session]));
    for (const session of previous) {
      const keys = invalidatedEntries(session, nextById.get(session.id));
      if (keys !== 'all' && keys.length === 0) continue;
      invalidationListeners.forEach((listener) => listener(session.id, keys));
    }
  };

  const unsubscribeStore = store.subscribe(() => void syncFromStore());

  const persistBookmark = async (
    groupId: string,
    entry: ShoppingEntry,
    url: string,
  ): Promise<boolean> => {
    const icon = activeView.value.coverOf(entry);
    const result = await bookmarks
      .add({ groupId, name: entry.label, url, ...(icon ? { coverImageUrl: icon } : {}) })
      .catch(() => ({ ok: false as const }));
    feedback.toast(
      result.ok
        ? t('pobBuild.toast.bookmarkAdded', { name: result.name })
        : t('pobBuild.toast.bookmarkFailed'),
      result.ok ? 'default' : 'error',
    );
    return result.ok;
  };

  return {
    builds: computed(() => {
      const { toView } = activeView.value;
      return sessions.value.map(toView);
    }),
    errorKey,
    isBusy,
    async restore() {
      if (disposed) return;
      let generation = ++syncGeneration;
      let stored: StoredPobBuild[];
      try {
        stored = await store.list();
      } catch (error) {
        console.error('[PoeXD] 無法讀取本機的 PoB 購物清單:', error);
        return;
      }
      if (disposed || stored.length === 0) return;
      if (!catalog.value) {
        await sources.waitForInitialPageLoad();
        if (disposed) return;
        if (pendingWrites > 0) {
          resyncRequested = true;
          return;
        }
        generation = ++syncGeneration;
        // 等待可能長達數秒，期間使用者可能已匯入或刪除 build：重讀，免得用舊清單蓋掉畫面
        try {
          stored = await store.list();
        } catch (error) {
          console.error('[PoeXD] 無法讀取本機的 PoB 購物清單:', error);
          return;
        }
        if (disposed || stored.length === 0) return;
      }
      try {
        await ensureData();
      } catch (error) {
        // 名稱資料載不到時沒有清單可顯示；維持空白，使用者重新匯入時會看到錯誤
        console.error('[PoeXD] 無法載入 PoB 購物清單的名稱資料:', error);
        return;
      }
      if (disposed) return;
      const restored = await Promise.all(
        stored.map((entry) =>
          toSession(entry).catch((error: unknown) => {
            console.error(`[PoeXD] 無法解碼本機的 PoB build ${entry.id}:`, error);
            return undefined;
          }),
        ),
      );
      if (disposed) return;
      if (generation !== syncGeneration) {
        resyncRequested = true;
        return;
      }
      sessions.value = restored.filter((session): session is Session => session !== undefined);
    },
    async importCode(code, customName) {
      isBusy.value = true;
      errorKey.value = null;
      try {
        if (sessions.value.length >= MAX_POB_BUILDS) throw new TooManyBuildsError();
        const compactCode = await resolveInputCode(code);
        const build = await decodeBuild(compactCode);
        await ensureData();
        const trimmedName = customName?.trim();
        const resolvedName = trimmedName || defaultName(build, activeDisplayNames());
        await withPendingWrite(async () => {
          const stored = await store.add({ name: resolvedName, code: compactCode });
          const session = await toSession(stored);
          sessions.value = [session, ...sessions.value.filter((entry) => entry.id !== session.id)];
        });
        return true;
      } catch (error) {
        errorKey.value = toErrorKey(error);
        return false;
      } finally {
        isBusy.value = false;
      }
    },
    async previewDefaultName(code) {
      const text = typeof code === 'string' ? code.trim() : '';
      if (!text || looksLikePobShareUrl(text)) return undefined;
      try {
        const compactCode = text.replace(/\s+/g, '');
        const build = await decodeBuild(compactCode);
        await ensureData().catch(() => undefined);
        return defaultName(build, activeDisplayNames());
      } catch {
        return undefined;
      }
    },
    async updateCode(buildId, code) {
      isBusy.value = true;
      errorKey.value = null;
      try {
        const session = find(buildId);
        if (!session) return false;
        const compactCode = await resolveInputCode(code);
        const build = await decodeBuild(compactCode);
        await ensureData();
        const keep = activeView.value.allKeysOf(build);
        const prune = (source: {
          done: Iterable<string>;
          removed: Iterable<string>;
          searchSelections: Readonly<Record<string, EntrySearchSelection>>;
          searchOverrides: Readonly<Record<string, string>>;
        }) => ({
          done: [...source.done].filter((key) => keep.has(key)),
          removed: [...source.removed].filter((key) => keep.has(key)),
          searchSelections: pickKeys(source.searchSelections, keep),
          searchOverrides: pickKeys(source.searchOverrides, keep),
        });
        // 以本機最新的進度裁剪（其他分頁可能剛勾完成），畫面也用同一份結果
        let patch = prune(session);
        const before = new Set(activeView.value.entriesOf(session).map((entry) => entry.key));
        const next = await withPendingWrite(async () => {
          const replaced = await store.replaceCode(buildId, compactCode, (current) => {
            patch = prune(current);
            return patch;
          });
          if (!replaced) return undefined;
          const updated = await toSession({
            id: session.id,
            name: session.name,
            code: compactCode,
            importedAt: 0,
            collapsed: session.collapsed,
            hideDone: session.hideDone,
            itemSetId: session.itemSetId,
            skillSetId: session.skillSetId,
            searchDefaults: session.searchDefaults,
            ...patch,
          });
          sessions.value = sessions.value.map((entry) => (entry.id === buildId ? updated : entry));
          return updated;
        });
        if (!next) return false;
        const after = activeView.value.entriesOf(next).map((entry) => entry.key);
        feedback.toast(
          t('pobBuild.updateCode.summary', {
            kept: after.filter((key) => before.has(key) && next.done.has(key)).length,
            added: after.filter((key) => !before.has(key)).length,
            removed: [...before].filter((key) => !after.includes(key)).length,
          }),
        );
        return true;
      } catch (error) {
        errorKey.value = toErrorKey(error);
        return false;
      } finally {
        isBusy.value = false;
      }
    },
    openSharePermissionPage() {
      void sources
        .openSharePermissionPage()
        .catch((error: unknown) => {
          console.error('[PoeXD] 無法開啟 PoB 分享網址授權頁:', error);
          return false;
        })
        .then((opened) => {
          if (!opened) feedback.toast(t('pobBuild.toast.permissionPageFailed'), 'error');
        });
    },
    setHideDone(buildId, on) {
      update(buildId, { hideDone: on }, { hideDone: on });
    },
    rename(buildId, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      update(buildId, { name: trimmed }, { name: trimmed });
    },
    removeBuild(buildId) {
      sessions.value = sessions.value.filter((session) => session.id !== buildId);
      persist(() => store.remove(buildId));
    },
    toggleCollapsed(buildId) {
      const collapsed = !find(buildId)?.collapsed;
      update(buildId, { collapsed }, { collapsed });
    },
    selectItemSet(buildId, setId) {
      if (!find(buildId)?.build.itemSets.some((set) => set.id === setId)) return;
      update(buildId, { itemSetId: setId }, { itemSetId: setId });
    },
    selectSkillSet(buildId, setId) {
      if (!find(buildId)?.build.skillSets.some((set) => set.id === setId)) return;
      update(buildId, { skillSetId: setId }, { skillSetId: setId });
    },
    toggleDone(buildId, key) {
      const session = find(buildId);
      if (!session) return;
      const on = !session.done.has(key);
      update(buildId, { done: withToggled(session.done, key, on) }, (current) => ({
        done: [...withToggled(current.done, key, on)],
      }));
    },
    removeEntry(buildId, key) {
      const session = find(buildId);
      if (!session) return;
      update(buildId, { removed: withToggled(session.removed, key, true) }, (current) => ({
        removed: [...withToggled(current.removed, key, true)],
      }));
    },
    restoreRemoved(buildId) {
      const session = find(buildId);
      if (!session) return;
      const current = new Set(activeView.value.entriesOf(session).map((entry) => entry.key));
      const keepRemoved = (source: Iterable<string>) =>
        [...source].filter((key) => !current.has(key));
      update(buildId, { removed: new Set(keepRemoved(session.removed)) }, (stored) => ({
        removed: keepRemoved(stored.removed),
      }));
    },
    saveSelection(buildId, key, selection) {
      const session = find(buildId);
      if (!session) return;
      updateSelection(buildId, key, () => selection ?? {});
      const entry = activeView.value.entriesOf(session).find((item) => item.key === key);
      if (entry) {
        const label = displayNames.value?.toTradeName(entry.englishName) ?? entry.label;
        feedback.toast(t('pobBuild.toast.selectionSaved', { name: label }));
      }
    },
    resetSearch(buildId, key) {
      updateSelection(buildId, key, () => ({}));
      if (find(buildId)?.searchOverrides[key] !== undefined) {
        updateOverrides(buildId, ({ [key]: _removed, ...rest }) => rest);
      }
    },
    setSearchDefaults(buildId, defaults) {
      const searchDefaults = normalizeSearchDefaults(defaults);
      update(buildId, { searchDefaults }, { searchDefaults });
    },
    async openSearch(buildId, entry, mode) {
      const url = await resolveCodeUrl(buildId, entry);
      if (!url) return false;
      navigation.navigate(url, mode);
      return true;
    },
    /** 列的 `<a href>`：只在有存回代碼時提供（不必編碼）；其餘由 openSearch 壓縮後開，與書籤一致 */
    resolveSearchUrl(buildId, entry) {
      const target = entryTarget(buildId, entry, false);
      if (!target?.override) return undefined;
      const { origin, league, override: code } = target;
      return buildTradeCodeUrl({ origin, version, league, code });
    },
    async openLiveSearch(buildId, entry) {
      const url = await resolveCodeUrl(buildId, entry);
      if (!url) return false;
      navigation.navigate(`${url}/live`, 'new-tab');
      return true;
    },
    async sendToLiveSearch(buildId, entry) {
      const url = await resolveCodeUrl(buildId, entry);
      const session = find(buildId);
      if (!url || !session) return false;
      const name = `${session.name} · ${entry.label}`;
      const icon = activeView.value.coverOf(entry);
      try {
        const response = await sources.enqueueLiveSearch({
          gameVersion: version,
          items: [{ url, name, ...(icon ? { coverImageUrl: icon } : {}) }],
        });
        const toast = resolveSingleEnqueueToast(response, name);
        feedback.toast(toast.message, toast.tone === 'error' ? 'error' : 'default');
        return response.success;
      } catch (error) {
        feedback.toast(
          error instanceof Error && error.message
            ? error.message
            : t('pobBuild.toast.consoleFailed'),
          'error',
        );
        return false;
      }
    },
    saveCurrentSearch(buildId, entry) {
      if (!find(buildId)) return false;
      const parsed = parseTradeSearchUrl(navigation.readLocation().url);
      const code = parsed?.searchId;
      if (!parsed || parsed.gameVersion !== version || !isValidSearchCode(code)) {
        feedback.toast(t('pobBuild.toast.overrideInvalid'), 'error');
        return false;
      }
      updateOverrides(buildId, (current) => ({ ...current, [entry.key]: code }));
      feedback.toast(t('pobBuild.toast.overrideSaved', { name: entry.label }));
      return true;
    },
    listBookmarkFolders() {
      return bookmarks.listFolders().catch(() => []);
    },
    async addToBookmarks(buildId, entry, groupId) {
      const url = await resolveCodeUrl(buildId, entry);
      return url ? persistBookmark(groupId, entry, url) : false;
    },
    async addToNewBuildFolder(buildId, entry) {
      const session = find(buildId);
      if (!session || !bookmarks.createFolder) return false;
      const url = await resolveCodeUrl(buildId, entry);
      if (!url) return false;
      const folderIcon = findAscendancyFolderIcon(
        version,
        session.build.ascendancy,
        session.build.className,
      );
      const created = await bookmarks
        .createFolder({
          name: session.name,
          ...(folderIcon ? { icon: folderIcon } : {}),
        })
        .catch(() => ({ ok: false as const }));
      if (!created.ok) {
        feedback.toast(t('pobBuild.toast.bookmarkFailed'), 'error');
        return false;
      }
      return persistBookmark(created.folder.id, entry, url);
    },
    onEntriesInvalidated(listener) {
      invalidationListeners.add(listener);
      return () => invalidationListeners.delete(listener);
    },
    dispose() {
      disposed = true;
      syncGeneration += 1;
      resyncRequested = false;
      unsubscribeStore();
      invalidationListeners.clear();
      bookmarks.dispose();
    },
  };
}
