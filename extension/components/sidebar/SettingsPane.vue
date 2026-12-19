<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  reactive,
  shallowRef,
  toRefs,
  useTemplateRef,
} from 'vue';
import {
  Keyboard,
  Languages,
  LayoutGrid,
  ListChecks,
  Palette,
  PanelsTopLeft,
  Search,
  X,
} from '@lucide/vue';
import SidebarPane from './layout/SidebarPane.vue';
import FontSizeScaleControl from './settings/FontSizeScaleControl.vue';
import SettingsRow from './settings/SettingsRow.vue';
import SettingsSection from './settings/SettingsSection.vue';
import SettingsBackupMenu from './settings/SettingsBackupMenu.vue';
import SidebarModuleSettings from './settings/SidebarModuleSettings.vue';
import DataUpdateSettings from './settings/DataUpdateSettings.vue';
import ResultModHighlightSettings from './settings/ResultModHighlightSettings.vue';
import PriceConversionCurrencySettings from './settings/PriceConversionCurrencySettings.vue';
import ThemeCustomColorsSettings from './settings/ThemeCustomColorsSettings.vue';
import MarketTranslationSettings from './settings/MarketTranslationSettings.vue';
import SearchHotkeysSettings from './settings/SearchHotkeysSettings.vue';
import PageWidthSettings from './settings/PageWidthSettings.vue';
import { useSettingsNavigation } from './settings/useSettingsNavigation';
import {
  RESULT_TOGGLE_ROWS,
  filterRowsForVersion,
  type SettingsToggleRow,
} from './settings/settings-toggle-rows';
import {
  DISPLAY_LOCALE_LABELS,
  DISPLAY_LOCALE_OPTIONS,
  SIDEBAR_POSITION_OPTIONS,
} from './settings/settings-ui-metadata';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  SIDEBAR_MODULES,
  SIDEBAR_MODULE_PREFERENCE_KEYS,
  countEnabledSidebarModules,
  type SidebarModulePreferenceKey,
} from '@/utils/sidebar-modules';
import {
  DEFAULT_PREFERENCES,
  type Preferences,
  type ResultModHighlightColor,
  type ResultModHighlightStyle,
} from '@/utils/preferences-contract';
import type { SettingsFocusRequest } from '@/utils/release-highlights';
import { runIfNotComposing } from '@/utils/ime';
import { setActiveDisplayLocalePreference, t } from '@/utils/i18n';
import { clampFontSizeScale } from '@/utils/appearance-preferences';
import { detectBrowserLocale } from '@/utils/locale-resolution';
import {
  buildMarketTranslationTogglePatch,
  isMarketTranslationReloadRequired,
} from '@/utils/market-translation';
import { getPreferences, type PreferencesModule } from '@/utils/preferences';
import { getPoeVersion } from '@/utils/trade-context';
import { getPageLoadPreferences } from '@/utils/page-load-preferences';
import { extensionMessaging } from '@/utils/extension-protocol';

const { focusRequest = null } = defineProps<{
  /** 由 Sidebar 發出的區塊跳轉請求（例如改版提示的新功能按鈕） */
  focusRequest?: SettingsFocusRequest | null;
}>();

const emit = defineEmits<{
  ready: [];
}>();

const version = getPoeVersion();

const preferenceState = reactive<Preferences>({
  ...DEFAULT_PREFERENCES,
});

const {
  theme,
  themeCustomOverrides,
  displayLocale,
  sidebarPosition,
  sidebarPinned,
  fontSizeScale,
  densityScale,
  hotkeyFocus,
  hotkeyClear,
  hotkeyQuickOpen,
  hotkeyToggleSidebar,
  enableHotkeys,
  enableSearchTilde,
  enableFilterTilde,
  enableAutoTitle,
  enableResultModHighlight,
  resultModHighlightStyle,
  resultModHighlightColor,
  enablePureBackground,
  enableTwoColumnLayout,
  enableAutoHideOfficialHeader,
  twoColumnMaxWidth,
  marketTranslation,
  marketTranslationBilingual,
  marketTranslationResultBilingual,
  marketTranslationPobbin,
  enableDataUpdate,
} = toRefs(preferenceState);

let pageLoadMarketBaseline: Readonly<Preferences> | null = null;
const marketTranslationReloadRequired = shallowRef(false);

