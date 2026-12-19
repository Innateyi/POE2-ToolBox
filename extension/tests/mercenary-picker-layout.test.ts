// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MercenaryPickerHost from '@/components/injected/mercenary/MercenaryPickerHost.vue';
import { createMercenaryCatalog, type MercenaryDataFile } from '@/utils/mercenary-data';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { flushPromises, mountVue } from './helpers/vue-test';

const mockCatalogData: MercenaryDataFile = {
  patch: '3.29.0',
  builds: [
    {
      tradeType: 'WarrantA',
      infamous: false,
      core: [0],
      main: [1],
      mainCount: 1,
      utility: [],
      utilityCount: 0,
    },
  ],
  skills: [
    { tradeId: 'mercenary.skill_1', slots: 'low', supports: [0] },
    { tradeId: 'mercenary.skill_2', slots: 'high', supports: [0, 1] },
  ],
  supports: [
    { tradeId: 'mercenary.support_10', tier: 1, family: 'Chain' },
    { tradeId: 'mercenary.support_12', tier: 3, family: 'Chain' },
  ],
};

const mockCatalog = createMercenaryCatalog(mockCatalogData, {
  patch: '3.29.0',
  builds: ['Kineticist'],
  skills: ['Flame Dash', 'Barrage'],
  supports: ['Lesser Chain', 'Greater Chain'],
});

vi.mock('@/utils/mercenary-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/mercenary-data')>();
  return {
    ...actual,
    getMercenaryCatalog: vi.fn(async () => mockCatalog),
  };
});

vi.mock('@/entrypoints/content/logic/criteria-overlay-manager', () => ({
  useCriteriaOverlayManager: () => ({
    readFormSnapshot: vi.fn(async () => ({
      name: null,
      type: 'WarrantA',
      disc: 'mercenary_warrant',
      term: null,
      stats: [{ type: 'mercenary', value: { min: 1 }, filters: [{ id: 'mercenary.skill_1' }] }],
    })),
    replaceStatGroup: vi.fn(async () => true),
    overlay: vi.fn(async () => true),
    updateStatGroup: vi.fn(async () => true),
  }),
}));

describe('傭兵技能選擇器版面比照詞綴選擇器', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  async function mountAndOpenPicker() {
    const mounted = mountVue(MercenaryPickerHost, { shadowPortal: true });
    dispatchPoeEvent('poexd-open-mercenary-picker', { groupIndex: 0 });
    await vi.waitFor(() => {
      expect(
        mounted.portalRoot!.querySelector('[data-test="mercenary-skill-list"]'),
      ).not.toBeNull();
    });
    await flushPromises();
    return mounted.portalRoot!;
  }

  it('以 inset 尺寸、固定標題列與雙欄各自捲動掛載，不使用 vh 寫死高度', async () => {
    const portalRoot = await mountAndOpenPicker();

    const dialog = portalRoot.querySelector<HTMLElement>('[data-test="mercenary-picker"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.className).toContain('inset-x-[5vw]');
    expect(dialog.className).toContain('inset-y-[5vh]');
    expect(dialog.className).toContain('p-0');
    expect(dialog.className).not.toContain('-translate-x-1/2');
    expect(dialog.className).not.toContain('zoom-in-95');

    const header = portalRoot.querySelector<HTMLElement>('[data-test="mercenary-header"]')!;
    expect(header.className).toContain('h-[var(--pxd-sidebar-affix-dialog-header-height)]');
    expect(header.className).toContain('border-b');

    const title = header.querySelector<HTMLElement>('[data-slot="dialog-title"]')!;
    expect(title.className).toContain('text-[length:var(--pxd-font-body)]');
    expect(title.className).toContain('font-bold');

    const body = portalRoot.querySelector<HTMLElement>('[data-test="mercenary-body"]')!;
    const footer = portalRoot.querySelector<HTMLElement>('[data-test="mercenary-footer"]')!;
    const skillList = portalRoot.querySelector<HTMLElement>('[data-test="mercenary-skill-list"]')!;
    const familyList = portalRoot.querySelector<HTMLElement>(
      '[data-test="mercenary-family-list"]',
    )!;
    expect(body).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(skillList.className).toContain('overflow-y-auto');
    expect(familyList.className).toContain('overflow-y-auto');
    for (const el of [body, skillList, familyList]) {
      expect(el.className).not.toMatch(/max-h-\[\d+vh\]/);
    }
  });

  it('渲染出的技能與輔助列使用本文字級', async () => {
    const portalRoot = await mountAndOpenPicker();

    const skillButton = portalRoot.querySelector<HTMLButtonElement>(
      '[data-skill-trade-id="mercenary.skill_1"] button',
    )!;
    expect(skillButton).not.toBeNull();
    expect(skillButton.className).toContain('text-[length:var(--pxd-font-body)]');
    expect(skillButton.className).toContain('leading-[1.25]');

    const familyLabel = portalRoot.querySelector<HTMLElement>(
      '[data-family="Chain"] span.truncate',
    )!;
    expect(familyLabel).not.toBeNull();
    expect(familyLabel.className).toContain('text-[length:var(--pxd-font-body)]');
    expect(familyLabel.className).toContain('leading-[1.25]');
  });

  it('設計 token 靜態護欄：模板不寫死像素尺寸，Build 下拉使用語意寬度 token', () => {
    const files = [
      'components/injected/mercenary/MercenaryPickerHost.vue',
      'components/injected/mercenary/MercenarySupportPanel.vue',
      'components/injected/mercenary/MercenaryBuildCombobox.vue',
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const template = source.slice(source.indexOf('<template>'));
      expect(template).not.toMatch(/(?:^|[\s"'])(?:w|h|min-w|max-w|size)-\[\d+px\]/m);
    }
    const comboboxSource = readFileSync(files[2], 'utf8');
    expect(comboboxSource).toContain('w-[var(--pxd-mercenary-build-width)]');
  });
});
