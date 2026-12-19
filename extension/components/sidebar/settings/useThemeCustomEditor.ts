import {
  computed,
  getCurrentScope,
  onScopeDispose,
  reactive,
  readonly,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
} from 'vue';
import {
  DEFAULT_THEME_OVERRIDES_JSON,
  THEME_PRESETS,
  isPresetThemeId,
  parseCustomThemeOverride,
  parseCustomThemeValues,
  parseThemeImportJson,
  resolveThemeEffectiveValues,
  serializeCustomThemeOverride,
  type ThemeCustomColorKey,
  type ThemeOverride,
} from '@/lib/theme/theme-contract';
import { previewThemeOverrideOnHost } from '@/lib/theme/theme-runtime';
import { isValidHexColor, type Preferences, type ThemeId } from '@/utils/preferences-contract';
import { t } from '@/utils/i18n';

/** 每個主題皆可獨立微調四個核心色，其餘語意色依此自動推導 */
export const THEME_CUSTOM_COLOR_ROWS = [
  { key: 'background', labelKey: 'settings.theme.custom.background' },
  { key: 'foreground', labelKey: 'settings.theme.custom.foreground' },
  { key: 'primary', labelKey: 'settings.theme.custom.primary' },
  { key: 'destructive', labelKey: 'settings.theme.custom.destructive' },
] as const satisfies ReadonlyArray<{ key: ThemeCustomColorKey; labelKey: string }>;

export interface UseThemeCustomEditorOptions {
  theme: MaybeRefOrGetter<ThemeId>;
  themeCustomOverrides: MaybeRefOrGetter<string>;
  resolveThemeHost: () => HTMLElement | null;
  onApplyLocalTheme: (patch: Partial<Pick<Preferences, 'theme' | 'themeCustomOverrides'>>) => void;
  onUpdatePreferences: (changes: Partial<Preferences>) => void | Promise<void>;
}

const normalizeHexTextInput = (raw: string): string | null => {
  const trimmed = raw.trim();
  const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return isValidHexColor(candidate) ? candidate.toLowerCase() : null;
};

/**
 * 自訂主題色票編輯器：管理色盤拖曳 RAF 預覽、250ms 防抖儲存、
 * HEX 文字草稿、主題預設切換、重設與 JSON 匯入／複製。
 */