const reloadPage = () => {
  window.location.reload();
};

const preferences = shallowRef<PreferencesModule | null>(null);
let stopPreferences: (() => void) | undefined;
let isUnmounted = false;

const applyPreferences = (snapshot: Readonly<Preferences>) => {
  Object.assign(preferenceState, snapshot);
  setActiveDisplayLocalePreference(snapshot.displayLocale);
  if (pageLoadMarketBaseline === null) {
    // 設定分頁第一次打開才掛載：基準要用開頁時的偏好，不是掛載當下的
    pageLoadMarketBaseline = getPageLoadPreferences() ?? snapshot;
  }
  marketTranslationReloadRequired.value = isMarketTranslationReloadRequired(
    pageLoadMarketBaseline,
    snapshot,
    {
      hostname: typeof window !== 'undefined' ? window.location.hostname : '',
      pathname: typeof window !== 'undefined' ? window.location.pathname : undefined,
      browserLocale: detectBrowserLocale(),
    },
  );
};

const updatePreferences = async (changes: Partial<Preferences>) => {
  if (!preferences.value) return;
  const outcome = await preferences.value.update(changes);
  if (outcome.ok) return;
  applyPreferences(preferences.value.read());
  const alert = (window as { poexdAlert?: (msg: string, title?: string) => Promise<void> })
    .poexdAlert;
  if (typeof alert === 'function') {
    await alert(
      t('settings.alert.saveFailedMessage', { message: outcome.error.message }),
      t('common.saveFailed'),
    );
  }
};

const searchInputRef = useTemplateRef<InstanceType<typeof Input>>('searchInputRef');
const sectionsRef = useTemplateRef<HTMLElement>('sectionsRef');

const {
  SECTION_NAV_ITEMS,
  isSearchVisible,
  searchQuery,
  isSearching,
  hasSearchResults,
  activeSection,
  highlightedSection,
  collapsedSections,
  setSearchQuery,
  clearSearch,
  closeSearch,
  toggleSearch,
  toggleSectionCollapse,
  openSection,
} = useSettingsNavigation({
  sectionsEl: sectionsRef,
  focusSearchInput: () => searchInputRef.value?.focus(),
  focusRequest: () => focusRequest,
});

onMounted(async () => {
  const outcome = await getPreferences(version);
  if (isUnmounted) return;
  if (!outcome.ok) {
    const alert = (window as { poexdAlert?: (msg: string, title?: string) => Promise<void> })
      .poexdAlert;
    if (typeof alert === 'function') {
      await alert(
        t('settings.alert.loadFailedMessage', { message: outcome.error.message }),
        t('settings.alert.loadFailedTitle'),
      );
    }
    return;
  }
  preferences.value = outcome.value;
  stopPreferences = outcome.value.subscribe(applyPreferences);

  emit('ready');
});

onUnmounted(() => {
  isUnmounted = true;
  stopPreferences?.();
  stopPreferences = undefined;
});

const savePreference = (key: keyof Preferences) => {
  if (key === 'marketTranslation') {
    const patch = buildMarketTranslationTogglePatch(
      preferenceState.marketTranslation,
      preferenceState.displayLocale,
    );
    if (patch.displayLocale) preferenceState.displayLocale = patch.displayLocale;
    void updatePreferences(patch);
    return;
  }
  void updatePreferences({
    [key]: preferenceState[key],
  } as Partial<Preferences>);
};

const handleFontSizeScaleChange = (scale: number) => {
  const clamped = clampFontSizeScale(scale);
  fontSizeScale.value = clamped;
  void updatePreferences({ fontSizeScale: clamped });
};

const handleSidebarPositionChange = (val: unknown) => {
  const pos = Array.isArray(val) ? val[0] : val;
  if (pos === 'left' || pos === 'right') {
    sidebarPosition.value = pos;
    savePreference('sidebarPosition');
  }
};

const isCompactDensity = computed({
  get: () => densityScale.value === 0.8,
  set: (checked: boolean) => {
    const next = checked ? 0.8 : 1;
    densityScale.value = next;
    void updatePreferences({ densityScale: next });
  },
});

const handleSyncLocalTheme = (
  patch: Partial<Pick<Preferences, 'theme' | 'themeCustomOverrides'>>,
) => {
  if (patch.theme !== undefined) preferenceState.theme = patch.theme;
  if (patch.themeCustomOverrides !== undefined) {
    preferenceState.themeCustomOverrides = patch.themeCustomOverrides;
  }
};

