<script setup lang="ts">
import type { DropdownMenuLabelProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { DropdownMenuLabel, useForwardProps } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps<
  DropdownMenuLabelProps & { class?: HTMLAttributes['class']; inset?: boolean }
>();

const delegatedProps = reactiveOmit(props, 'class');

const forwardedProps = useForwardProps(delegatedProps);
</script>

<template>
  <DropdownMenuLabel
    data-slot="dropdown-menu-label"
    v-bind="forwardedProps"
    :class="
      cn(
        'px-[var(--control-padding-x-default,12px)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-caption)] font-medium text-muted-foreground',
        inset && 'pl-[var(--collection-indicator-reserve-default,32px)]',
        props.class,
      )
    "
  >
    <slot />
  </DropdownMenuLabel>
</template>
