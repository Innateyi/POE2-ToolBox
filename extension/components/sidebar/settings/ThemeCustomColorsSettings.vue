<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import SettingsRow from './SettingsRow.vue';
import { THEME_LABELS } from './settings-ui-metadata';
import { useSettingsGroupVisibility } from './settings-search';
import { THEME_CUSTOM_COLOR_ROWS, useThemeCustomEditor } from './useThemeCustomEditor';
import { findThemeHost } from '@/lib/theme/page-theme-bridge';
import { THEME_IDS, type Preferences, type ThemeId } from '@/utils/preferences-contract';
import { t } from '@/utils/i18n';

const { theme, themeCustomOverrides } = defineProps<{
  theme: ThemeId;
  themeCustomOverrides: string;
}>();

const emit = defineEmits<{
  syncLocalTheme: [patch: Partial<Pick<Preferences, 'theme' | 'themeCustomOverrides'>>];
  updatePreferences: [changes: Partial<Preferences>];
}>();

const groupRootRef = useTemplateRef<HTMLElement>('groupRootRef');

// 優先取設定頁所在的 ShadowRoot host，避免 toast-host 覆蓋 activeThemeHost 導致拖動色盤預覽打錯目標
const resolveSettingsThemeHost = (): HTMLElement | null => {
  const root = groupRootRef.value?.getRootNode?.();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot && root.host) {
    return root.host as HTMLElement;
  }
  return findThemeHost();
};

const {
  previewColors,
  themeCustomExpanded,
  themeJsonCopied,
  activeThemeValues,
  hasActiveThemeOverride,
  toggleThemeCustom,
  selectThemePreset,
  resetActiveThemeOverrides,
  handleThemeCustomColorInput,
  handleThemeCustomColorChange,
  getThemeHexDisplayValue,
  handleThemeHexTextInput,
  handleThemeHexTextBlur,
  getThemeSwatchColors,
  copyActiveThemeJson,
  importCustomThemeJson,
} = useThemeCustomEditor({
  theme: () => theme,
  themeCustomOverrides: () => themeCustomOverrides,
  resolveThemeHost: resolveSettingsThemeHost,
  onApplyLocalTheme: (patch) => emit('syncLocalTheme', patch),
  onUpdatePreferences: (changes) => emit('updatePreferences', changes),
});

const themePresetItems = computed(() =>
  THEME_IDS.map((id) => ({
    id,
    label: THEME_LABELS[id],
    swatch: getThemeSwatchColors(id),
  })),
);

const { matches: themeCustomMatchesSearch, visible: themeCustomGroupVisible } =
  useSettingsGroupVisibility(() => [
    t('settings.theme.label'),
    t('settings.theme.custom.toggle'),
    ...THEME_CUSTOM_COLOR_ROWS.map((row) => t(row.labelKey)),
  ]);

const isThemeCustomExpanded = computed(
  () => themeCustomExpanded.value || themeCustomMatchesSearch.value,
);
</script>

