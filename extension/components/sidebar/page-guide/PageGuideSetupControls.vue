<script setup lang="ts">
import { ChevronDown, PanelLeft, PanelRight, RotateCcw } from '@lucide/vue';
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import FontSizeScaleControl from '@/components/sidebar/settings/FontSizeScaleControl.vue';
import { useTwoColumnNarrowFallback } from '@/components/sidebar/composables/useTwoColumnNarrowFallback';
import {
  RESULT_MOD_HIGHLIGHT_COLOR_OPTIONS,
  RESULT_MOD_HIGHLIGHT_STYLE_OPTIONS,
} from '@/components/sidebar/settings/settings-ui-metadata';
import { t } from '@/utils/i18n';
import { resolvePreferredChineseLocale } from '@/utils/locale-resolution';
import { SIDEBAR_POSITIONS, type DisplayLocalePreference } from '@/utils/preferences-contract';
import { RESULT_MOD_HIGHLIGHT_PALETTES } from '@/utils/result-mod-highlight';
import type { PageGuideDemoFocus, PageGuideSetupKind } from './page-guide-tour';
import { PAGE_GUIDE_LOCALE_CHOICES, RESULT_FEATURE_TOGGLES } from './page-guide-setup';
import { usePageGuide, type PageGuideSession } from './usePageGuide';

const props = defineProps<{
  kind: PageGuideSetupKind;
  /** 測試可注入隔離的 PageGuideSession；正式環境預設使用共用單例 */
  guide?: PageGuideSession;
  /** 目前步驟 ID（供 demo-replay 重播對應步驟示範） */
  stepId?: string;
  /** result-features 步驟要列出哪一組開關 */
  focus?: PageGuideDemoFocus;
  /** 導覽氣泡處於寬版模式時啟用橫向分欄排版（避免垂直過高） */
  wide?: boolean;
}>();

const guide = props.guide ?? usePageGuide();
const setup = computed(() => guide.setup);
const isWideGrid = computed(() => Boolean(props.wide));

const POSITION_ICONS = { left: PanelLeft, right: PanelRight } as const;

const featureToggles = computed(() => (props.focus ? RESULT_FEATURE_TOGGLES[props.focus] : []));
const selectedLocaleLabel = computed(() => {
  const found = PAGE_GUIDE_LOCALE_CHOICES.find((c) => c.value === setup.value.displayLocale);
  return found?.nativeLabel ?? t('settings.displayLocale.option.auto');
});
const previewLocale = computed<'zh-TW' | 'zh-CN'>(() => {
  const loc = setup.value.displayLocale;
  if (loc === 'zh-CN' || loc === 'zh-TW') return loc;
  return resolvePreferredChineseLocale();
});
const previewDropdownText = computed(() => {
  const en = t('pageGuide.setup.marketTranslation.previewStatEn');
  if (!setup.value.marketTranslation) return en;
  const zh = t('pageGuide.setup.marketTranslation.previewStatZh', undefined, previewLocale.value);
  return setup.value.marketTranslationBilingual ? `${zh} (${en})` : zh;
});
const previewResultZhText = computed(() =>
  t('pageGuide.setup.marketTranslation.previewModZh', undefined, previewLocale.value),
);
const previewResultEnText = computed(() => t('pageGuide.setup.marketTranslation.previewModEn'));
const previewMinPlaceholder = computed(() =>
  setup.value.marketTranslation
    ? t('tierDropdown.minPlaceholder', undefined, previewLocale.value)
    : t('tierDropdown.minPlaceholder', undefined, 'en').toLowerCase(),
);
const previewMaxPlaceholder = computed(() =>
  setup.value.marketTranslation
    ? t('tierDropdown.maxPlaceholder', undefined, previewLocale.value)
    : t('tierDropdown.maxPlaceholder', undefined, 'en').toLowerCase(),
);

const isDemoPlaying = computed(() =>
  Boolean(setup.value.demoPlaying || setup.value.demoCursor !== null),
);

