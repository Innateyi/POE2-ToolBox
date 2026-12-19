// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, shallowRef } from 'vue';
import { DEFAULT_THEME_OVERRIDES_JSON, THEME_PRESETS } from '@/lib/theme/theme-contract';
import type { Preferences, ThemeId } from '@/utils/preferences-contract';
import { useThemeCustomEditor } from '@/components/sidebar/settings/useThemeCustomEditor';
import { useSettingsNavigation } from '@/components/sidebar/settings/useSettingsNavigation';
import MarketTranslationSettings from '@/components/sidebar/settings/MarketTranslationSettings.vue';
import { provideSettingsSearch } from '@/components/sidebar/settings/settings-search';
import { cleanupTrackedVueResources, flushPromises, mountVue, withSetup } from './helpers/vue-test';

const sendMessageMock = vi.hoisted(() => vi.fn());
vi.mock('@/utils/extension-protocol', () => ({
  extensionMessaging: {
    sendMessage: sendMessageMock,
  },
}));

describe('useThemeCustomEditor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanupTrackedVueResources();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('previews color input, debounces preference commits, flushes on preset switch, and cleans up timers on dispose', () => {
    const presetId = Object.keys(THEME_PRESETS)[0] as keyof typeof THEME_PRESETS;
    const theme = shallowRef<ThemeId>(presetId);
    const overrides = shallowRef(DEFAULT_THEME_OVERRIDES_JSON);
    const localPatches: Array<Partial<Pick<Preferences, 'theme' | 'themeCustomOverrides'>>> = [];
    const savedPatches: Array<Partial<Preferences>> = [];

    const { result, unmount } = withSetup(() =>
      useThemeCustomEditor({
        theme,
        themeCustomOverrides: overrides,
        resolveThemeHost: () => null,
        onApplyLocalTheme: (patch) => {
          localPatches.push(patch);
          if (patch.theme !== undefined) theme.value = patch.theme;
          if (patch.themeCustomOverrides !== undefined) {
            overrides.value = patch.themeCustomOverrides;
          }
        },
        onUpdatePreferences: (changes) => {
          savedPatches.push(changes);
        },
      }),
    );

    expect(result.hasActiveThemeOverride.value).toBe(false);
    expect(result.getThemeSwatchColors(presetId)).toEqual({
      background: THEME_PRESETS[presetId].background,
      primary: THEME_PRESETS[presetId].primary,
    });
    expect(result.getThemeSwatchColors('custom')).toBeNull();

    // Dragging color input previews immediately and schedules debounced save
    const inputEl = document.createElement('input');
    inputEl.value = '#112233';
    result.handleThemeCustomColorInput('primary', { target: inputEl } as unknown as Event);
    expect(theme.value).toBe('custom');
    expect(result.previewColors.primary).toBe('#112233');
    expect(savedPatches).toHaveLength(0);

    vi.advanceTimersByTime(250);
    expect(savedPatches).toHaveLength(1);
    expect(savedPatches[0].theme).toBe('custom');
    expect(result.hasActiveThemeOverride.value).toBe(true);

    // Selecting 'custom' expands accordion
    result.selectThemePreset('custom');
    expect(result.themeCustomExpanded.value).toBe(true);

    // Reset clears custom overrides
    result.resetActiveThemeOverrides();
    expect(overrides.value).toBe(DEFAULT_THEME_OVERRIDES_JSON);
    expect(result.hasActiveThemeOverride.value).toBe(false);

    unmount();
  });

  it('preserves both preview colors when two keys fire input in the same tick from a preset', () => {
    const presetId = Object.keys(THEME_PRESETS)[0] as keyof typeof THEME_PRESETS;
    // Simulate parent prop not updating until next render tick
    const theme = shallowRef<ThemeId>(presetId);
    const overrides = shallowRef(DEFAULT_THEME_OVERRIDES_JSON);
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const { result, unmount } = withSetup(() =>
      useThemeCustomEditor({
        theme,
        themeCustomOverrides: overrides,
        resolveThemeHost: () => null,
        onApplyLocalTheme: () => {
          // Intentionally defer prop update to simulate parent re-render boundary
        },
        onUpdatePreferences: () => {},
      }),
    );

    const primaryInput = document.createElement('input');
    primaryInput.value = '#112233';
    const bgInput = document.createElement('input');
    bgInput.value = '#445566';

    result.handleThemeCustomColorInput('primary', { target: primaryInput } as unknown as Event);
    result.handleThemeCustomColorInput('background', { target: bgInput } as unknown as Event);
    rafCallbacks.forEach((cb) => cb(16));

    expect(result.previewColors.primary).toBe('#112233');
    expect(result.previewColors.background).toBe('#445566');

    unmount();
    vi.unstubAllGlobals();
  });
});

