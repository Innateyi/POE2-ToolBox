<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue';
import { Crosshair, Info } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { t } from '@/utils/i18n';
import { useSettingsRow } from './settings-search';
import { useSettingsRowHighlight } from './useSettingsNavigation';
import type { PageGuideTargetId } from '../page-guide/page-guide-targets';
import { usePageGuide } from '../page-guide/usePageGuide';

const {
  label,
  description,
  details,
  controlId,
  keywords = [],
  layout = 'inline',
  nested = false,
  guideTarget,
  guideDisabled = false,
} = defineProps<{
  label: string;
  /** 一行簡短說明，永遠顯示 */
  description?: string;
  /** 完整說明，點 ⓘ 才展開 */
  details?: string;
  /** 控制項的 id；有值時標籤可點擊以操作控制項 */
  controlId?: string;
  /** 額外的搜尋關鍵字（不顯示） */
  keywords?: readonly string[];
  /** inline：控制項在右側；stack：控制項在標籤下方 */
  layout?: 'inline' | 'stack';
  /** 隸屬上一列的子設定 */
  nested?: boolean;
  /** 有值時，展開的說明裡多一個「在頁面上指出」 */
  guideTarget?: PageGuideTargetId;
  /** 對應功能目前關閉時停用「在頁面上指出」，避免誤導使用者先搜尋或框到空白處 */
  guideDisabled?: boolean;
}>();

const uid = useId();
const descriptionId = `pxd-setting-desc-${uid}`;
const detailsId = `pxd-setting-details-${uid}`;
const detailsOpen = shallowRef(false);
const { visible } = useSettingsRow(() => [label, description, details, ...keywords]);
const highlighted = useSettingsRowHighlight(() => controlId);
const pointOnPage = () => {
  if (!guideTarget || guideDisabled) return;
  void usePageGuide().pointAt(guideTarget, label);
};
const describedBy = computed(() => (description ? descriptionId : undefined));
</script>

<template>
  <div
    v-show="visible"
    data-settings-row
    :data-settings-row-id="controlId"
    :data-settings-row-highlighted="highlighted ? 'true' : undefined"
    :data-settings-row-layout="layout"
    :class="[
      'flex min-w-0 flex-col gap-[var(--pxd-space-xs)] rounded-sm outline outline-1 outline-offset-[3px] transition-[outline-color] duration-300',
      nested ? 'pl-[var(--pxd-space-lg)]' : '',
      highlighted ? 'outline-primary/70' : 'outline-transparent',
    ]"
  >
    <div
      :class="[
        'flex min-h-[var(--control-height-default,34px)] min-w-0 gap-x-[var(--pxd-space-lg)] gap-y-[var(--pxd-space-sm)]',
        layout === 'inline' ? 'items-center justify-between' : 'flex-col items-stretch',
      ]"
    >
      <div
        data-settings-row-lead
        :class="[
          'flex min-w-0 gap-[var(--pxd-space-md)]',
          description ? 'items-start' : 'items-center',
        ]"
      >
        <slot name="leading" />
        <div class="flex min-w-0 flex-col gap-[var(--pxd-space-xs)]">
          <div class="flex min-w-0 items-center gap-[var(--pxd-space-xs)]">
            <label
              v-if="controlId"
              :for="controlId"
              class="min-w-0 cursor-pointer select-none text-[length:var(--pxd-font-body)] leading-snug text-foreground"
              >{{ label }}</label
            >
            <span
              v-else
              class="min-w-0 select-none text-[length:var(--pxd-font-body)] leading-snug text-foreground"
              >{{ label }}</span
            >
            <button
              v-if="details"
              type="button"
              data-settings-details-toggle
              :aria-expanded="detailsOpen"
              :aria-controls="detailsId"
              :aria-label="t('settings.details.toggleAria', { label })"
              :title="t('settings.details.toggleAria', { label })"
              class="inline-flex size-[calc(var(--control-icon-sm,14px)+6px)] shrink-0 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              :class="detailsOpen ? 'text-primary' : 'text-muted-foreground/70'"
              @click="detailsOpen = !detailsOpen"
            >
              <Info class="size-[var(--control-icon-sm,14px)]" />
            </button>
          </div>
          <p
            v-if="description"
            :id="descriptionId"
            class="m-0 text-[length:var(--pxd-font-caption)] leading-[1.45] text-muted-foreground"
          >
            {{ description }}
          </p>
        </div>
      </div>
      <div :class="layout === 'inline' ? 'shrink-0' : 'min-w-0'">
        <slot :described-by="describedBy" />
      </div>
    </div>
    <p
      v-if="details"
      v-show="detailsOpen"
      :id="detailsId"
      data-settings-details
      class="m-0 rounded-sm bg-muted/60 px-[var(--pxd-space-md)] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-caption)] leading-[1.5] text-muted-foreground"
    >
      {{ details }}
    </p>
    <div
      v-if="details && guideTarget"
      v-show="detailsOpen"
      class="flex flex-wrap items-center gap-[var(--pxd-space-sm)]"
    >
      <Button
        v-show="detailsOpen"
        type="button"
        variant="outline"
        size="sm"
        data-settings-guide
        :disabled="guideDisabled"
        @click="pointOnPage"
      >
        <Crosshair />
        {{ t('pageGuide.point.action') }}
      </Button>
      <span
        v-if="guideDisabled"
        data-settings-guide-hint
        class="text-[length:var(--pxd-font-caption)] text-muted-foreground"
      >
        {{ t('pageGuide.point.enableFirst') }}
      </span>
    </div>
  </div>
</template>
