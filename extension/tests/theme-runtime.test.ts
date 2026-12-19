// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  THEME_IDS,
  PRESET_THEME_IDS,
  THEME_PRESETS,
  DEFAULT_THEME_ID,
  THEME_ATTRIBUTE,
  isValidThemeId,
  normalizeThemeId,
} from '@/lib/theme/theme-contract';
import { applyThemeToHost } from '@/lib/theme/theme-runtime';
import {
  GLOBAL_PREFERENCE_NAMES,
  getPreferenceStorageKey,
  isGlobalPreference,
} from '@/utils/preferences-contract';
import { createInMemoryPreferencesStorage, createPreferencesModule } from '@/utils/preferences';

describe('Theme Foundation — Formal Theme System (Modern-Dark, Caffeine & Catppuccin)', () => {
  // ---------------------------------------------------------------------------
  // 1. Theme Contract SSOT & Normalization
  // ---------------------------------------------------------------------------
  describe('1. Theme Contract SSOT & Normalization', () => {
    it('defines canonical THEME_IDS with all 12 built-in presets + custom and DEFAULT_THEME_ID as "ledger"', () => {
      expect(THEME_IDS).toEqual([
        'ledger',
        'modern-dark',
        'caffeine',
        'catppuccin',
        'graphite-hud',
        'nordic-slate',
        'tactical-olive',
        'roasted-cocoa',
        'slate-mist',
        'warm-parchment',
        'celadon-haze',
        'morandi-ash',
        'custom',
      ]);
      expect(DEFAULT_THEME_ID).toBe('ledger');
      expect(THEME_ATTRIBUTE).toBe('data-poexd-theme');
    });

    it('strictly validates ThemeId allowing only built-in presets and custom', () => {
      expect(isValidThemeId('modern-dark')).toBe(true);
      expect(isValidThemeId('ledger')).toBe(true);
      expect(isValidThemeId('caffeine')).toBe(true);
      expect(isValidThemeId('catppuccin')).toBe(true);
      expect(isValidThemeId('graphite-hud')).toBe(true);
      expect(isValidThemeId('slate-mist')).toBe(true);
      expect(isValidThemeId('nordic-slate')).toBe(true);
      expect(isValidThemeId('warm-parchment')).toBe(true);
      expect(isValidThemeId('tactical-olive')).toBe(true);
      expect(isValidThemeId('celadon-haze')).toBe(true);
      expect(isValidThemeId('roasted-cocoa')).toBe(true);
      expect(isValidThemeId('morandi-ash')).toBe(true);
      expect(isValidThemeId('custom')).toBe(true);
      expect(isValidThemeId('poexd-dark')).toBe(false);
      expect(isValidThemeId('official')).toBe(false);
      expect(isValidThemeId('light')).toBe(false);
      expect(isValidThemeId('dark')).toBe(false);
      expect(isValidThemeId('system')).toBe(false);
      expect(isValidThemeId('auto')).toBe(false);
      expect(isValidThemeId('unknown')).toBe(false);
      expect(isValidThemeId(123)).toBe(false);
      expect(isValidThemeId(null)).toBe(false);
      expect(isValidThemeId(undefined)).toBe(false);
    });

    it('normalizes valid and invalid theme values (including legacy "poexd-dark") to contract', () => {
      expect(normalizeThemeId('modern-dark')).toBe('modern-dark');
      expect(normalizeThemeId('caffeine')).toBe('caffeine');
      expect(normalizeThemeId('catppuccin')).toBe('catppuccin');
      expect(normalizeThemeId('poexd-dark')).toBe('ledger');
      expect(normalizeThemeId('official')).toBe('ledger');
      expect(normalizeThemeId('light')).toBe('ledger');
      expect(normalizeThemeId('dark')).toBe('ledger');
      expect(normalizeThemeId('system')).toBe('ledger');
      expect(normalizeThemeId('auto')).toBe('ledger');
      expect(normalizeThemeId('unknown')).toBe('ledger');
      expect(normalizeThemeId(undefined)).toBe('ledger');
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Preference Scope Contract (Global vs Versioned)
  // ---------------------------------------------------------------------------
  describe('2. Preference Scope Contract (Global vs Versioned)', () => {
    it('declares "theme" as a global preference and maps keys correctly', () => {
      expect(GLOBAL_PREFERENCE_NAMES).toContain('theme');
      expect(isGlobalPreference('theme')).toBe(true);
      expect(isGlobalPreference('sidebarWidth')).toBe(true);
      expect(isGlobalPreference('densityScale')).toBe(true);
      expect(isGlobalPreference('liveSearchMaxDisplayedResults')).toBe(false);
      expect(isGlobalPreference('enableTierHelper')).toBe(true);
      expect(isGlobalPreference('enableItemNormalizer')).toBe(false);

      // Global keys are unversioned
      expect(getPreferenceStorageKey('theme', 'poe1')).toBe('theme');
      expect(getPreferenceStorageKey('theme', 'poe2')).toBe('theme');
      expect(getPreferenceStorageKey('sidebarWidth', 'poe1')).toBe('sidebarWidth');
      expect(getPreferenceStorageKey('sidebarWidth', 'poe2')).toBe('sidebarWidth');
      expect(getPreferenceStorageKey('densityScale', 'poe1')).toBe('densityScale');

      // Versioned preferences keep their game-version suffix
      expect(getPreferenceStorageKey('liveSearchMaxDisplayedResults', 'poe1')).toBe(
        'liveSearchMaxDisplayedResults_poe1',
      );
      expect(getPreferenceStorageKey('liveSearchMaxDisplayedResults', 'poe2')).toBe(
        'liveSearchMaxDisplayedResults_poe2',
      );
    });

    it('returns { ok: true, changed: false } and performs no storage writes or listener notification on no-op theme update', async () => {
      const storage = createInMemoryPreferencesStorage({ theme: 'caffeine' });
      const setSpy = vi.spyOn(storage, 'set');
      const outcome = await createPreferencesModule('poe1', storage);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error(outcome.error.message);

      let notificationCount = 0;
      outcome.value.subscribe(() => {
        notificationCount++;
      });
      expect(notificationCount).toBe(1); // initial delivery on subscription

      const res = await outcome.value.update({ theme: outcome.value.read().theme });
      expect(res).toEqual({ ok: true, changed: false });
      expect(setSpy).not.toHaveBeenCalled();
      expect(notificationCount).toBe(1); // no extra delivery for no-op
    });

    it('returns { ok: true, changed: false } on no-op theme update even if storage key was not initially in storage', async () => {
      const storage = createInMemoryPreferencesStorage();
      const outcome = await createPreferencesModule('poe1', storage);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error(outcome.error.message);

      const setSpy = vi.spyOn(storage, 'set');
      const res = await outcome.value.update({ theme: 'ledger' });
      expect(res).toEqual({ ok: true, changed: false });
      expect(setSpy).not.toHaveBeenCalled();
      expect(storage.inspect().theme).toBeUndefined();
    });

    it('rejects invalid theme updates with code "invalid"', async () => {
      const storage = createInMemoryPreferencesStorage();
      const outcome = await createPreferencesModule('poe1', storage);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error(outcome.error.message);

      const updateResult = await outcome.value.update({
        theme: 'light' as any,
      });
      expect(updateResult).toEqual({
        ok: false,
        error: { code: 'invalid', message: 'Invalid Preference: theme' },
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Cross-Version Global Storage Ownership & Live Multi-Theme Propagation
  // ---------------------------------------------------------------------------
  describe('3. Cross-Version Global Storage Ownership & Live Multi-Theme Propagation', () => {
    it('shares global "theme" storage key across poe1 and poe2, propagates live updates, and preserves versioned isolation', async () => {
      const sharedStorage = createInMemoryPreferencesStorage({
        theme: 'caffeine',
        liveSearchMaxDisplayedResults_poe1: 200,
        liveSearchMaxDisplayedResults_poe2: 500,
      });

      const poe1Outcome = await createPreferencesModule('poe1', sharedStorage);
      const poe2Outcome = await createPreferencesModule('poe2', sharedStorage);
      expect(poe1Outcome.ok).toBe(true);
      expect(poe2Outcome.ok).toBe(true);
      if (!poe1Outcome.ok || !poe2Outcome.ok) throw new Error('Failed to load modules');

      const poe1 = poe1Outcome.value;
      const poe2 = poe2Outcome.value;

      // Initial read: both modules read initial shared theme
      expect(poe1.read().theme).toBe('caffeine');
      expect(poe2.read().theme).toBe('caffeine');

      // Setup subscriber on poe2 to test live propagation
      let poe2ReceivedTheme: string | undefined;
      poe2.subscribe((prefs) => {
        poe2ReceivedTheme = prefs.theme;
      });

      // Update theme via poe1 to 'catppuccin'
      const updateRes = await poe1.update({ theme: 'catppuccin' });
      expect(updateRes).toEqual({ ok: true, changed: true });

      // Verify poe1 read updated theme
      expect(poe1.read().theme).toBe('catppuccin');

      // Verify poe2 also received and reads updated theme (live propagation)
      expect(poe2.read().theme).toBe('catppuccin');
      expect(poe2ReceivedTheme).toBe('catppuccin');

      // Versioned preferences remain isolated per version
      expect(poe1.read().liveSearchMaxDisplayedResults).toBe(200);
      expect(poe2.read().liveSearchMaxDisplayedResults).toBe(500);

      // Updating versioned preference on poe1 only updates poe1's key in shared storage
      await poe1.update({ liveSearchMaxDisplayedResults: 50 });
      expect(poe1.read().liveSearchMaxDisplayedResults).toBe(50);
      expect(poe2.read().liveSearchMaxDisplayedResults).toBe(500);

      const inspectData = sharedStorage.inspect();
      expect(inspectData.liveSearchMaxDisplayedResults_poe1).toBe(50);
      expect(inspectData.liveSearchMaxDisplayedResults_poe2).toBe(500);
      expect(inspectData.theme).toBe('catppuccin');
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Runtime Ownership & Shadow Host Application
  // ---------------------------------------------------------------------------
  describe('4. Runtime Ownership & Shadow Host Application', () => {
    it('sets data-poexd-theme on shadowHost for modern-dark, caffeine, and catppuccin without polluting document.body or html', () => {
      const shadowHost = document.createElement('div');
      shadowHost.id = 'poexd-shadow-host';

      applyThemeToHost(shadowHost, 'modern-dark');
      expect(shadowHost.getAttribute(THEME_ATTRIBUTE)).toBe('modern-dark');
      expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBeNull();
      expect(document.body.getAttribute(THEME_ATTRIBUTE)).toBeNull();

      applyThemeToHost(shadowHost, 'caffeine');
      expect(shadowHost.getAttribute(THEME_ATTRIBUTE)).toBe('caffeine');
      expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBeNull();
      expect(document.body.getAttribute(THEME_ATTRIBUTE)).toBeNull();

      applyThemeToHost(shadowHost, 'catppuccin');
      expect(shadowHost.getAttribute(THEME_ATTRIBUTE)).toBe('catppuccin');
      expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBeNull();
      expect(document.body.getAttribute(THEME_ATTRIBUTE)).toBeNull();
    });

    it('safely handles null or undefined host element', () => {
      expect(() => applyThemeToHost(null, 'modern-dark')).not.toThrow();
      expect(() => applyThemeToHost(undefined, 'catppuccin')).not.toThrow();
    });

    it('falls back to DEFAULT_THEME_ID when applying invalid theme to host', () => {
      const shadowHost = document.createElement('div');
      applyThemeToHost(shadowHost, 'invalid-theme');
      expect(shadowHost.getAttribute(THEME_ATTRIBUTE)).toBe(DEFAULT_THEME_ID);
      expect(shadowHost.getAttribute(THEME_ATTRIBUTE)).toBe('ledger');
    });
  });

  // ---------------------------------------------------------------------------
  // 5. CSS Host Selector & Architecture Contract
  // ---------------------------------------------------------------------------
  describe('5. CSS Host Selector & Architecture Contract', () => {
    const mainCssSource = readFileSync(path.resolve(__dirname, '../assets/main.css'), 'utf-8');

    it('declares :host([data-poexd-theme="modern-dark"]) with color-scheme: dark', () => {
      expect(mainCssSource).toMatch(
        /:host\(\[data-poexd-theme=['"]modern-dark['"]\]\)(?:,\s*\[data-poexd-theme=['"]modern-dark['"]\])?\s*\{\s*color-scheme:\s*dark;\s*\}/,
      );
    });

    it('declares :host([data-poexd-theme="caffeine"]) and keeps its core colors synced with THEME_PRESETS', () => {
      const caffeineBlockMatch = mainCssSource.match(
        /:host\(\[data-poexd-theme=['"]caffeine['"]\]\)(?:,\s*\[data-poexd-theme=['"]caffeine['"]\])?\s*\{([^}]+)\}/,
      );
      expect(caffeineBlockMatch).not.toBeNull();
      const block = caffeineBlockMatch![1];
      expect(block).toContain(`--background: ${THEME_PRESETS.caffeine.background};`);
      expect(block).toContain(`--primary: ${THEME_PRESETS.caffeine.primary};`);
    });

    it('declares :host([data-poexd-theme="catppuccin"]) and keeps its core colors synced with THEME_PRESETS', () => {
      const catppuccinBlockMatch = mainCssSource.match(
        /:host\(\[data-poexd-theme=['"]catppuccin['"]\]\)(?:,\s*\[data-poexd-theme=['"]catppuccin['"]\])?\s*\{([^}]+)\}/,
      );
      expect(catppuccinBlockMatch).not.toBeNull();
      const block = catppuccinBlockMatch![1];
      expect(block).toContain(`--background: ${THEME_PRESETS.catppuccin.background};`);
      expect(block).toContain(`--foreground: ${THEME_PRESETS.catppuccin.foreground};`);
      expect(block).toContain(`--primary: ${THEME_PRESETS.catppuccin.primary};`);
      expect(block).toContain(`--destructive: ${THEME_PRESETS.catppuccin.destructive};`);
    });

    it('keeps all 12 built-in preset core colors in main.css synced 1:1 with THEME_PRESETS', () => {
      for (const presetId of PRESET_THEME_IDS) {
        const preset = THEME_PRESETS[presetId];
        const blockMatch =
          presetId === 'modern-dark'
            ? mainCssSource.match(/:root,\s*:host\s*\{([^}]+)\}/)
            : mainCssSource.match(
                new RegExp(
                  `:host\\(\\[data-poexd-theme=['"]${presetId}['"]\\]\\)(?:,\\s*\\[data-poexd-theme=['"]${presetId}['"]\\])?\\s*\\{([^}]+)\\}`,
                ),
              );
        expect(blockMatch, `Missing CSS block for ${presetId}`).not.toBeNull();
        const block = blockMatch![1];
        expect(block).toContain(`--background: ${preset.background};`);
        expect(block).toContain(`--foreground: ${preset.foreground};`);
        expect(block).toContain(`--primary: ${preset.primary};`);
        expect(block).toContain(`--destructive: ${preset.destructive};`);
      }
    });

    it('defines canonical baseline in :root, :host matching modern-dark contract', () => {
      expect(mainCssSource).toContain(`--background: ${THEME_PRESETS['modern-dark'].background};`);
      expect(mainCssSource).toContain(`--foreground: ${THEME_PRESETS['modern-dark'].foreground};`);
      expect(mainCssSource).toContain('--radius: 0.25rem;');
    });

    it('strictly forbids legacy poexd-dark, system, or auto theme selectors', () => {
      expect(mainCssSource).not.toContain("data-poexd-theme='poexd-dark'");
      expect(mainCssSource).not.toContain('data-poexd-theme="poexd-dark"');
      expect(mainCssSource).not.toContain("data-poexd-theme='system'");
      expect(mainCssSource).not.toContain('data-poexd-theme="system"');
      expect(mainCssSource).not.toContain("data-poexd-theme='auto'");
      expect(mainCssSource).not.toContain('data-poexd-theme="auto"');
    });
  });
});
