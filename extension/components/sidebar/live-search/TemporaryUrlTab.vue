<script setup lang="ts">
import { nextTick, onUnmounted, shallowRef, useTemplateRef, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { LiveSearchSourceController } from '@/entrypoints/content/logic/live-search-sources';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { t } from '@/utils/i18n';
import { runIfNotComposing } from '@/utils/ime';
import { parseTradeSearchUrl, stripLiveSuffix } from '@/utils/trade-search-identity';
import { loadTradeDictionaries } from '@/utils/trade-stat-dictionary';
import { decodeTradeSearchUrl, extractQueryMetadata } from '@/utils/trade-url-codec';

const { open, active, sourceController, isSubmitting } = defineProps<{
  open: boolean;
  active: boolean;
  sourceController: LiveSearchSourceController | null;
  isSubmitting: boolean;
}>();

const emit = defineEmits<{
  'update:submitting': [submitting: boolean];
  cancel: [];
  success: [sourceId?: string];
}>();

const inputUrl = shallowRef('');
const inputName = shallowRef('');
const lastAutoName = shallowRef('');
const isNameManuallyEdited = shallowRef(false);
const validationError = shallowRef('');
const urlInputRef = useTemplateRef<InstanceType<typeof Input>>('urlInputRef');

let isApplyingAutoName = false;
let autoNameSeq = 0;
let pendingAutoNamePromise: Promise<void> | null = null;

function resetUrlForm() {
  autoNameSeq += 1;
  pendingAutoNamePromise = null;
  isApplyingAutoName = false;
  inputUrl.value = '';
  inputName.value = '';
  lastAutoName.value = '';
  isNameManuallyEdited.value = false;
  validationError.value = '';
}

function applyAutoName(nextAutoName: string) {
  isApplyingAutoName = true;
  lastAutoName.value = nextAutoName;
  inputName.value = nextAutoName;
  isNameManuallyEdited.value = false;
  isApplyingAutoName = false;
}

function canAutoOverwriteName(): boolean {
  const current = inputName.value;
  return !isNameManuallyEdited.value || current.trim() === '' || current === lastAutoName.value;
}

/** 自動解析不到名稱時，以網址中的搜尋代碼（search ID）作為名稱，確保連線可辨識。 */
function fallbackNameForUrl(rawUrl: string): string {
  return parseTradeSearchUrl(stripLiveSuffix(rawUrl.trim()))?.searchId ?? '';
}

async function syncAutoNameForUrl(rawUrl: string): Promise<void> {
  const seq = ++autoNameSeq;
  const trimmedUrl = rawUrl.trim();
  if (!trimmedUrl) {
    if (canAutoOverwriteName()) {
      applyAutoName('');
    }
    return;
  }

  const decoded = await decodeTradeSearchUrl(trimmedUrl);
  if (seq !== autoNameSeq || !open) return;

  if (!decoded) {
    if (canAutoOverwriteName()) {
      applyAutoName(fallbackNameForUrl(trimmedUrl));
    }
    return;
  }

  const initialMeta = extractQueryMetadata(decoded.query, decoded.gameVersion);
  if (canAutoOverwriteName() && seq === autoNameSeq && open) {
    applyAutoName(initialMeta.suggestedName || decoded.searchId);
  }

  await loadTradeDictionaries(decoded.gameVersion);
  if (seq !== autoNameSeq || !open) return;

  const finalMeta = extractQueryMetadata(decoded.query, decoded.gameVersion);
  if (canAutoOverwriteName() && seq === autoNameSeq && open) {
    applyAutoName(finalMeta.suggestedName || decoded.searchId);
  }
}

watch(
  inputName,
  (newName) => {
    if (isApplyingAutoName) return;
    if (newName.trim() === '') {
      isNameManuallyEdited.value = false;
      lastAutoName.value = '';
    } else if (newName !== lastAutoName.value) {
      isNameManuallyEdited.value = true;
    }
  },
  { flush: 'sync' },
);

watch(
  inputUrl,
  (newUrl) => {
    validationError.value = '';
    if (isApplyingAutoName) return;
    pendingAutoNamePromise = syncAutoNameForUrl(newUrl);
  },
  { flush: 'sync' },
);

function scheduleUrlFocus() {
  void nextTick(() => {
    if (open && active) {
      urlInputRef.value?.focus();
    }
  });
}

watch(
  () => open,
  (isOpen) => {
    resetUrlForm();
    if (isOpen && active) {
      scheduleUrlFocus();
    }
  },
  { immediate: true, flush: 'post' },
);

watch(
  () => active,
  (isActive) => {
    if (open && isActive) {
      scheduleUrlFocus();
    }
  },
  { flush: 'post' },
);

onUnmounted(() => {
  resetUrlForm();
});

async function handleSubmit() {
  if (isSubmitting) return;
  const url = inputUrl.value.trim();
  if (!url) return;

  emit('update:submitting', true);
  validationError.value = '';

  try {
    if (pendingAutoNamePromise) {
      await pendingAutoNamePromise;
    }

    if (!sourceController || typeof sourceController.addTemporarySearch !== 'function') {
      validationError.value = t('liveSearch.console.notReady');
      return;
    }

    const nameOpt = inputName.value.trim();
    const outcome = await sourceController.addTemporarySearch(url, { name: nameOpt });

    if (outcome.success) {
      const sourceId =
        'sourceId' in outcome ? (outcome as { sourceId?: string }).sourceId : undefined;
      resetUrlForm();
      emit('success', sourceId);
    } else {
      validationError.value = outcome.error || t('common.sendToConsoleFailed');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('common.sendToConsoleFailed');
    validationError.value = msg;
    dispatchPoeEvent('poexd-toast', {
      message: msg,
      tone: 'error',
      durationMs: 3000,
    });
  } finally {
    emit('update:submitting', false);
  }
}
</script>

<template>
  <form
    data-test="temporary-search-form"
    class="flex flex-col gap-[var(--pxd-field-gap)]"
    @submit.prevent="handleSubmit"
  >
    <div class="flex flex-col gap-[var(--pxd-space-xs)]">
      <label
        for="temporary-search-input-url"
        class="text-[length:var(--pxd-font-caption)] font-medium text-foreground"
      >
        {{ t('liveSearch.tempDialog.urlLabel') }}
      </label>
      <Input
        id="temporary-search-input-url"
        ref="urlInputRef"
        v-model="inputUrl"
        type="text"
        size="sm"
        data-test="input-url"
        placeholder="https://www.pathofexile.com/trade/search/..."
        class="font-mono text-[length:var(--pxd-font-caption)]"
        :disabled="isSubmitting"
        @keydown.esc="runIfNotComposing($event, () => emit('cancel'), { stop: true })"
      />
      <span
        v-if="validationError"
        data-test="url-validation-error"
        class="text-[length:var(--pxd-font-caption)] text-destructive font-medium"
      >
        {{ validationError }}
      </span>
    </div>

    <div class="flex flex-col gap-[var(--pxd-space-xs)]">
      <label
        for="temporary-search-input-name"
        class="text-[length:var(--pxd-font-caption)] font-medium text-foreground"
      >
        {{ t('liveSearch.tempDialog.nameLabel') }}
      </label>
      <Input
        id="temporary-search-input-name"
        v-model="inputName"
        type="text"
        size="sm"
        data-test="input-name"
        :placeholder="t('liveSearch.tempDialog.autoNameHint')"
        class="text-[length:var(--pxd-font-caption)]"
        :disabled="isSubmitting"
        @keydown.esc="runIfNotComposing($event, () => emit('cancel'), { stop: true })"
      />
    </div>

    <DialogFooter
      class="flex items-center justify-end gap-[var(--pxd-space-xs)] mt-[var(--pxd-space-md)]"
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-test="btn-cancel"
        :disabled="isSubmitting"
        @click="emit('cancel')"
      >
        {{ t('common.cancel') }}
      </Button>
      <Button
        type="submit"
        size="sm"
        data-test="btn-start"
        :disabled="isSubmitting || !inputUrl.trim()"
      >
        {{
          isSubmitting ? t('liveSearch.tempDialog.starting') : t('liveSearch.tempDialog.startBtn')
        }}
      </Button>
    </DialogFooter>
  </form>
</template>
