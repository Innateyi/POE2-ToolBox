<script setup lang="ts">
import { t } from '@/utils/i18n';
</script>

<template>
  <div
    data-ma-page
    data-ma-module-off
    class="flex min-h-screen flex-col bg-background text-[length:var(--pxd-font-body)] text-foreground"
  >
    <header class="ma-chrome-bar border-b">
      <div class="mx-auto flex min-h-14 max-w-[1440px] items-center px-6 py-2">
        <h1 class="ma-heading m-0 text-[length:var(--pxd-font-heading)]">
          {{ t('marketAnalytics.title') }}
        </h1>
      </div>
    </header>
    <main class="mx-auto w-full max-w-[1440px] px-6 py-8">
      <div class="ma-panel ma-lead-accent flex max-w-[640px] flex-col gap-2 p-6 leading-relaxed">
        <p class="ma-section-title m-0 text-[length:var(--pxd-font-section-title)]">
          {{ t('marketAnalytics.moduleOff.title') }}
        </p>
        <p class="m-0 text-muted-foreground">{{ t('marketAnalytics.moduleOff.description') }}</p>
      </div>
    </main>
  </div>
</template>
