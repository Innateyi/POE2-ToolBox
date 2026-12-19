import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  readonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import type { TypeRowConfig } from '../typeMaps';
import { dispatchPoeEvent, listenPoeEvent } from '@/utils/event-contracts';
import {
  isContainerSubtypeOf,
  resolveAvailableContainerSubKeys,
} from '@/utils/item-category-hierarchy';
import { resolveOfficialCategoryOption } from '@/utils/official-category-resolver';
import { t } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';

export interface UseOfficialCategorySyncOptions {
  version: PoeVersion;
  selectedType: Ref<string>;
  availableTypes: MaybeRefOrGetter<readonly string[]>;
  typeRowConfigs: readonly TypeRowConfig[];
  getTypeName: (type: string) => string;
  isOpen: MaybeRefOrGetter<boolean>;
  affixDemoMode: MaybeRefOrGetter<boolean>;
  onTypeAutoSwitched?: () => void;
}

/**
 * 負責詞綴選擇器與官方交易頁物品類別之間的雙向同步：
 * 接收官方頁偵測到的裝備類型、暫存尚未載入詞綴清單前的類別、
 * 並提供「同步到官方道具類別」按鈕狀態與動作。
 */
export function useOfficialCategorySync({
  version,
  selectedType,
  availableTypes,
  typeRowConfigs,
  getTypeName,
  isOpen,
  affixDemoMode,
  onTypeAutoSwitched,
}: UseOfficialCategorySyncOptions) {
  const officialCategory = shallowRef<string | null>(null);
  let lastDetectedType: string | null | undefined = undefined;
  let pendingDetectedType: string | null | undefined = undefined;
  let removeEquipmentTypeListener = () => {};

  const showSyncToast = (categoryLabel: string) => {
    dispatchPoeEvent('poexd-toast', {
      message: t('filterPane.header.syncCategoryToast', { category: categoryLabel }),
      tone: 'default',
      durationMs: 3000,
    });
  };

  const syncableOfficialCategory = computed(() => {
    // 官方為容器類別（如任何單手劍）且已選其子類時，不提示同步成具體類別
    if (
      officialCategory.value &&
      isContainerSubtypeOf(typeRowConfigs, officialCategory.value, selectedType.value)
    ) {
      return null;
    }
    const resolved = resolveOfficialCategoryOption(version, selectedType.value);
    if (!resolved) return null;
    const currentOfficialMain = officialCategory.value
      ? (resolveOfficialCategoryOption(version, officialCategory.value)?.mainCategory ??
        officialCategory.value)
      : null;
    if (currentOfficialMain === resolved.mainCategory) return null;
    return {
      option: resolved.option,
      mainCategory: resolved.mainCategory,
      label: getTypeName(resolved.mainCategory),
    };
  });

  const syncOfficialCategory = () => {
    const target = syncableOfficialCategory.value;
    if (!target) return;
    dispatchPoeEvent('poexd-set-official-category', { option: target.option });
    officialCategory.value = target.mainCategory;
    showSyncToast(target.label);
  };

  /** 供外部類別選擇對話框在勾選「同時套用到官方道具過濾」時直接套用指定類別 */
  const syncOfficialCategoryForType = (type: string) => {
    const resolved = resolveOfficialCategoryOption(version, type);
    if (!resolved) return;
    dispatchPoeEvent('poexd-set-official-category', { option: resolved.option });
    officialCategory.value = resolved.mainCategory;
    showSyncToast(getTypeName(resolved.mainCategory));
  };

  const applyEquipmentType = (detectedType: string | null) => {
    if (toValue(affixDemoMode)) return;
    const types = toValue(availableTypes);
    if (types.length === 0) {
      pendingDetectedType = detectedType;
      return;
    }
    pendingDetectedType = undefined;
    if (detectedType) {
      const containerSubKeys = resolveAvailableContainerSubKeys(
        typeRowConfigs,
        detectedType,
        types as string[],
      );
      if (containerSubKeys.length > 0) {
        if (detectedType !== lastDetectedType) {
          // 目前已選的是對應該容器主類別的分類（例如 PoE 2 的 flask 同步官方 flask 後回傳 any-flask）時，維持原選取不覆寫成第一個子類
          const selectedMainCategory =
            resolveOfficialCategoryOption(version, selectedType.value)?.mainCategory ??
            selectedType.value;
          if (
            !containerSubKeys.includes(selectedType.value) &&
            selectedMainCategory !== detectedType
          ) {
            selectedType.value = containerSubKeys[0];
            onTypeAutoSwitched?.();
          }
          lastDetectedType = detectedType;
        }
        return;
      }
      if (types.includes(detectedType)) {
        if (detectedType !== lastDetectedType) {
          // 目前已選的是該官方主類別底下的細分子類（如點擊「同步官方類別」後官方回傳父類）時，維持在子類不退回父類
          const selectedMainCategory =
            resolveOfficialCategoryOption(version, selectedType.value)?.mainCategory ??
            selectedType.value;
          if (selectedMainCategory !== detectedType) {
            selectedType.value = detectedType;
            onTypeAutoSwitched?.();
          }
          lastDetectedType = detectedType;
        }
      }
    } else if (lastDetectedType !== null) {
      selectedType.value = 'body-armour';
      lastDetectedType = null;
      onTypeAutoSwitched?.();
    }
  };

  const handleEquipmentTypeChange = (detail: { type: string | null }) => {
    officialCategory.value = detail.type ?? null;
    applyEquipmentType(detail.type);
  };

  // 註冊於 useAffixFilter 之前，讓 availableTypes 載入後以一般 pre-watch 套用官方類別，無需 flush: 'sync'
  watch(
    () => toValue(availableTypes),
    (types) => {
      if (types.length > 0 && pendingDetectedType !== undefined) {
        applyEquipmentType(pendingDetectedType);
      }
    },
  );

  watch(
    () => toValue(isOpen),
    (open, wasOpen) => {
      if (open && !wasOpen && !toValue(affixDemoMode)) {
        dispatchPoeEvent('poexd-request-official-category');
      }
    },
  );

  const startListening = () => {
    removeEquipmentTypeListener = listenPoeEvent(
      'poexd-equipment-type-changed',
      handleEquipmentTypeChange,
    );
    dispatchPoeEvent('poexd-request-official-category');
  };

  if (getCurrentInstance()) {
    onMounted(startListening);
  } else {
    startListening();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      removeEquipmentTypeListener();
    });
  }

  return {
    officialCategory: readonly(officialCategory),
    syncableOfficialCategory,
    syncOfficialCategory,
    syncOfficialCategoryForType,
  };
}