const twoColumnNarrowFallback = useTwoColumnNarrowFallback();

const segmentClass = 'grid gap-[var(--pxd-space-md)]';
const rowLabelClass = 'text-[length:var(--pxd-font-secondary)] font-medium text-foreground';
const switchRowClass =
  '-mx-[var(--pxd-space-md)] flex min-h-[var(--control-height-default)] items-center justify-between gap-[var(--pxd-space-lg)] px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] transition-colors duration-150 hover:bg-muted';
const gridSwitchRowClass =
  'flex min-h-[var(--control-height-default)] items-center justify-between gap-[var(--pxd-space-md)] px-[var(--pxd-space-md)] py-[var(--pxd-space-xs)] transition-colors duration-150 hover:bg-muted';
</script>

<template>
  <div
    data-page-guide-setup
    :data-setup-kind="kind"
    class="flex flex-col gap-[var(--pxd-space-lg)]"
  >
    <div
      v-if="kind === 'locale'"
      class="flex min-h-[var(--control-height-default)] items-center justify-between gap-[var(--pxd-space-lg)]"
    >
      <span :class="rowLabelClass">
        {{ t('settings.displayLocale.label') }}
      </span>
      <Select
        :model-value="setup.displayLocale"
        @update:model-value="
          (value) => void guide.setDisplayLocale(value as DisplayLocalePreference)
        "
      >
        <SelectTrigger
          size="default"
          class="w-[176px] shrink-0"
          :aria-label="t('settings.displayLocale.label')"
          data-setup-locale-trigger
        >
          <SelectValue>{{ selectedLocaleLabel }}</SelectValue>
        </SelectTrigger>
        <SelectContent class="z-(--pxd-z-guide-floating)">
          <SelectItem
            v-for="choice in PAGE_GUIDE_LOCALE_CHOICES"
            :key="choice.value"
            :value="choice.value"
            :data-setup-locale="choice.value"
          >
            {{ choice.nativeLabel ?? t('settings.displayLocale.option.auto') }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div v-else-if="kind === 'market-translation'" class="flex flex-col gap-[var(--pxd-space-lg)]">
      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <div data-setup-row :class="switchRowClass">
          <label
            for="page-guide-market-translation"
            :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
          >
            {{ t('pageGuide.setup.marketTranslation.label') }}
          </label>
          <Switch
            id="page-guide-market-translation"
            :model-value="setup.marketTranslation"
            data-setup-action="market-translation"
            @update:model-value="(value: boolean) => void guide.setMarketTranslation(value)"
          />
        </div>

        <div
          v-if="setup.marketTranslation"
          data-setup-group="market-translation-bilingual"
          class="ml-[var(--pxd-space-xs)] flex flex-col gap-[var(--pxd-space-xs)] border-l-2 border-border pl-[var(--pxd-space-lg)]"
        >
          <div data-setup-row :class="switchRowClass">
            <label
              for="page-guide-market-bilingual"
              class="flex-1 cursor-pointer select-none text-[length:var(--pxd-font-secondary)] text-foreground"
            >
              {{ t('pageGuide.setup.marketTranslation.bilingual') }}
            </label>
            <Switch
              id="page-guide-market-bilingual"
              :model-value="setup.marketTranslationBilingual"
              data-setup-action="market-translation-bilingual"
              @update:model-value="
                (value: boolean) => void guide.setMarketTranslationBilingual(value)
              "
            />
          </div>
          <div data-setup-row :class="switchRowClass">
            <label
              for="page-guide-market-result-bilingual"
              class="flex-1 cursor-pointer select-none text-[length:var(--pxd-font-secondary)] text-foreground"
            >
              {{ t('pageGuide.setup.marketTranslation.resultBilingual') }}
            </label>
            <Switch
              id="page-guide-market-result-bilingual"
              :model-value="setup.marketTranslationResultBilingual"
              data-setup-action="market-translation-result-bilingual"
              @update:model-value="
                (value: boolean) => void guide.setMarketTranslationResultBilingual(value)
              "
            />
          </div>
        </div>
      </div>

      <!-- 即時效果預覽：依開關組合模擬官方詞綴篩選列（含最小／最大框）與結果列詞綴 -->
      <div
        data-setup-preview="market-translation"
        class="overflow-hidden rounded-sm border border-border bg-card text-[length:var(--pxd-font-secondary)]"
      >
        <div
          data-setup-preview-header
          class="flex min-h-[var(--control-height-sm)] items-center border-b border-border bg-muted/60 px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)]"
        >
          <span class="text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground">
            {{ t('pageGuide.setup.marketTranslation.previewLabel') }}
          </span>
        </div>

        <div class="flex flex-col gap-[var(--pxd-space-lg)] p-[var(--pxd-space-lg)]">
          <div class="flex flex-col gap-[var(--pxd-space-xs)]">
            <span class="text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground">
              {{ t('pageGuide.setup.marketTranslation.previewDropdownTag') }}
            </span>
            <div data-setup-preview-filter-row class="flex items-stretch gap-[var(--pxd-space-xs)]">
              <div
                class="flex min-h-[var(--control-height-default)] min-w-0 flex-1 items-center justify-between gap-[var(--pxd-space-md)] rounded-sm border border-border bg-background px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)]"
              >
                <span class="min-w-0 break-words leading-snug text-foreground">
                  {{ previewDropdownText }}
                </span>
                <ChevronDown
                  class="size-[var(--control-icon-sm)] shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </div>
              <div class="flex shrink-0 items-stretch gap-[var(--pxd-space-xs)]" aria-hidden="true">
                <span
                  data-setup-preview-min
                  class="inline-flex min-h-[var(--control-height-default)] min-w-[48px] select-none items-center justify-center whitespace-nowrap rounded-sm border border-border bg-background px-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
                >
                  {{ previewMinPlaceholder }}
                </span>
                <span
                  data-setup-preview-max
                  class="inline-flex min-h-[var(--control-height-default)] min-w-[48px] select-none items-center justify-center whitespace-nowrap rounded-sm border border-border bg-background px-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
                >
                  {{ previewMaxPlaceholder }}
                </span>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-[var(--pxd-space-xs)]">
            <span class="text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground">
              {{ t('pageGuide.setup.marketTranslation.previewResultTag') }}
            </span>
            <div
              class="flex min-h-[var(--control-height-default)] min-w-0 flex-col justify-center gap-[2px] rounded-sm border border-border bg-background px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)]"
            >
              <span class="leading-snug text-foreground">
                {{ setup.marketTranslation ? previewResultZhText : previewResultEnText }}
              </span>
              <span
                v-if="setup.marketTranslation && setup.marketTranslationResultBilingual"
                data-setup-preview-en
                class="text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground"
              >
                {{ previewResultEnText }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <template v-else-if="kind === 'appearance'">
      <div class="flex flex-col gap-[var(--pxd-space-md)]">
        <span :class="rowLabelClass">{{ t('settings.sidebarPosition.label') }}</span>
        <div
          role="radiogroup"
          :aria-label="t('settings.sidebarPosition.label')"
          :class="[segmentClass, 'grid-cols-2']"
        >
          <Button
            v-for="position in SIDEBAR_POSITIONS"
            :key="position"
            type="button"
            size="sm"
            role="radio"
            :variant="setup.sidebarPosition === position ? 'default' : 'outline'"
            :aria-checked="setup.sidebarPosition === position"
            :data-setup-position="position"
            @click="void guide.setSidebarPosition(position)"
          >
            <component :is="POSITION_ICONS[position]" />
            {{ t(`settings.sidebarPosition.option.${position}`) }}
          </Button>
        </div>
      </div>

      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <div
          class="flex min-h-[var(--control-height-default)] items-center justify-between gap-[var(--pxd-space-lg)]"
        >
          <span :class="rowLabelClass">{{ t('settings.fontSize.label') }}</span>
          <FontSizeScaleControl
            :scale="setup.fontSizeScale"
            in-guide
            @update:scale="(scale) => void guide.setFontSizeScale(scale)"
          />
        </div>

        <div data-setup-row :class="switchRowClass">
          <label
            for="page-guide-compact-density"
            :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
          >
            {{ t('settings.density.compactLabel') }}
          </label>
          <Switch
            id="page-guide-compact-density"
            :model-value="setup.compactDensity"
            data-setup-action="compact-density"
            @update:model-value="(value: boolean) => void guide.setCompactDensity(value)"
          />
        </div>
      </div>
    </template>

    <div v-else-if="kind === 'page-layout'" class="flex flex-col gap-[var(--pxd-space-xs)]">
      <div class="flex flex-col gap-[var(--pxd-space-xs)]">
        <div data-setup-row :class="switchRowClass">
          <label
            for="page-guide-two-column-layout"
            :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
          >
            {{ t('settings.twoColumnLayout.label') }}
          </label>
          <Switch
            id="page-guide-two-column-layout"
            :model-value="setup.enableTwoColumnLayout"
            data-setup-action="two-column-layout"
            @update:model-value="(value: boolean) => void guide.setEnableTwoColumnLayout(value)"
          />
        </div>
        <p
          v-if="setup.enableTwoColumnLayout && twoColumnNarrowFallback"
          data-setup-hint="two-column-narrow"
          role="status"
          class="m-0 rounded-sm border border-border bg-card px-[var(--pxd-space-lg)] py-[var(--pxd-space-md)] text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground"
        >
          {{ t('settings.twoColumnLayout.narrowHint') }}
        </p>
      </div>

      <div data-setup-row :class="switchRowClass">
        <label
          for="page-guide-auto-hide-official-header"
          :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
        >
          {{ t('settings.autoHideOfficialHeader.label') }}
        </label>
        <Switch
          id="page-guide-auto-hide-official-header"
          :model-value="setup.enableAutoHideOfficialHeader"
          data-setup-action="auto-hide-official-header"
          @update:model-value="
            (value: boolean) => void guide.setEnableAutoHideOfficialHeader(value)
          "
        />
      </div>

      <div data-setup-row :class="switchRowClass">
        <label
          for="page-guide-pure-background"
          :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
        >
          {{ t('settings.pureBackground.label') }}
        </label>
        <Switch
          id="page-guide-pure-background"
          :model-value="setup.enablePureBackground"
          data-setup-action="pure-background"
          @update:model-value="(value: boolean) => void guide.setEnablePureBackground(value)"
        />
      </div>
    </div>

    <div v-else-if="kind === 'filter-shortcuts'" data-setup-row :class="switchRowClass">
      <label
        for="page-guide-filter-shortcuts"
        :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
      >
        {{ t('settings.filterShortcuts.label') }}
      </label>
      <Switch
        id="page-guide-filter-shortcuts"
        :model-value="setup.enableFilterShortcuts"
        data-setup-action="filter-shortcuts"
        @update:model-value="(value: boolean) => void guide.setEnableFilterShortcuts(value)"
      />
    </div>

    <Button
      v-else-if="kind === 'demo-replay'"
      type="button"
      size="sm"
      variant="outline"
      class="self-start"
      data-setup-action="replay-step-demo"
      :disabled="isDemoPlaying"
      @click="void guide.replayStepDemo(stepId ?? '')"
    >
      <RotateCcw :class="isDemoPlaying ? 'motion-safe:animate-spin' : ''" />
      {{ isDemoPlaying ? t('pageGuide.setup.demo.playing') : t('pageGuide.setup.collapse.replay') }}
    </Button>

    <ul
      v-else-if="kind === 'result-features'"
      :class="[
        'm-0 list-none p-0',
        focus === 'actions' && isWideGrid
          ? '-mx-[var(--pxd-space-md)] grid grid-cols-2 gap-x-[var(--pxd-space-md)] gap-y-[var(--pxd-space-xs)]'
          : 'flex flex-col gap-[var(--pxd-space-xs)]',
      ]"
    >
      <li
        v-for="toggle in featureToggles"
        :key="toggle.key"
        class="flex flex-col gap-[var(--pxd-space-xs)]"
      >
        <div
          data-setup-row
          :class="focus === 'actions' && isWideGrid ? gridSwitchRowClass : switchRowClass"
        >
          <label
            :for="`page-guide-feature-${toggle.key}`"
            :class="[rowLabelClass, 'flex-1 cursor-pointer select-none']"
          >
            {{ t(toggle.labelKey) }}
          </label>
          <Switch
            :id="`page-guide-feature-${toggle.key}`"
            :model-value="setup.resultFeatures[toggle.key]"
            :data-setup-feature="toggle.key"
            @update:model-value="(value: boolean) => void guide.setResultFeature(toggle.key, value)"
          />
        </div>
        <div
          v-if="
            toggle.key === 'enableResultModHighlight' &&
            setup.resultFeatures.enableResultModHighlight
          "
          data-setup-group="result-mod-highlight-appearance"
          class="mb-[var(--pxd-space-xs)] ml-[var(--pxd-space-xs)] flex flex-col gap-[var(--pxd-space-md)] border-l-2 border-border pl-[var(--pxd-space-lg)]"
        >
          <div
            role="group"
            :aria-label="t('settings.resultModHighlight.style.label')"
            :class="['grid gap-[var(--pxd-space-xs)]', isWideGrid ? 'grid-cols-4' : 'grid-cols-2']"
          >
            <Button
              v-for="opt in RESULT_MOD_HIGHLIGHT_STYLE_OPTIONS"
              :key="opt.value"
              type="button"
              size="sm"
              :variant="setup.resultModHighlightStyle === opt.value ? 'default' : 'outline'"
              :aria-pressed="setup.resultModHighlightStyle === opt.value"
              :data-setup-highlight-style="opt.value"
              class="w-full"
              @click="void guide.setResultModHighlightStyle(opt.value)"
            >
              {{ opt.label }}
            </Button>
          </div>
          <div class="flex items-center justify-between gap-[var(--pxd-space-lg)]">
            <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground">
              {{ t('settings.resultModHighlight.color.label') }}
            </span>
            <div
              role="group"
              :aria-label="t('settings.resultModHighlight.color.label')"
              class="flex items-center gap-[var(--pxd-space-md)]"
            >
              <button
                v-for="opt in RESULT_MOD_HIGHLIGHT_COLOR_OPTIONS"
                :key="opt.value"
                type="button"
                :title="opt.label"
                :aria-label="opt.label"
                :aria-pressed="setup.resultModHighlightColor === opt.value"
                :data-setup-highlight-color="opt.value"
                :class="[
                  'inline-flex size-[24px] cursor-pointer items-center justify-center rounded-sm border p-[2px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  setup.resultModHighlightColor === opt.value
                    ? 'border-primary bg-accent'
                    : 'border-border bg-card hover:border-foreground/50',
                ]"
                @click="void guide.setResultModHighlightColor(opt.value)"
              >
                <span
                  class="size-[14px] rounded-sm"
                  :style="{ backgroundColor: RESULT_MOD_HIGHLIGHT_PALETTES[opt.value].swatch }"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
      </li>
    </ul>

    <div
      v-if="kind === 'market-translation' && setup.reloadRequired"
      class="text-[length:var(--pxd-font-caption)] leading-snug text-muted-foreground"
    >
      {{ t('pageGuide.setup.reloadAtEnd') }}
    </div>
  </div>
</template>