const applyPatch = (patch: Partial<Preferences>) => {
  Object.assign(preferenceState, patch);
  void updatePreferences(patch);
};

const setToggle = (key: SettingsToggleRow['key'], value: boolean | 'indeterminate') => {
  (preferenceState[key] as boolean) = value === true;
  savePreference(key);
};

const handleResultModHighlightStyleChange = (value: ResultModHighlightStyle) => {
  resultModHighlightStyle.value = value;
  savePreference('resultModHighlightStyle');
};
const handleResultModHighlightColorChange = (value: ResultModHighlightColor) => {
  resultModHighlightColor.value = value;
  savePreference('resultModHighlightColor');
};

const resultToggleRows = filterRowsForVersion(RESULT_TOGGLE_ROWS, version);

// Sidebar Module 開關
const moduleValues = computed(
  () =>
    Object.fromEntries(
      SIDEBAR_MODULE_PREFERENCE_KEYS.map((key) => [key, preferenceState[key]]),
    ) as Record<SidebarModulePreferenceKey, boolean>,
);
const enabledModuleCount = computed(() => countEnabledSidebarModules(preferenceState));
const toggleModule = (key: SidebarModulePreferenceKey, value: boolean) => {
  preferenceState[key] = value;
  savePreference(key);
};

const openPobSharePermissionPage = () => {
  void extensionMessaging.sendMessage('pobShare:openPermissionPage').catch((error: unknown) => {
    console.error('[Settings] 無法開啟 PoB 分享網址授權頁:', error);
  });
};
</script>

