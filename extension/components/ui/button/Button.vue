<script setup lang="ts">
import { useTemplateRef, type HTMLAttributes } from 'vue';
import type { ButtonVariants } from '.';
import { cn } from '@/lib/utils';
import { buttonVariants } from '.';

interface Props {
  variant?: ButtonVariants['variant'];
  size?: ButtonVariants['size'];
  class?: HTMLAttributes['class'];
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
}

const props = withDefaults(defineProps<Props>(), {
  type: 'button',
});

const buttonRef = useTemplateRef<HTMLButtonElement>('button');

defineExpose({
  focus: (options?: FocusOptions) => buttonRef.value?.focus(options),
});
</script>

<template>
  <button
    ref="button"
    data-slot="button"
    :data-variant="variant ?? 'default'"
    :type="type"
    :disabled="disabled"
    :class="cn(buttonVariants({ variant, size }), props.class)"
  >
    <slot />
  </button>
</template>
