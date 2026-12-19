<script setup lang="ts">
import { provideSettingsSubgroup } from './settings-search';

const { extraTexts } = defineProps<{
  extraTexts?: readonly (string | null | undefined)[];
}>();

const { visible, extraVisible } = provideSettingsSubgroup(
  extraTexts !== undefined ? () => extraTexts : undefined,
);
</script>

<template>
  <div v-show="visible">
    <slot :extra-visible="extraVisible" />
  </div>
</template>