<template>
  <SidebarPane data-pane="settings" class="pxd-settings-pane">
    <template #fixed>
      <!-- 頂部工具列：左側為區段跳轉按鈕（開啟搜尋時原地替換為搜尋框），右側固定為搜尋切換與備份選單 -->
      <div
        data-settings-toolbar
        class="mb-[var(--pxd-space-sm)] flex w-full min-w-0 items-start gap-[var(--pxd-space-sm)] border-b border-border pb-[var(--pxd-space-sm)]"
      >
        <div v-if="isSearchVisible" class="relative flex min-w-0 flex-1 items-center">
          <Search
            class="pointer-events-none absolute left-[var(--input-padding-x-sm)] size-[var(--control-icon-sm,14px)] text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref="searchInputRef"
            :model-value="searchQuery"
            type="search"
            size="sm"
            data-settings-search
            class="w-full pl-[calc(var(--input-padding-x-sm)+var(--control-icon-sm,14px)+var(--pxd-space-sm))] pr-[calc(var(--control-height-sm)+var(--pxd-space-xs))] [&::-webkit-search-cancel-button]:appearance-none"
            :placeholder="t('settings.search.placeholder')"
            :aria-label="t('settings.search.placeholder')"
            @update:model-value="setSearchQuery(String($event ?? ''))"
            @keydown.esc="runIfNotComposing($event, closeSearch, { stop: true, prevent: true })"
          />
          <Button
            v-if="searchQuery"
            type="button"
            variant="ghost"
            size="icon-sm"
            class="absolute right-[var(--pxd-space-xs)]"
            data-settings-search-clear
            :title="t('common.clearSearch')"
            :aria-label="t('common.clearSearch')"
            @click="clearSearch"
          >
            <X />
          </Button>
        </div>

        <nav
          v-else
          data-settings-nav
          :aria-label="t('settings.nav.ariaLabel')"
          class="flex min-w-0 flex-1 flex-wrap items-center gap-[var(--pxd-space-xs)]"
        >
          <button
            v-for="item in SECTION_NAV_ITEMS"
            :key="item.id"
            type="button"
            :data-settings-nav-target="item.id"
            :data-active="activeSection === item.id ? 'true' : undefined"
            :class="[
              'inline-flex cursor-pointer items-center rounded-sm border-0 border-b-2 px-[var(--pxd-space-xs)] py-[2px] text-[length:var(--pxd-font-caption)] leading-snug transition-colors',
              activeSection === item.id
                ? 'border-b-primary bg-transparent font-medium text-foreground'
                : 'border-b-transparent bg-transparent text-muted-foreground hover:bg-muted/40 hover:text-foreground',
            ]"
            @click="openSection(item.id)"
          >
            {{ t(item.labelKey) }}
          </button>
        </nav>

        <div class="flex shrink-0 items-center gap-[var(--pxd-space-xs)]">
          <Button
            type="button"
            :variant="isSearchVisible ? 'default' : 'outline'"
            size="icon-sm"
            data-settings-search-toggle
            :aria-pressed="isSearchVisible"
            :title="
              isSearchVisible ? t('bookmark.search.closeTooltip') : t('settings.search.placeholder')
            "
            :aria-label="
              isSearchVisible ? t('bookmark.search.closeTooltip') : t('settings.search.placeholder')
            "
            @click="toggleSearch"
          >
            <Search />
          </Button>
          <SettingsBackupMenu :preferences="preferences" :version="version" />
        </div>
      </div>
    </template>

    <template #scroll>
      <div ref="sectionsRef" class="flex flex-col gap-[var(--pxd-section-gap)]">
        <!-- 群組一：官方交易頁 -->
        <div
          v-show="!isSearching"
          data-settings-group-heading="officialPage"
          class="flex items-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-xs)] pt-[var(--pxd-space-lg)] text-[length:var(--pxd-font-micro)] font-medium text-muted-foreground"
        >
          <span class="shrink-0">{{ t('settings.group.officialPage') }}</span>
          <span class="h-px flex-1 bg-border/60" aria-hidden="true" />
        </div>

        <!-- 1. 語言與市集漢化 -->
        <SettingsSection
          section-id="localization"
          :title="t('settings.section.localization')"
          :icon="Languages"
          :divided="false"
          :highlighted="highlightedSection === 'localization'"
          :collapsed="collapsedSections.has('localization')"
          @toggle-collapse="toggleSectionCollapse('localization')"
        >
          <SettingsRow
            :label="t('settings.displayLocale.label')"
            :details="t('settings.displayLocale.tooltip')"
          >
            <Select
              v-model="displayLocale"
              data-test="display-locale"
              @update:model-value="savePreference('displayLocale')"
            >
              <SelectTrigger size="default" class="w-[140px] shrink-0">
                <SelectValue>{{ DISPLAY_LOCALE_LABELS[displayLocale] }}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  v-for="opt in DISPLAY_LOCALE_OPTIONS"
                  :key="opt.value"
                  :value="opt.value"
                >
                  {{ opt.label }}
                </SelectItem>
              </SelectContent>
            </Select>
          </SettingsRow>

          <MarketTranslationSettings
            :version="version"
            :display-locale="displayLocale"
            :market-translation="marketTranslation"
            :market-translation-bilingual="marketTranslationBilingual"
            :market-translation-result-bilingual="marketTranslationResultBilingual"
            :market-translation-pobbin="marketTranslationPobbin"
            :reload-required="marketTranslationReloadRequired"
            @update:market-translation="
              (value) => {
                marketTranslation = value;
                savePreference('marketTranslation');
              }
            "
            @update:market-translation-bilingual="
              (value) => {
                marketTranslationBilingual = value;
                savePreference('marketTranslationBilingual');
              }
            "
            @update:market-translation-result-bilingual="
              (value) => {
                marketTranslationResultBilingual = value;
                savePreference('marketTranslationResultBilingual');
              }
            "
            @update:market-translation-pobbin="
              (value) => {
                marketTranslationPobbin = value;
                savePreference('marketTranslationPobbin');
              }
            "
            @reload="reloadPage"
          />

          <DataUpdateSettings
            :enabled="enableDataUpdate"
            :hydrated="Boolean(preferences)"
            :game-version="version"
            @reload="reloadPage"
            @update:enabled="
              (value: boolean) => {
                enableDataUpdate = value;
                savePreference('enableDataUpdate');
              }
            "
          />
        </SettingsSection>

        <!-- 2. 官網版面與頁面 -->
        <SettingsSection
          section-id="pageLayout"
          :title="t('settings.section.pageLayout')"
          :icon="PanelsTopLeft"
          :divided="false"
          :highlighted="highlightedSection === 'pageLayout'"
          :collapsed="collapsedSections.has('pageLayout')"
          @toggle-collapse="toggleSectionCollapse('pageLayout')"
        >
          <PageWidthSettings
            v-model:two-column-enabled="enableTwoColumnLayout"
            v-model:two-column-max-width="twoColumnMaxWidth"
            v-model:sidebar-pinned="sidebarPinned"
            @update:two-column-enabled="savePreference('enableTwoColumnLayout')"
            @update:two-column-max-width="savePreference('twoColumnMaxWidth')"
            @update:sidebar-pinned="savePreference('sidebarPinned')"
          />

          <SettingsRow
            :label="t('settings.autoHideOfficialHeader.label')"
            :details="t('settings.autoHideOfficialHeader.tooltip')"
            :keywords="[t('settings.autoHideOfficialHeader.keywords')]"
            control-id="enable-auto-hide-official-header"
          >
            <template #default="{ describedBy }">
              <Switch
                id="enable-auto-hide-official-header"
                v-model="enableAutoHideOfficialHeader"
                :aria-describedby="describedBy"
                @update:model-value="savePreference('enableAutoHideOfficialHeader')"
              />
            </template>
          </SettingsRow>

          <SettingsRow
            :label="t('settings.pureBackground.label')"
            :details="t('settings.pureBackground.tooltip')"
            :keywords="[t('popup.module.enablePureBackground.description')]"
            control-id="enable-pure-background"
          >
            <template #default="{ describedBy }">
              <Switch
                id="enable-pure-background"
                v-model="enablePureBackground"
                :aria-describedby="describedBy"
                @update:model-value="savePreference('enablePureBackground')"
              />
            </template>
          </SettingsRow>

          <SettingsRow
            :label="t('settings.autoTitle.label')"
            :details="t('settings.autoTitle.tooltip')"
            :keywords="[t('popup.module.enableAutoTitle.description')]"
            control-id="enable-auto-title"
          >
            <template #default="{ describedBy }">
              <Switch
                id="enable-auto-title"
                v-model="enableAutoTitle"
                :aria-describedby="describedBy"
                @update:model-value="savePreference('enableAutoTitle')"
              />
            </template>
          </SettingsRow>
        </SettingsSection>

        <!-- 3. 搜尋表單與快捷鍵 -->
        <SettingsSection
          section-id="searchHotkeys"
          :title="t('settings.section.searchHotkeys')"
          :icon="Keyboard"
          :divided="false"
          :highlighted="highlightedSection === 'searchHotkeys'"
          :collapsed="collapsedSections.has('searchHotkeys')"
          @toggle-collapse="toggleSectionCollapse('searchHotkeys')"
        >
          <SearchHotkeysSettings
            :enable-hotkeys="enableHotkeys"
            :hotkey-focus="hotkeyFocus"
            :hotkey-clear="hotkeyClear"
            :hotkey-quick-open="hotkeyQuickOpen"
            :hotkey-toggle-sidebar="hotkeyToggleSidebar"
            :enable-search-tilde="enableSearchTilde"
            :enable-filter-tilde="enableFilterTilde"
            :preference-state="preferenceState"
            @update="applyPatch"
          />
        </SettingsSection>

        <!-- 4. 搜尋結果增強 -->
        <SettingsSection
          section-id="resultDisplay"
          :title="t('settings.section.resultDisplay')"
          :icon="ListChecks"
          :divided="false"
          :highlighted="highlightedSection === 'resultDisplay'"
          :collapsed="collapsedSections.has('resultDisplay')"
          @toggle-collapse="toggleSectionCollapse('resultDisplay')"
        >
          <template v-for="row in resultToggleRows" :key="row.id">
            <SettingsRow
              :label="t(row.labelKey)"
              :details="t(row.detailsKey)"
              :keywords="row.keywordsKey ? [t(row.keywordsKey)] : []"
              :guide-target="row.guideTarget"
              :guide-disabled="!preferenceState[row.key]"
              :control-id="row.id"
            >
              <template #default="{ describedBy }">
                <Switch
                  :id="row.id"
                  :model-value="preferenceState[row.key]"
                  :aria-describedby="describedBy"
                  @update:model-value="setToggle(row.key, $event)"
                />
              </template>
            </SettingsRow>
            <PriceConversionCurrencySettings
              v-if="row.key === 'enablePriceComparison' && preferenceState.enablePriceComparison"
              :currency="preferenceState.priceConversionCurrency"
              :version="version"
              @update:currency="applyPatch({ priceConversionCurrency: $event })"
            />
            <ResultModHighlightSettings
              v-if="row.key === 'enableResultModHighlight' && enableResultModHighlight"
              :highlight-style="resultModHighlightStyle"
              :highlight-color="resultModHighlightColor"
              @update:highlight-style="handleResultModHighlightStyleChange"
              @update:highlight-color="handleResultModHighlightColorChange"
            />
          </template>
        </SettingsSection>

        <!-- 群組二：PoeXD 側邊欄 -->
        <div
          v-show="!isSearching"
          data-settings-group-heading="sidebar"
          class="mt-[var(--pxd-space-sm)] flex items-center gap-[var(--pxd-space-sm)] px-[var(--pxd-space-xs)] pt-[var(--pxd-space-xs)] text-[length:var(--pxd-font-micro)] font-medium text-muted-foreground"
        >
          <span class="shrink-0">{{ t('settings.group.sidebar') }}</span>
          <span class="h-px flex-1 bg-border/60" aria-hidden="true" />
        </div>

        <!-- 5. 側邊欄外觀 -->
        <SettingsSection
          section-id="appearance"
          :title="t('settings.section.appearance')"
          :icon="Palette"
          :divided="false"
          :highlighted="highlightedSection === 'appearance'"
          :collapsed="collapsedSections.has('appearance')"
          @toggle-collapse="toggleSectionCollapse('appearance')"
        >
          <ThemeCustomColorsSettings
            :theme="theme"
            :theme-custom-overrides="themeCustomOverrides"
            @sync-local-theme="handleSyncLocalTheme"
            @update-preferences="updatePreferences"
          />

          <SettingsRow :label="t('settings.sidebarPosition.label')">
            <ToggleGroup
              type="single"
              variant="outline"
              :model-value="sidebarPosition"
              class="w-[140px] shrink-0"
              @update:model-value="handleSidebarPositionChange"
            >
              <ToggleGroupItem
                v-for="opt in SIDEBAR_POSITION_OPTIONS"
                :key="opt.value"
                :value="opt.value"
                :aria-label="opt.label"
                size="sm"
                class="flex-1"
              >
                {{ opt.label }}
              </ToggleGroupItem>
            </ToggleGroup>
          </SettingsRow>

          <SettingsRow :label="t('settings.fontSize.label')">
            <FontSizeScaleControl
              :scale="fontSizeScale"
              @update:scale="handleFontSizeScaleChange"
            />
          </SettingsRow>

          <SettingsRow :label="t('settings.density.compactLabel')" control-id="density-compact">
            <Switch id="density-compact" v-model="isCompactDensity" />
          </SettingsRow>
        </SettingsSection>

        <!-- 6. 側邊欄模組 -->
        <SettingsSection
          section-id="modules"
          :title="t('settings.section.modules')"
          :icon="LayoutGrid"
          :divided="false"
          :highlighted="highlightedSection === 'modules'"
          :collapsed="collapsedSections.has('modules')"
          @toggle-collapse="toggleSectionCollapse('modules')"
        >
          <template #aside>
            <span
              data-settings-modules-count
              class="shrink-0 whitespace-nowrap text-[length:var(--pxd-font-caption)] tabular-nums text-muted-foreground"
            >
              {{
                t('settings.modules.enabledCount', {
                  count: enabledModuleCount,
                  total: SIDEBAR_MODULES.length,
                })
              }}
            </span>
          </template>
          <SidebarModuleSettings
            :values="moduleValues"
            @toggle="toggleModule"
            @open-pob-share-permission="openPobSharePermissionPage"
          />
        </SettingsSection>

        <!-- 搜尋無結果 -->
        <div
          v-if="isSearching && !hasSearchResults"
          data-settings-search-empty
          role="status"
          class="flex flex-col items-start gap-[var(--pxd-space-xs)] py-[var(--pxd-space-xl)]"
        >
          <p class="m-0 text-[length:var(--pxd-font-secondary)] font-medium text-foreground">
            {{ t('settings.search.empty', { query: searchQuery.trim() }) }}
          </p>
          <p class="m-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
            {{ t('settings.search.emptyHint') }}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="mt-[var(--pxd-space-sm)]"
            @click="clearSearch"
          >
            {{ t('common.clearSearch') }}
          </Button>
        </div>
      </div>
    </template>
  </SidebarPane>
</template>
