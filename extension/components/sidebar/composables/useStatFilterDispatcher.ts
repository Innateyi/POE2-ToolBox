import { toValue, type MaybeRefOrGetter } from 'vue';
import { getFirstOfficialId, getTierFilterBounds, isTradeStatId } from '../utils';
import type { ModGroup, ModTier, StatFilterModPayload } from '../types';
import type { BatchSelectionResult } from './useModSelection';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import {
  resolveFallbackQueryForUnmatchedMod,
  resolveFallbackQuerySync,
} from '@/utils/affix-lexicon';
import { resolveScopedModGroupId } from '@/utils/affinity-registry';
import { resolvePageLocale } from '@/utils/locale-resolution';
import { readMarketDropdownLocale } from '@/utils/market-translation';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';

export interface UseStatFilterDispatcherOptions {
  version: PoeVersion;
  targetGroupIndex: MaybeRefOrGetter<number>;
  selectedType: MaybeRefOrGetter<string>;
  currentTypeGroups: MaybeRefOrGetter<readonly ModGroup[]>;
  knownStats: MaybeRefOrGetter<Readonly<Record<string, { text?: string } | undefined>>>;
}

function resolveModGroupKey(
  source?: Pick<StatFilterModPayload, 'displayTemplate' | 'displayKey' | 'key'> | null,
): string | undefined {
  if (!source) return undefined;
  return source.displayTemplate || source.displayKey || source.key || undefined;
}

function collectTargetStatIds(mod: StatFilterModPayload): string[] {
  const statIds: string[] = [];
  if (Array.isArray(mod.ids)) {
    mod.ids.forEach((id) => {
      if (id) statIds.push(id);
    });
  }
  if (mod.officialId) statIds.push(mod.officialId);
  if (mod.id && isTradeStatId(mod.id)) statIds.push(mod.id);
  return statIds;
}

/**
 * 負責將詞綴選擇器的單筆、階級與批次詞綴轉換為官方市集篩選事件並發送提示。
 */