<template>
  <SettingsRow :label="t('settings.theme.label')" layout="stack">
    <div class="flex flex-wrap gap-[var(--pxd-space-xs)]" data-test="theme-preset-group">
      <Button
        v-for="preset in themePresetItems"
        :key="preset.id"
        type="button"
        :variant="theme === preset.id ? 'default' : 'outline'"
        size="sm"
        :aria-pressed="theme === preset.id"
        :data-custom-preset="preset.id"
        class="gap-[var(--control-gap-sm)] px-[var(--input-padding-x-sm)]"
        @click="selectThemePreset(preset.id)"
      >
        <span
          v-if="preset.swatch"
          class="inline-flex items-center -space-x-1 shrink-0"
          aria-hidden="true"
        >
          <span
            class="size-2.5 rounded-full border border-border/80"
            :style="{ backgroundColor: preset.swatch.background }"
          />
          <span
            class="size-2.5 rounded-full border border-border/80"
            :style="{ backgroundColor: preset.swatch.primary }"
          />
        </span>
        <span>{{ preset.label }}</span>
      </Button>
    </div>
  </SettingsRow>

  <div
    ref="groupRootRef"
    v-show="themeCustomGroupVisible"
    data-settings-group="theme-custom-colors"
    :data-expanded="isThemeCustomExpanded ? 'true' : 'false'"
    class="flex flex-col gap-[var(--pxd-space-sm)]"
  >
    <button
      type="button"
      data-test="theme-custom-toggle"
      :aria-expanded="isThemeCustomExpanded"
      class="flex w-full cursor-pointer select-none items-center justify-between gap-[var(--pxd-space-sm)] rounded-md border-0 bg-transparent px-0 py-[var(--pxd-space-xs)] text-left text-[length:var(--pxd-font-secondary)] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      @click="toggleThemeCustom"
    >
      <span>{{ t('settings.theme.custom.toggle') }}</span>
      <ChevronDown
        :class="[
          'size-[var(--control-icon-sm,14px)] shrink-0 transition-transform duration-200',
          isThemeCustomExpanded ? '' : '-rotate-90',
        ]"
        aria-hidden="true"
      />
    </button>
    <div
      v-show="isThemeCustomExpanded"
      data-test="theme-custom-body"
      class="flex flex-col gap-[var(--pxd-space-sm)] pl-[var(--pxd-space-sm)]"
    >
      <p class="m-0 text-[length:var(--pxd-font-caption)] text-muted-foreground">
        {{ t('settings.theme.custom.hint') }}
      </p>
      <SettingsRow
        v-for="row in THEME_CUSTOM_COLOR_ROWS"
        :key="row.key"
        :label="t(row.labelKey)"
        :keywords="[t('settings.theme.label')]"
        :control-id="`theme-custom-${row.key}`"
      >
        <template #default="{ describedBy }">
          <div class="flex items-center gap-[var(--pxd-space-sm)]">
            <Input
              type="text"
              size="sm"
              maxlength="7"
              spellcheck="false"
              autocomplete="off"
              :data-custom-hex="row.key"
              :aria-label="t('settings.theme.custom.hexAria', { label: t(row.labelKey) })"
              :model-value="getThemeHexDisplayValue(row.key)"
              class="w-[82px] text-center font-mono text-[length:var(--pxd-font-caption)] uppercase"
              @input="handleThemeHexTextInput(row.key, $event)"
              @blur="handleThemeHexTextBlur(row.key)"
              @keydown.enter.prevent="handleThemeHexTextBlur(row.key)"
            />
            <input
              :id="`theme-custom-${row.key}`"
              type="color"
              class="size-[var(--control-height-sm)] shrink-0 cursor-pointer rounded-[var(--radius-sm)] border border-border bg-transparent p-0"
              :value="previewColors[row.key] ?? activeThemeValues[row.key]"
              :aria-describedby="describedBy"
              @input="handleThemeCustomColorInput(row.key, $event)"
              @change="handleThemeCustomColorChange(row.key, $event)"
            />
          </div>
        </template>
      </SettingsRow>

      <div class="flex items-center gap-[var(--pxd-space-xs)]">
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="px-[var(--input-padding-x-sm)]"
          data-test="theme-custom-copy"
          @click="copyActiveThemeJson"
        >
          {{
            themeJsonCopied
              ? t('settings.theme.custom.copiedJson')
              : t('settings.theme.custom.copyJson')
          }}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="px-[var(--input-padding-x-sm)]"
          data-test="theme-custom-import"
          @click="importCustomThemeJson"
        >
          {{ t('settings.theme.custom.importJson') }}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="ml-auto px-[var(--input-padding-x-sm)]"
          data-test="theme-custom-reset"
          :disabled="!hasActiveThemeOverride"
          @click="resetActiveThemeOverrides"
        >
          {{ t('settings.theme.custom.reset') }}
        </Button>
      </div>
    </div>
  </div>
</template>
