import {
  computed,
  getCurrentScope,
  onScopeDispose,
  readonly,
  shallowReadonly,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';
import {
  getOfficialSoundSettingKey,
  isValidCustomSoundDataUrl,
  OFFICIAL_CUSTOM_SOUND_MAX_BYTES,
  OFFICIAL_DEFAULT_SOUND_FILE,
  OFFICIAL_DEFAULT_SOUND_VOLUME,
  OFFICIAL_SOUND_OPTIONS,
  type LiveSearchSoundNotifier,
  type LiveSearchSoundPlayOutcome,
  type OfficialBuiltInSoundId,
  type OfficialSoundSetting,
  type OfficialSoundSource,
} from '@/entrypoints/content/logic/live-search-sound-notifier';
import { t, type I18nKey } from '@/utils/i18n';
import type { PoeVersion } from '@/utils/trade-context';

export const CUSTOM_SOUND_SELECT_VALUE = '__custom__';

const BUILTIN_SOUND_LABEL_KEYS: Readonly<Record<OfficialBuiltInSoundId, I18nKey>> = {
  pulse: 'liveSearch.sound.option.pulse',
  piano: 'liveSearch.sound.option.piano',
  chime: 'liveSearch.sound.option.chime',
  gong: 'liveSearch.sound.option.gong',
};

const PREVIEW_FAILURE_KEYS = {
  muted: 'liveSearch.sound.preview.muted',
  missing: 'liveSearch.sound.preview.missing',
  blocked: 'liveSearch.sound.preview.blocked',
  error: 'liveSearch.sound.preview.error',
} as const satisfies Record<Exclude<LiveSearchSoundPlayOutcome, { ok: true }>['reason'], I18nKey>;

export function builtInSoundLabel(id: OfficialBuiltInSoundId): string {
  return t(BUILTIN_SOUND_LABEL_KEYS[id]);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(file);
  });
}

export interface UseOfficialSoundSettingsOptions {
  version: PoeVersion;
  soundNotifier: MaybeRefOrGetter<LiveSearchSoundNotifier | null | undefined>;
}

/**
 * 讀寫官方 Trade 頁面的通知音效設定（`lscache-tradewoop` / `lscache-trade2woop`，見 ADR-0016），
 * 同步跨分頁 `storage` 事件，並處理內建音效、自訂音檔上傳、音量調整與試聽回饋。
 */
