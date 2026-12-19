<script setup lang="ts">
/**
 * 官方頁面怎麼使用橫向空間：寬螢幕雙欄版面、版面最大寬度，以及側邊欄是否釘住
 * （釘住時推開頁面，會吃掉雙欄需要的寬度）。儲存由設定頁的 Preference 流程負責。
 */
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { t } from '@/utils/i18n';
import type { TwoColumnMaxWidth } from '@/utils/preferences-contract';
import { useTwoColumnNarrowFallback } from '../composables/useTwoColumnNarrowFallback';
import SettingsRow from './SettingsRow.vue';
import SettingsSubgroup from './SettingsSubgroup.vue';
import { TWO_COLUMN_MAX_WIDTH_LABELS, TWO_COLUMN_MAX_WIDTH_OPTIONS } from './settings-ui-metadata';

const twoColumnEnabled = defineModel<boolean>('twoColumnEnabled', { required: true });
const twoColumnMaxWidth = defineModel<TwoColumnMaxWidth>('twoColumnMaxWidth', { required: true });
const sidebarPinned = defineModel<boolean>('sidebarPinned', { required: true });

const twoColumnNarrowFallback = useTwoColumnNarrowFallback();
</script>

<template>
  <SettingsRow
    :label="t('settings.twoColumnLayout.label')"
    :details="t('settings.twoColumnLayout.tooltip')"
    :keywords="[t('settings.twoColumnLayout.keywords')]"
    control-id="enable-two-column-layout"
  >
    <template #default="{ describedBy }">
      <Switch
        id="enable-two-column-layout"
        v-model="twoColumnEnabled"
        :aria-describedby="describedBy"
      />
    </template>
  </SettingsRow>
  <template v-if="twoColumnEnabled">
    <SettingsSubgroup
      v-slot="{ extraVisible }"
      :extra-texts="[
        t('settings.twoColumnLayout.label'),
        t('settings.twoColumnLayout.tooltip'),
        t('settings.twoColumnLayout.keywords'),
        t('settings.twoColumnLayout.narrowHint'),
      ]"
      data-settings-group="two-column-layout-options"
      class="flex flex-col gap-[var(--pxd-space-sm)] pl-[var(--pxd-space-md)]"
    >
      <p
        v-if="twoColumnNarrowFallback"
        v-show="extraVisible"
        data-test="two-column-narrow-hint"
        role="status"
        class="m-0 rounded-md border border-border bg-muted/50 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] text-muted-foreground"
      >
        {{ t('settings.twoColumnLayout.narrowHint') }}
      </p>
      <SettingsRow
        :label="t('settings.twoColumnMaxWidth.label')"
        :details="t('settings.twoColumnMaxWidth.tooltip')"
        :keywords="[t('settings.twoColumnLayout.keywords')]"
      >
        <Select v-model="twoColumnMaxWidth" data-test="two-column-max-width">
          <SelectTrigger size="default" class="w-[140px] shrink-0">
            <SelectValue>{{ TWO_COLUMN_MAX_WIDTH_LABELS[twoColumnMaxWidth] }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="opt in TWO_COLUMN_MAX_WIDTH_OPTIONS"
              :key="opt.value"
              :value="opt.value"
            >
              {{ opt.label }}
            </SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSubgroup>
  </template>

  <SettingsRow
    :label="t('settings.sidebarPinned.label')"
    :details="t('settings.sidebarPinned.tooltip')"
    :keywords="[t('settings.sidebarPinned.keywords')]"
    control-id="sidebar-pinned"
  >
    <template #default="{ describedBy }">
      <Switch id="sidebar-pinned" v-model="sidebarPinned" :aria-describedby="describedBy" />
    </template>
  </SettingsRow>
</template>