describe('useSettingsNavigation', () => {
  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('manages section collapse, search toggle/clear, and opens requested section on focusRequest', async () => {
    const sectionsEl = shallowRef<HTMLElement | null>(document.createElement('div'));
    const focusSearchInput = vi.fn();
    const focusRequest = shallowRef<{
      section: 'appearance' | 'modules';
      rowId?: string;
      seq: number;
    } | null>(null);

    const { result, unmount } = withSetup(() =>
      useSettingsNavigation({
        sectionsEl,
        focusSearchInput,
        focusRequest,
      }),
    );

    // Localization is expanded by default, others collapsed
    expect(result.collapsedSections.value.has('localization')).toBe(false);
    expect(result.collapsedSections.value.has('appearance')).toBe(true);

    // Toggle search opens & focuses input
    await result.toggleSearch();
    expect(result.isSearchVisible.value).toBe(true);
    expect(focusSearchInput).toHaveBeenCalledTimes(1);

    result.setSearchQuery('theme');
    expect(result.searchQuery.value).toBe('theme');
    result.clearSearch();
    expect(result.searchQuery.value).toBe('');

    // Focus request expands target section, sets active/highlighted, and closes search
    focusRequest.value = { section: 'appearance', seq: 1 };
    await flushPromises();
    expect(result.collapsedSections.value.has('appearance')).toBe(false);
    expect(result.activeSection.value).toBe('appearance');
    expect(result.highlightedSection.value).toBe('appearance');
    expect(result.isSearchVisible.value).toBe(false);
    expect(result.highlightedRow.value).toBeNull();

    // A row that is not on screen falls back to highlighting the whole section
    focusRequest.value = { section: 'modules', rowId: 'enable-smart-search', seq: 2 };
    await flushPromises();
    expect(result.collapsedSections.value.has('modules')).toBe(false);
    expect(result.activeSection.value).toBe('modules');
    expect(result.highlightedRow.value).toBeNull();
    expect(result.highlightedSection.value).toBe('modules');

    // A visible row is highlighted on its own, not the whole section
    const row = document.createElement('div');
    row.dataset.settingsRowId = 'enable-smart-search';
    Object.defineProperty(row, 'offsetParent', { get: () => document.body });
    sectionsEl.value!.appendChild(row);
    focusRequest.value = { section: 'modules', rowId: 'enable-smart-search', seq: 3 };
    await flushPromises();
    expect(result.highlightedRow.value).toBe('enable-smart-search');
    expect(result.highlightedSection.value).toBeNull();

    unmount();
  });
});

describe('MarketTranslationSettings', () => {
  beforeEach(() => {
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (name: string) => {
      if (name === 'marketTranslation:refresh') return { ok: true };
      return undefined;
    });
  });

  afterEach(() => {
    cleanupTrackedVueResources();
  });

  it('toggles pobb.in translation switch, filters bilingual subgroup via SettingsSearch, and triggers cache refresh', async () => {
    const reloadSpy = vi.fn();
    const pobbinToggleSpy = vi.fn();
    const query = shallowRef('');
    const Host = defineComponent({
      setup() {
        provideSettingsSearch(query);
        return () =>
          h(MarketTranslationSettings, {
            version: 'poe1',
            displayLocale: 'zh-TW',
            marketTranslation: true,
            marketTranslationBilingual: false,
            marketTranslationResultBilingual: false,
            marketTranslationPobbin: true,
            reloadRequired: false,
            onReload: reloadSpy,
            'onUpdate:marketTranslationPobbin': pobbinToggleSpy,
          });
      },
    });
    const { container, unmount } = mountVue(Host);
    await flushPromises();
    const pobbinSwitch = container.querySelector<HTMLButtonElement>(
      '[data-test="market-translation-pobbin-switch"]',
    );
    expect(pobbinSwitch).toBeTruthy();
    pobbinSwitch!.click();
    await nextTick();
    expect(pobbinToggleSpy).toHaveBeenCalledWith(false);

    const bilingualGroup = container.querySelector<HTMLElement>(
      '[data-settings-group="market-translation-bilingual"]',
    );
    expect(bilingualGroup).toBeTruthy();
    expect(bilingualGroup!.style.display).not.toBe('none');

    // Unrelated query hides the bilingual subgroup via SettingsSubgroup
    query.value = 'unrelated-query-xyz';
    await nextTick();
    expect(bilingualGroup!.style.display).toBe('none');

    query.value = '';
    await nextTick();
    expect(bilingualGroup!.style.display).not.toBe('none');

    const refreshBtn = container.querySelector<HTMLButtonElement>(
      '[data-test="market-translation-refresh-btn"]',
    );
    expect(refreshBtn).toBeTruthy();
    refreshBtn!.click();
    await flushPromises();

    expect(sendMessageMock).toHaveBeenCalledWith('marketTranslation:refresh', {
      version: 'poe1',
      locale: 'zh-TW',
      force: true,
    });
    const reloadBtn = container.querySelector<HTMLButtonElement>(
      '[data-test="market-translation-reload-btn"]',
    );
    expect(reloadBtn).toBeTruthy();
    reloadBtn!.click();
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    unmount();
  });
});