export function useThemeCustomEditor({
  theme,
  themeCustomOverrides,
  resolveThemeHost,
  onApplyLocalTheme,
  onUpdatePreferences,
}: UseThemeCustomEditorOptions) {
  // 拖動調色盤時的輕量預覽狀態：避免每幀反序列化 JSON、重繪整個設定頁與重寫宿主頁 <style>
  const previewColors = reactive<Partial<Record<ThemeCustomColorKey, string>>>({});
  const hexTextDrafts = reactive<Partial<Record<ThemeCustomColorKey, string>>>({});
  const themeCustomExpanded = shallowRef(false);
  const themeJsonCopied = shallowRef(false);

  let pendingPreviewPatch: ThemeOverride = {};
  let queuedRafPatch: ThemeOverride = {};
  let previewRafId: number | undefined;
  let pendingOverridesSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let themeJsonCopiedTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const clearPreviewColors = () => {
    for (const key of Object.keys(previewColors) as ThemeCustomColorKey[]) {
      delete previewColors[key];
    }
  };

  const clearHexTextDrafts = () => {
    for (const key of Object.keys(hexTextDrafts) as ThemeCustomColorKey[]) {
      delete hexTextDrafts[key];
    }
  };

  const cancelPreviewRaf = () => {
    if (previewRafId !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(previewRafId);
    }
    previewRafId = undefined;
    queuedRafPatch = {};
  };

  const clearPendingColorSave = () => {
    if (pendingOverridesSaveTimer !== undefined) {
      clearTimeout(pendingOverridesSaveTimer);
      pendingOverridesSaveTimer = undefined;
    }
    cancelPreviewRaf();
    pendingPreviewPatch = {};
    clearPreviewColors();
  };

  const activeThemeValues = computed(() =>
    resolveThemeEffectiveValues(toValue(theme), toValue(themeCustomOverrides)),
  );

  const hasActiveThemeOverride = computed(
    () =>
      toValue(theme) === 'custom' &&
      Object.keys(parseCustomThemeOverride(toValue(themeCustomOverrides))).length > 0,
  );

  const commitThemeOverridePatch = (patch: ThemeOverride) => {
    const currentTheme = toValue(theme);
    const currentOverrides = toValue(themeCustomOverrides);
    const base =
      currentTheme === 'custom'
        ? parseCustomThemeValues(currentOverrides)
        : resolveThemeEffectiveValues(currentTheme, currentOverrides);
    const serialized = serializeCustomThemeOverride({ ...base, ...patch });
    onApplyLocalTheme({ theme: 'custom', themeCustomOverrides: serialized });
    void onUpdatePreferences({ theme: 'custom', themeCustomOverrides: serialized });
  };

  const flushPendingColorSave = () => {
    if (pendingOverridesSaveTimer !== undefined) {
      clearTimeout(pendingOverridesSaveTimer);
      pendingOverridesSaveTimer = undefined;
    }
    cancelPreviewRaf();
    if (Object.keys(pendingPreviewPatch).length === 0) return;
    const patch = pendingPreviewPatch;
    pendingPreviewPatch = {};
    clearPreviewColors();
    commitThemeOverridePatch(patch);
  };

  const applyPreviewPatchFrame = (patch: ThemeOverride) => {
    Object.assign(previewColors, patch);
    previewThemeOverrideOnHost(resolveThemeHost(), patch);
  };

  const schedulePreviewPatch = (patch: ThemeOverride) => {
    if (typeof requestAnimationFrame !== 'function') {
      applyPreviewPatchFrame(patch);
      return;
    }
    if (previewRafId === undefined) {
      // 首幀立即套用，同一 16ms 幀內的後續拖動合併到下一幀
      applyPreviewPatchFrame(patch);
      previewRafId = requestAnimationFrame(() => {
        previewRafId = undefined;
        if (disposed) return;
        if (Object.keys(queuedRafPatch).length > 0) {
          const next = queuedRafPatch;
          queuedRafPatch = {};
          applyPreviewPatchFrame(next);
        }
      });
    } else {
      queuedRafPatch = { ...queuedRafPatch, ...patch };
    }
  };

  const queueThemeColorPreview = (key: ThemeCustomColorKey, hex: string) => {
    // 從內建主題首次開始拖動時，先把該內建主題色票當成自訂底色一併寫入，避免畫面跳色與同幀多鍵覆蓋
    const isFirstPresetDrag =
      toValue(theme) !== 'custom' && Object.keys(pendingPreviewPatch).length === 0;
    if (isFirstPresetDrag) {
      pendingPreviewPatch = { ...activeThemeValues.value, [key]: hex };
      onApplyLocalTheme({ theme: 'custom' });
    } else {
      pendingPreviewPatch = { ...pendingPreviewPatch, [key]: hex };
    }
    schedulePreviewPatch(isFirstPresetDrag ? { ...pendingPreviewPatch } : { [key]: hex });
    if (pendingOverridesSaveTimer !== undefined) clearTimeout(pendingOverridesSaveTimer);
    pendingOverridesSaveTimer = setTimeout(flushPendingColorSave, 250);
  };

  const handleThemeCustomColorInput = (key: ThemeCustomColorKey, event: Event) => {
    const value = (event.target as HTMLInputElement | null)?.value;
    if (!isValidHexColor(value)) return;
    queueThemeColorPreview(key, value.toLowerCase());
  };

  const handleThemeCustomColorChange = (key: ThemeCustomColorKey, event: Event) => {
    const value = (event.target as HTMLInputElement | null)?.value;
    if (!isValidHexColor(value)) return;
    pendingPreviewPatch = { ...pendingPreviewPatch, [key]: value.toLowerCase() };
    flushPendingColorSave();
  };

  const toggleThemeCustom = () => {
    themeCustomExpanded.value = !themeCustomExpanded.value;
  };

  const selectThemePreset = (themeId: ThemeId) => {
    flushPendingColorSave();
    clearHexTextDrafts();
    onApplyLocalTheme({ theme: themeId });
    if (themeId === 'custom') themeCustomExpanded.value = true;
    void onUpdatePreferences({ theme: themeId });
  };

  const resetActiveThemeOverrides = () => {
    clearPendingColorSave();
    clearHexTextDrafts();
    onApplyLocalTheme({ themeCustomOverrides: DEFAULT_THEME_OVERRIDES_JSON });
    void onUpdatePreferences({ themeCustomOverrides: DEFAULT_THEME_OVERRIDES_JSON });
  };

  const getThemeHexDisplayValue = (key: ThemeCustomColorKey): string =>
    hexTextDrafts[key] ?? (previewColors[key] ?? activeThemeValues.value[key]).toUpperCase();

  const handleThemeHexTextInput = (key: ThemeCustomColorKey, event: Event) => {
    const raw = (event.target as HTMLInputElement | null)?.value ?? '';
    hexTextDrafts[key] = raw.toUpperCase();
    const normalized = normalizeHexTextInput(raw);
    if (!normalized) return;
    queueThemeColorPreview(key, normalized);
  };

  const handleThemeHexTextBlur = (key: ThemeCustomColorKey) => {
    const draft = hexTextDrafts[key];
    delete hexTextDrafts[key];
    if (draft === undefined) return;
    const normalized = normalizeHexTextInput(draft);
    if (!normalized) return;
    pendingPreviewPatch = { ...pendingPreviewPatch, [key]: normalized };
    flushPendingColorSave();
  };

  const getThemeSwatchColors = (
    themeId: ThemeId,
  ): { background: string; primary: string } | null => {
    if (isPresetThemeId(themeId)) {
      const preset = THEME_PRESETS[themeId];
      return { background: preset.background, primary: preset.primary };
    }
    return null;
  };

  const copyActiveThemeJson = async () => {
    const payload = JSON.stringify(activeThemeValues.value, null, 2);
    try {
      await navigator.clipboard?.writeText?.(payload);
      if (disposed) return;
      themeJsonCopied.value = true;
      if (themeJsonCopiedTimer !== undefined) clearTimeout(themeJsonCopiedTimer);
      themeJsonCopiedTimer = setTimeout(() => {
        themeJsonCopied.value = false;
        themeJsonCopiedTimer = undefined;
      }, 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const importCustomThemeJson = async () => {
    const promptFn = (
      window as { poexdPrompt?: (msg: string, def?: string) => Promise<string | null> }
    ).poexdPrompt;
    const raw =
      typeof promptFn === 'function'
        ? await promptFn(t('settings.theme.custom.importPrompt'), '')
        : typeof window !== 'undefined' && typeof window.prompt === 'function'
          ? window.prompt(t('settings.theme.custom.importPrompt'), '')
          : null;
    if (disposed || !raw) return;
    const parsed = parseThemeImportJson(raw);
    if (!parsed) {
      const alertFn = (window as { poexdAlert?: (msg: string, title?: string) => Promise<void> })
        .poexdAlert;
      if (typeof alertFn === 'function') {
        await alertFn(
          t('settings.theme.custom.importInvalid'),
          t('settings.theme.custom.importJson'),
        );
      } else if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(t('settings.theme.custom.importInvalid'));
      }
      return;
    }
    if (disposed) return;
    clearPendingColorSave();
    clearHexTextDrafts();
    const serialized = serializeCustomThemeOverride(parsed);
    onApplyLocalTheme({ theme: 'custom', themeCustomOverrides: serialized });
    void onUpdatePreferences({ theme: 'custom', themeCustomOverrides: serialized });
  };

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      clearPendingColorSave();
      if (themeJsonCopiedTimer !== undefined) {
        clearTimeout(themeJsonCopiedTimer);
        themeJsonCopiedTimer = undefined;
      }
    });
  }

  return {
    previewColors: readonly(previewColors),
    themeCustomExpanded: readonly(themeCustomExpanded),
    themeJsonCopied: readonly(themeJsonCopied),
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
  };
}