export function useOfficialSoundSettings(options: UseOfficialSoundSettingsOptions) {
  const officialSettingKey = getOfficialSoundSettingKey(options.version);
  const officialSetting = shallowRef<OfficialSoundSetting>({
    file: OFFICIAL_DEFAULT_SOUND_FILE,
    volume: OFFICIAL_DEFAULT_SOUND_VOLUME,
    custom: false,
    name: null,
  });
  const soundFeedbackMessage = shallowRef('');
  const lastNonZeroVolume = shallowRef<number>(OFFICIAL_DEFAULT_SOUND_VOLUME);

  const isUnknownBuiltInFile = computed(
    () =>
      !officialSetting.value.custom &&
      !OFFICIAL_SOUND_OPTIONS.some((opt) => opt.file === officialSetting.value.file),
  );

  const customSoundLabel = computed(() =>
    officialSetting.value.name
      ? t('liveSearch.sound.customNamed', { name: officialSetting.value.name })
      : t('liveSearch.sound.customUnnamed'),
  );

  const unknownSoundLabel = computed(() => {
    const parts = officialSetting.value.file.split('/');
    return parts[parts.length - 1] || officialSetting.value.file;
  });

  const selectedSoundValue = computed(() =>
    officialSetting.value.custom ? CUSTOM_SOUND_SELECT_VALUE : officialSetting.value.file,
  );

  const selectedSoundLabel = computed(() => {
    if (officialSetting.value.custom) return customSoundLabel.value;
    const builtIn = OFFICIAL_SOUND_OPTIONS.find((opt) => opt.file === officialSetting.value.file);
    return builtIn ? builtInSoundLabel(builtIn.id) : unknownSoundLabel.value;
  });

  function refreshOfficialSetting() {
    const notifier = toValue(options.soundNotifier);
    if (!notifier?.readOfficialSetting) return;
    const next = notifier.readOfficialSetting();
    officialSetting.value = next;
    if (next.volume > 0) {
      lastNonZeroVolume.value = next.volume;
    }
  }

  function handleStorageSync(event: StorageEvent) {
    if (event.key === null || event.key === officialSettingKey) {
      refreshOfficialSetting();
    }
  }

  watch(
    () => toValue(options.soundNotifier),
    () => {
      refreshOfficialSetting();
    },
    { immediate: true },
  );

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageSync);
    if (getCurrentScope()) {
      onScopeDispose(() => {
        window.removeEventListener('storage', handleStorageSync);
      });
    }
  }

  async function previewSound() {
    const notifier = toValue(options.soundNotifier);
    if (!notifier) return;
    soundFeedbackMessage.value = '';
    const outcome = await notifier.preview();
    if (outcome.ok) return;
    soundFeedbackMessage.value = t(PREVIEW_FAILURE_KEYS[outcome.reason]);
  }

  function handleVolumeInput(event: Event) {
    const next = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(next)) return;
    const clamped = Math.min(100, Math.max(0, Math.round(next)));
    officialSetting.value = { ...officialSetting.value, volume: clamped };
  }

  async function applyOfficialVolume(volume: number) {
    const notifier = toValue(options.soundNotifier);
    if (!notifier?.updateOfficialVolume) return;
    soundFeedbackMessage.value = '';
    const outcome = notifier.updateOfficialVolume(volume);
    if (!outcome.ok) {
      soundFeedbackMessage.value = t('liveSearch.sound.saveFailed');
      return;
    }
    officialSetting.value = outcome.setting;
    if (outcome.setting.volume > 0) {
      lastNonZeroVolume.value = outcome.setting.volume;
      await previewSound();
    }
  }

  async function handleVolumeChange(event: Event) {
    const next = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(next)) return;
    await applyOfficialVolume(next);
  }

  async function toggleMuteVolume() {
    const targetVolume =
      officialSetting.value.volume === 0 ? Math.max(1, lastNonZeroVolume.value) : 0;
    if (officialSetting.value.volume > 0) {
      lastNonZeroVolume.value = officialSetting.value.volume;
    }
    await applyOfficialVolume(targetVolume);
  }

  async function applyOfficialSound(source: OfficialSoundSource) {
    const notifier = toValue(options.soundNotifier);
    if (!notifier?.updateOfficialSound) return;
    soundFeedbackMessage.value = '';
    const outcome = notifier.updateOfficialSound(source);
    if (!outcome.ok) {
      soundFeedbackMessage.value =
        outcome.reason === 'storage'
          ? t('liveSearch.sound.saveFailed')
          : t('liveSearch.sound.uploadInvalid');
      return;
    }
    officialSetting.value = outcome.setting;
    if (outcome.setting.volume > 0) {
      lastNonZeroVolume.value = outcome.setting.volume;
      await previewSound();
    }
  }

  async function selectSound(value: unknown) {
    const selected = String(value);
    if (selected === CUSTOM_SOUND_SELECT_VALUE) return;
    await applyOfficialSound({ file: selected, custom: false, name: null });
  }

  async function uploadCustomSound(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const notifier = toValue(options.soundNotifier);
    if (!file || !notifier?.updateOfficialSound) return;

    soundFeedbackMessage.value = '';
    if (file.size > OFFICIAL_CUSTOM_SOUND_MAX_BYTES) {
      soundFeedbackMessage.value = t('liveSearch.sound.uploadTooLarge');
      return;
    }

    let dataUrl = '';
    try {
      dataUrl = await readFileAsDataUrl(file);
    } catch {
      soundFeedbackMessage.value = t('liveSearch.sound.uploadInvalid');
      return;
    }
    if (!isValidCustomSoundDataUrl(dataUrl)) {
      soundFeedbackMessage.value = t('liveSearch.sound.uploadInvalid');
      return;
    }

    await applyOfficialSound({ file: dataUrl, custom: true, name: file.name });
  }

  return {
    officialSetting: shallowReadonly(officialSetting),
    soundFeedbackMessage: readonly(soundFeedbackMessage),
    isUnknownBuiltInFile,
    customSoundLabel,
    unknownSoundLabel,
    selectedSoundValue,
    selectedSoundLabel,
    previewSound,
    handleVolumeInput,
    handleVolumeChange,
    toggleMuteVolume,
    selectSound,
    uploadCustomSound,
  };
}
