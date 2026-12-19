<script setup lang="ts">
/**
 * 全新安裝的使用者第一次打開側邊欄時，選擇側邊欄要常駐（釘住）還是需要時打開。
 * 選完就不再出現；之後可用標題列的圖釘或設定頁更改。
 */
import { Pin, PinOff } from '@lucide/vue';
import { t } from '@/utils/i18n';

const emit = defineEmits<{
  choose: [pinned: boolean];
}>();

const options = [
  {
    pinned: true,
    icon: Pin,
    label: 'sidebar.pinChoice.pinned',
    description: 'sidebar.pinChoice.pinnedDescription',
  },
  {
    pinned: false,
    icon: PinOff,
    label: 'sidebar.pinChoice.floating',
    description: 'sidebar.pinChoice.floatingDescription',
  },
] as const;
</script>

<template>
  <section
    data-onboarding-pin-choice
    class="flex flex-col gap-[var(--pxd-space-sm)] rounded-md border border-border bg-muted/30 p-[var(--pxd-space-md)] text-[length:var(--pxd-font-secondary)]"
    :aria-label="t('sidebar.pinChoice.title')"
  >
    <span class="font-medium text-foreground">{{ t('sidebar.pinChoice.title') }}</span>
    <div class="grid grid-cols-2 gap-[var(--pxd-space-sm)]">
      <button
        v-for="option in options"
        :key="String(option.pinned)"
        type="button"
        :data-pin-choice="option.pinned ? 'pinned' : 'floating'"
        class="flex flex-col items-start gap-[var(--pxd-space-xs)] rounded-md border border-border bg-background p-[var(--pxd-space-sm)] text-left transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        @click="emit('choose', option.pinned)"
      >
        <span class="flex items-center gap-[var(--pxd-space-xs)] font-medium text-foreground">
          <component :is="option.icon" class="size-4 text-muted-foreground" aria-hidden="true" />
          {{ t(option.label) }}
        </span>
        <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground">
          {{ t(option.description) }}
        </span>
      </button>
    </div>
    <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground">
      {{ t('sidebar.pinChoice.later') }}
    </span>
  </section>
</template>