export function useStatFilterDispatcher({
  version,
  targetGroupIndex,
  selectedType,
  currentTypeGroups,
  knownStats,
}: UseStatFilterDispatcherOptions) {
  const showToast = (msg: string) => {
    dispatchPoeEvent('poexd-toast', {
      message: msg,
      tone: 'default',
      durationMs: 3000,
    });
  };

  const addSingleStatFilter = (
    mod: StatFilterModPayload,
    min?: string,
    max?: string,
    matchKey?: string,
    silent = false,
  ) => {
    const targetOfficialId =
      mod.officialId ||
      (mod.ids && mod.ids.length === 1 ? mod.ids[0] : undefined) ||
      (isTradeStatId(mod.id) ? mod.id : undefined);

    const groupIndex = toValue(targetGroupIndex);
    const category = toValue(selectedType);

    if (targetOfficialId) {
      const displayText =
        toValue(knownStats)[targetOfficialId]?.text || mod.displayKey || matchKey || mod.key;
      if (!silent) {
        console.log(
          `[PoeXD Match] ⚡ 透過資料端官方 ID 直接取值:`,
          displayText,
          '→ ID:',
          targetOfficialId,
        );
      }

      dispatchPoeEvent('poexd-add-stat-filter', {
        statId: targetOfficialId,
        groupIndex,
        min,
        max,
        category,
        ...(mod.modGroup ? { modGroup: mod.modGroup } : {}),
      });
      if (!silent) showToast(t('filterPane.toast.singleAdded', { text: displayText }));
    } else {
      // 無官方 ID 則依網站語系 (pageLocale) 帶入 input；市集漢化只顯示中文時改用翻譯語系
      const dropdownLocale = readMarketDropdownLocale(document);
      const localeInput = dropdownLocale
        ? { hostname: window.location.hostname, htmlLang: dropdownLocale }
        : undefined;
      const emitFallback = (fallbackQuery: string) => {
        dispatchPoeEvent('poexd-add-stat-filter', {
          statId: null,
          fallbackQuery,
          groupIndex,
          category,
        });
        if (!silent) {
          const toastTemplate =
            resolvePageLocale(localeInput) === 'en'
              ? t('filterPane.toast.unmatchedEn', { query: fallbackQuery })
              : t('filterPane.toast.unmatchedSite', { query: fallbackQuery });
          showToast(toastTemplate);
        }
      };

      const syncFallback = resolveFallbackQuerySync(version, mod, matchKey, localeInput);
      if (syncFallback !== null) {
        emitFallback(syncFallback);
      } else {
        void resolveFallbackQueryForUnmatchedMod(version, mod, matchKey, localeInput).then(
          emitFallback,
        );
      }
    }
  };

  // 發送事件新增屬性篩選到官方網頁 (複合詞綴多事件發送處理)
  const addStatFilter = (
    mod: StatFilterModPayload,
    min?: string | string[],
    max?: string | string[],
    matchKey?: string,
    isBatch = false,
  ) => {
    const keyToMatch = matchKey || mod.key;
    const affinities = mod.tiers?.[0]?.affinities?.length
      ? mod.tiers[0].affinities
      : mod.affinities || ['normal'];
    const baseModGroup = mod.modGroup || resolveModGroupKey(mod.tiers?.[0] || mod);
    const modGroup = resolveScopedModGroupId({
      baseModGroup,
      affinities,
      statIds: collectTargetStatIds(mod),
      typeGroups: toValue(currentTypeGroups),
    });

    const getSingleVal = (val?: string | string[]) => (Array.isArray(val) ? val[0] : val);

    // 若具有預先解析的官方多 ID 組合 (方案 A: 複合詞多 ID 拆分；支援部分子行無 ID 時改填搜尋框)
    if (mod.ids && mod.ids.length > 1) {
      const subKeys = keyToMatch.includes('|||||') ? keyToMatch.split('|||||') : [keyToMatch];
      const subKeysZh = mod.displayKey ? mod.displayKey.split('|||||') : [];
      const subTemplatesZh = mod.displayTemplate ? mod.displayTemplate.split('|||||') : [];

      const unmatchedEntries: Array<{ subMod: StatFilterModPayload; subKey: string }> = [];

      mod.ids.forEach((statId, index) => {
        const subKey = (subKeys[index] || subKeys[0] || '').trim();
        const subMod: StatFilterModPayload = {
          key: subKey,
          displayKey: subKeysZh[index] ? subKeysZh[index].trim() : undefined,
          displayTemplate: subTemplatesZh[index] ? subTemplatesZh[index].trim() : undefined,
          modGroup,
          affinities,
          officialId: statId || undefined,
        };
        if (statId) {
          const subMin = Array.isArray(min) ? min[index] : index === 0 ? min : undefined;
          const subMax = Array.isArray(max) ? max[index] : index === 0 ? max : undefined;
          addSingleStatFilter(subMod, subMin, subMax, subKey, isBatch);
        } else if (!isBatch) {
          unmatchedEntries.push({ subMod, subKey });
        }
      });

      // 單筆操作時，先插入所有有官方 ID 的子行，再將無官方 ID 的子行填入市集搜尋 input 並聚焦
      for (const { subMod, subKey } of unmatchedEntries) {
        addSingleStatFilter(subMod, undefined, undefined, subKey, false);
      }

      if (!isBatch) {
        dispatchPoeEvent('poexd-close-affix-modal');
      }
      return;
    }

    addSingleStatFilter(
      modGroup && mod.modGroup !== modGroup ? { ...mod, modGroup } : mod,
      getSingleVal(min),
      getSingleVal(max),
      matchKey,
      isBatch,
    );

    if (!isBatch) {
      dispatchPoeEvent('poexd-close-affix-modal');
    }
  };

  // 點擊展開 Tier 加號時，自動帶入該階級的數值區間 (max 預設不帶入數值；無官方 ID 時不可帶入數值)
  const addTierFilter = (mod: ModGroup, tier: ModTier, currentAffinity: string) => {
    const tierOfficialId = getFirstOfficialId(tier) || getFirstOfficialId(mod);

    const tierAffinities = tier.affinities?.length ? tier.affinities : [currentAffinity];
    const hasOfficialId = Boolean(tierOfficialId);
    if (!hasOfficialId) {
      addStatFilter(
        { ...tier, officialId: tierOfficialId, affinities: tierAffinities },
        undefined,
        undefined,
        mod.key,
      );
      return;
    }
    const { atLeast } = getTierFilterBounds(mod.key, tier);
    addStatFilter(
      {
        ...tier,
        officialId: tierOfficialId,
        ids: tier.ids || mod.ids || (tierOfficialId ? [tierOfficialId] : undefined),
        affinities: tierAffinities,
      },
      atLeast.mins,
      atLeast.maxs,
      mod.key,
    );
  };

  const dispatchBatchSelection = ({ items, validItems, skippedCount }: BatchSelectionResult) => {
    if (items.length === 0) return;

    if (validItems.length === 0) {
      showToast(t('filterPane.toast.noValidMods'));
      return;
    }

    const groups = toValue(currentTypeGroups);
    validItems.forEach((info) => {
      const modObj = info.id ? groups.find((m) => m.id === info.id) : undefined;
      const resolvedModGroup = resolveModGroupKey(modObj?.tiers?.[0]) ?? resolveModGroupKey(info);
      addStatFilter(
        {
          key: info.key,
          displayKey: info.displayKey,
          displayTemplate: info.displayTemplate,
          modGroup: resolvedModGroup,
          affinities: modObj?.tiers?.[0]?.affinities?.length
            ? modObj.tiers[0].affinities
            : info.affinities,
          officialId: info.officialId,
          ids: info.ids,
        },
        info.mins || info.min,
        info.maxs || info.max,
        info.key,
        true,
      );
    });

    if (skippedCount > 0) {
      showToast(
        t('filterPane.toast.batchAddedWithSkipped', {
          count: validItems.length,
          skipped: skippedCount,
        }),
      );
    } else {
      showToast(t('filterPane.toast.batchAdded', { count: validItems.length }));
    }
    dispatchPoeEvent('poexd-close-affix-modal');
  };

  return {
    showToast,
    addStatFilter,
    addTierFilter,
    dispatchBatchSelection,
  };
}
