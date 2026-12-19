// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { makeDomRect, stubImmediateResizeObserver } from './helpers/fake-resize-observer';
import { createApp, defineComponent, h, nextTick } from 'vue';
import { provideStubFilterAffixListContext } from './helpers/context-stubs';
import ModItem from '@/components/sidebar/ModItem.vue';
import type { ModGroup } from '@/components/sidebar/types';

const modItemSource = readFileSync('components/sidebar/ModItem.vue', 'utf8');
const filterPaneSource = readFileSync('components/sidebar/FilterPane.vue', 'utf8');

const sampleMod: ModGroup = {
  id: 'mod_life_normal',
  officialId: 'explicit.stat_life',
  key: 'maximum_life',
  displayKey: '最大生命',
  displayTemplate: '+# 最大生命',
  details: 'Lv.1\nLv.2',
  generation_type: '1',
  affinities: ['normal'],
  tiers: [
    {
      level: '1',
      id: 'tier_1',
      key: 'maximum_life_t1',
      displayKey: '+10 最大生命',
      displayTemplate: '+10 最大生命',
      values: [['10']],
      types: ['body-armour'],
      generation_type: '1',
      affinities: ['normal'],
    },
    {
      level: '2',
      id: 'tier_2',
      key: 'maximum_life_t2',
      displayKey: '+20 最大生命',
      displayTemplate: '+20 最大生命',
      values: [['20']],
      types: ['body-armour'],
      generation_type: '1',
      affinities: ['normal'],
    },
  ],
};

describe('ModItem Controls (Static Contracts)', () => {
  it('eliminates legacy checkbox and add-button classes from ModItem.vue template and style', () => {
    expect(modItemSource).not.toContain('<input type="checkbox"');
    expect(modItemSource).not.toContain('class="poe-checkbox"');
    expect(modItemSource).not.toContain('class="poe-btn-add"');
    expect(modItemSource).not.toContain('class="poe-btn-add-tier"');
    expect(modItemSource).not.toContain('.poe-checkbox');
    expect(modItemSource).not.toContain('.poe-btn-add {');
    expect(modItemSource).not.toContain('.poe-btn-add:hover');
    expect(modItemSource).not.toContain('.poe-btn-add-tier {');
    expect(modItemSource).not.toContain('.poe-btn-add-tier:hover');
    expect(modItemSource).not.toContain('.left-checkbox-trigger');
  });

  it('eliminates duplicate legacy ModItem control classes from FilterPane.vue scoped style', () => {
    expect(filterPaneSource).not.toContain('.poe-checkbox');
    expect(filterPaneSource).not.toContain('.poe-btn-add {');
    expect(filterPaneSource).not.toContain('.poe-btn-add:hover');
    expect(filterPaneSource).not.toContain('.poe-btn-add-tier {');
    expect(filterPaneSource).not.toContain('.poe-btn-add-tier:hover');
    expect(filterPaneSource).not.toContain('.left-checkbox-trigger');
    expect(filterPaneSource).not.toContain('.poe-btn-batch {');
  });

  it('preserves ModItem spacing contracts across FilterAffixSection cluster and standalone render paths', () => {
    const affixSectionSource = readFileSync('components/sidebar/FilterAffixSection.vue', 'utf8');
    expect(filterPaneSource).not.toContain('.mod-item-container {');
    expect(affixSectionSource).not.toContain('.mod-item-container {');
    const modItemMatches = affixSectionSource.match(/<ModItem[\s\S]*?\/>/g);
    expect(modItemMatches).toBeTruthy();
    expect(modItemMatches!.length).toBe(2);
    expect(
      modItemMatches!.some((chunk) => chunk.includes('class="[&:last-child]:border-b-0"')),
    ).toBe(true);
    expect(modItemMatches!.some((chunk) => chunk.includes('class="mb-[2px]"'))).toBe(true);
  });

  it('uses shadcn Checkbox and Button with Lucide ArrowRight in ModItem.vue', () => {
    expect(modItemSource).toContain("import { Checkbox } from '@/components/ui/checkbox'");
    expect(modItemSource).toContain("import { Button } from '@/components/ui/button'");
    expect(modItemSource).toMatch(/import \{[^}]*\bArrowRight\b[^}]*\} from '@lucide\/vue'/);
    expect(modItemSource).toContain('<Checkbox');
    expect(modItemSource).toContain('<Button');
    expect(modItemSource).toContain('<ArrowRight');
  });

  it('strictly satisfies Phase 2E ZERO Gate contracts in ModItem.vue', () => {
    expect(modItemSource).not.toContain('--poexd-font-size-scale');
    expect(modItemSource).not.toContain('--poexd-density-scale');
    expect(modItemSource).not.toContain('h-auto');
    expect(modItemSource).not.toContain('size-[calc(');
    expect(modItemSource).not.toContain('text-[calc(');
    expect(modItemSource).not.toMatch(/font-size:\s*calc\(/);
    expect(modItemSource).not.toContain('mr-1.5');
    expect(modItemSource).not.toContain('ml-1.5');
  });

  it('ensures .mod-row is a pure layout container without click bindings and delegates selection to .mod-select-zone', () => {
    const modRowOpeningTagMatch = modItemSource.match(
      /<([a-zA-Z0-9_-]+)[^>]*class="[^"]*mod-row[^"]*"[^>]*>/s,
    );
    expect(modRowOpeningTagMatch).not.toBeNull();
    expect(modRowOpeningTagMatch![0]).not.toMatch(/@click|v-on:click/);

    const selectZoneMatch = modItemSource.match(
      /<([a-zA-Z0-9_-]+)[^>]*class="[^"]*mod-select-zone[^"]*"[^>]*>/s,
    );
    expect(selectZoneMatch).not.toBeNull();
    expect(selectZoneMatch![0]).toMatch(/@click|v-on:click/);

    const tierRowOpeningTagMatch = modItemSource.match(
      /<([a-zA-Z0-9_-]+)[^>]*class="[^"]*tier-row[^"]*"[^>]*>/s,
    );
    expect(tierRowOpeningTagMatch).not.toBeNull();
    expect(tierRowOpeningTagMatch![0]).toMatch(/@click|v-on:click/);
  });
});

describe('ModItem Controls (Unit Runtime Contracts)', () => {
  let host: HTMLElement;
  let app: ReturnType<typeof createApp>;

  afterEach(() => {
    if (app) app.unmount();
    if (host && host.parentNode) host.parentNode.removeChild(host);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const mountModItem = async (props: Record<string, any> = {}) => {
    host = document.createElement('div');
    document.body.appendChild(host);

    const emitted: Record<string, any[][]> = {
      'toggle-select': [],
      'toggle-expand': [],
      'toggle-tier-select': [],
      'add-filter': [],
      'add-tier-filter': [],
    };
    const record =
      (name: string) =>
      (...args: any[]) =>
        emitted[name].push(args);
    const {
      mod = sampleMod,
      affinity = 'normal',
      isExpanded = false,
      isSelected = false,
      demoHighlighted = false,
      mutexConflictLabels,
      ...ctxProps
    } = props;

    app = createApp(
      defineComponent({
        setup() {
          provideStubFilterAffixListContext({
            ...ctxProps,
            toggleSelect: record('toggle-select'),
            toggleExpand: record('toggle-expand'),
            toggleTierSelect: record('toggle-tier-select'),
            addFilter: record('add-filter'),
            addTierFilter: record('add-tier-filter'),
          });
          return () =>
            h(ModItem, {
              mod,
              affinity,
              isExpanded,
              isSelected,
              demoHighlighted,
              mutexConflictLabels,
            });
        },
      }),
    );
    app.mount(host);
    await nextTick();

    return { host, emitted };
  };

  it('A. renders main Checkbox unchecked when isSelected=false', async () => {
    const { host } = await mountModItem({ isSelected: false });
    const checkbox = host.querySelector('.mod-row [data-slot="checkbox"]');
    expect(checkbox).toBeTruthy();
    expect(checkbox?.getAttribute('data-state')).toBe('unchecked');
  });

  it('B. renders main Checkbox checked with indicator when isSelected=true', async () => {
    const { host } = await mountModItem({ isSelected: true });
    const checkbox = host.querySelector('.mod-row [data-slot="checkbox"]');
    expect(checkbox).toBeTruthy();
    expect(checkbox?.getAttribute('data-state')).toBe('checked');
    const indicator = checkbox?.querySelector('[data-slot="checkbox-indicator"]');
    expect(indicator).toBeTruthy();
  });

  it('C. dispatches toggle-select EXACTLY ONCE on visual checkbox click without toggle-expand', async () => {
    const { host, emitted } = await mountModItem({ isSelected: false });
    const checkbox = host.querySelector('.mod-row [data-slot="checkbox"]') as HTMLButtonElement;

    checkbox.click();
    await nextTick();

    expect(emitted['toggle-select'].length).toBe(1);
    expect(emitted['toggle-select'][0]).toEqual([sampleMod, 'normal']);
    expect(emitted['toggle-expand'].length).toBe(0);
  });

  it('D. renders Checkbox inside .mod-select-zone without outer label hit-area wrapper', async () => {
    const { host, emitted } = await mountModItem({ isSelected: false });
    const label = host.querySelector('.mod-row label');
    expect(label).toBeNull();

    const checkbox = host.querySelector(
      '.mod-select-zone [data-slot="checkbox"]',
    ) as HTMLButtonElement;
    expect(checkbox).toBeTruthy();
    expect(checkbox.getAttribute('aria-label')).toBe('選取此詞綴');

    checkbox.click();
    await nextTick();

    expect(emitted['toggle-select'].length).toBe(1);
    expect(emitted['toggle-select'][0]).toEqual([sampleMod, 'normal']);
    expect(emitted['toggle-expand'].length).toBe(0);
  });

  it('C2. dispatches toggle-select EXACTLY ONCE on .mod-select-zone click without toggle-expand', async () => {
    const { host, emitted } = await mountModItem({ isSelected: false });
    const selectZone = host.querySelector('.mod-select-zone') as HTMLElement;
    expect(selectZone).toBeTruthy();

    selectZone.click();
    await nextTick();

    expect(emitted['toggle-select'].length).toBe(1);
    expect(emitted['toggle-select'][0]).toEqual([sampleMod, 'normal']);
    expect(emitted['toggle-expand'].length).toBe(0);
  });

  it('C3. ensures .mod-row layout container does not dispatch toggle-select directly', async () => {
    const { host, emitted } = await mountModItem({ isSelected: false });
    const modRow = host.querySelector('.mod-row') as HTMLElement;
    expect(modRow).toBeTruthy();

    modRow.click();
    await nextTick();

    expect(emitted['toggle-select'].length).toBe(0);
    expect(emitted['toggle-expand'].length).toBe(0);
  });

  it('E1. renders mod-name-section as native composite button with toggle-expand action semantics', async () => {
    const { host } = await mountModItem({ isExpanded: false });
    const nameBtn = host.querySelector('.mod-name-section') as HTMLButtonElement;
    expect(nameBtn).toBeTruthy();
    expect(nameBtn.tagName).toBe('BUTTON');
    expect(nameBtn.getAttribute('type')).toBe('button');
    expect(nameBtn.classList.contains('mod-content-action')).toBe(true);
    expect(nameBtn.getAttribute('data-mod-action')).toBe('toggle-expand');
    expect(nameBtn.getAttribute('aria-expanded')).toBe('false');

    if (app) app.unmount();

    const { host: hostExpanded } = await mountModItem({ isExpanded: true });
    const nameBtnExpanded = hostExpanded.querySelector('.mod-name-section') as HTMLButtonElement;
    expect(nameBtnExpanded.getAttribute('aria-expanded')).toBe('true');
  });

  it('E. dispatches toggle-expand on composite title action, text, or chevron click without toggle-select', async () => {
    const { host, emitted } = await mountModItem({ isSelected: false });

    // 1. Click text inside title action
    const modName = host.querySelector('.mod-name') as HTMLElement;
    modName.click();
    await nextTick();

    expect(emitted['toggle-expand'].length).toBe(1);
    expect(emitted['toggle-expand'][0]).toEqual([sampleMod.id]);
    expect(emitted['toggle-select'].length).toBe(0);

    // 2. Click chevron indicator inside title action
    const chevron = host.querySelector('.expand-arrow') as HTMLElement;
    chevron.click();
    await nextTick();

    expect(emitted['toggle-expand'].length).toBe(2);
    expect(emitted['toggle-expand'][0]).toEqual([sampleMod.id]);
    expect(emitted['toggle-select'].length).toBe(0);

    // 3. Click title button container / padding itself
    const titleBtn = host.querySelector('.mod-name-section') as HTMLElement;
    titleBtn.click();
    await nextTick();

    expect(emitted['toggle-expand'].length).toBe(3);
    expect(emitted['toggle-select'].length).toBe(0);
  });

  it('F. dispatches add-filter EXACTLY ONCE on main add button click without expand or select', async () => {
    const { host, emitted } = await mountModItem();
    const addBtn = host.querySelector(
      '.mod-row button[title="立即加入此屬性"]',
    ) as HTMLButtonElement;
    expect(addBtn).toBeTruthy();
    expect(addBtn.getAttribute('data-slot')).toBe('button');
    expect(addBtn.getAttribute('aria-label')).toBe('立即加入此屬性');
    expect(addBtn.className).toContain('mod-add-now');
    expect(addBtn.querySelector('svg')).toBeTruthy();

    addBtn.click();
    await nextTick();

    expect(emitted['add-filter'].length).toBe(1);
    expect(emitted['add-filter'][0]).toEqual([sampleMod, 'normal']);
    expect(emitted['toggle-expand'].length).toBe(0);
    expect(emitted['toggle-select'].length).toBe(0);
  });

  it('G. renders tiers list only when isExpanded=true', async () => {
    const { host: hostCollapsed } = await mountModItem({ isExpanded: false });
    expect(hostCollapsed.querySelector('.mod-tiers-list')).toBeNull();

    if (app) app.unmount();

    const { host: hostExpanded } = await mountModItem({ isExpanded: true });
    const tiersList = hostExpanded.querySelector('.mod-tiers-list');
    expect(tiersList).toBeTruthy();
    expect(tiersList?.querySelectorAll('.tier-row').length).toBe(2);
  });

  it('H. sets tier checkbox data-state based on isTierSelected(idx)', async () => {
    const { host } = await mountModItem({
      isExpanded: true,
      isTierSelected: (idx: number) => idx === 1,
    });

    const tierCheckboxes = host.querySelectorAll('.tier-row [data-slot="checkbox"]');
    expect(tierCheckboxes.length).toBe(2);
    expect(tierCheckboxes[0].getAttribute('data-state')).toBe('unchecked');
    expect(tierCheckboxes[1].getAttribute('data-state')).toBe('checked');
  });

  it('H1. renders tier content as layout section without duplicate inner action buttons', async () => {
    const { host } = await mountModItem({
      isExpanded: true,
      isTierSelected: (idx: number) => idx === 1,
    });

    const tierContentSections = host.querySelectorAll('.tier-content-section');
    expect(tierContentSections.length).toBe(sampleMod.tiers!.length);

    const innerButtons = host.querySelectorAll('.tier-content-section button');
    expect(innerButtons.length).toBe(0);
  });

  it('I. dispatches toggle-tier-select EXACTLY ONCE on Tier Checkbox click without bubbling double trigger', async () => {
    const { host, emitted } = await mountModItem({
      isExpanded: true,
      isTierSelected: (_idx: number) => false,
    });

    // Checkbox is direct child of tier-row without wrapper div
    expect(host.querySelector('.tier-row > [data-slot="checkbox"]')).toBeTruthy();

    const firstTierCheckbox = host.querySelector(
      '.tier-row [data-slot="checkbox"]',
    ) as HTMLButtonElement;
    expect(firstTierCheckbox).toBeTruthy();
    expect(firstTierCheckbox.getAttribute('aria-label')).toBe('選取此階級');

    firstTierCheckbox.click();
    await nextTick();

    expect(emitted['toggle-tier-select'].length).toBe(1);
    expect(emitted['toggle-tier-select'][0]).toEqual([sampleMod, sampleMod.tiers![0], 0, 'normal']);
  });

  it('J. dispatches toggle-tier-select EXACTLY ONCE on tier-row padding / layout click', async () => {
    const { host, emitted } = await mountModItem({
      isExpanded: true,
      isTierSelected: (_idx: number) => false,
    });

    const firstTierRow = host.querySelector('.tier-row') as HTMLElement;
    expect(firstTierRow).toBeTruthy();

    firstTierRow.click();
    await nextTick();

    expect(emitted['toggle-tier-select'].length).toBe(1);
    expect(emitted['toggle-tier-select'][0]).toEqual([sampleMod, sampleMod.tiers![0], 0, 'normal']);
  });

  it('J2. dispatches toggle-tier-select EXACTLY ONCE on tier text click', async () => {
    const { host, emitted } = await mountModItem({
      isExpanded: true,
      isTierSelected: (_idx: number) => false,
    });

    const tierDesc = host.querySelector('.tier-desc') as HTMLElement;
    expect(tierDesc).toBeTruthy();

    tierDesc.click();
    await nextTick();

    expect(emitted['toggle-tier-select'].length).toBe(1);
    expect(emitted['toggle-tier-select'][0]).toEqual([sampleMod, sampleMod.tiers![0], 0, 'normal']);
  });

  it('K. dispatches add-tier-filter EXACTLY ONCE on Tier add button click without toggle-tier-select', async () => {
    const { host, emitted } = await mountModItem({
      isExpanded: true,
      isTierSelected: (_idx: number) => false,
    });

    const tierAddBtn = host.querySelector(
      '.tier-row button[title="立即加入並帶入此階級數值"]',
    ) as HTMLButtonElement;
    expect(tierAddBtn).toBeTruthy();
    expect(tierAddBtn.getAttribute('data-slot')).toBe('button');
    expect(tierAddBtn.getAttribute('aria-label')).toBe('立即加入並帶入此階級數值');
    expect(tierAddBtn.className).toContain('h-full');
    expect(tierAddBtn.querySelector('svg')).toBeTruthy();

    tierAddBtn.click();
    await nextTick();

    expect(emitted['add-tier-filter'].length).toBe(1);
    expect(emitted['add-tier-filter'][0]).toEqual([sampleMod, sampleMod.tiers![0], 'normal']);
    expect(emitted['toggle-tier-select'].length).toBe(0);
  });

  it('renders HTML-like strings as pure text and prevents DOM element injection', async () => {
    const { host } = await mountModItem({
      mod: {
        id: 'test-xss-mod',
        displayTemplate:
          '<img src="x" onerror="alert(1)"> +#% 最大生命 <script>alert("xss")</script>',
        key: 'test',
        tiers: [
          {
            level: 1,
            displayKey: '<strong>Tier 1</strong>: <iframe src="evil.html"></iframe>',
            key: 't1',
          },
        ],
      },
      searchQuery: '生命',
      isExpanded: true,
    });

    // 檢查主詞綴區域：不產生 img 或 script 元素
    const modName = host.querySelector('.mod-name');
    expect(modName).not.toBeNull();
    expect(modName!.querySelector('img')).toBeNull();
    expect(modName!.querySelector('script')).toBeNull();
    expect(modName!.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(modName!.textContent).toContain('<script>alert("xss")</script>');

    // 檢查 mark 節點正確包覆搜尋詞
    const mark = modName!.querySelector('mark.mod-search-highlight');
    expect(mark).not.toBeNull();
    expect(mark!.textContent).toBe('生命');

    // 檢查 Tier 清單區域：不產生 strong 或 iframe 元素
    const tierDesc = host.querySelector('.tier-desc');
    expect(tierDesc).not.toBeNull();
    expect(tierDesc!.querySelector('strong')).toBeNull();
    expect(tierDesc!.querySelector('iframe')).toBeNull();
    expect(tierDesc!.textContent).toContain('<strong>Tier 1</strong>:');
  });

  it('safely highlights search query containing regex special characters without breaking', async () => {
    const { host } = await mountModItem({
      mod: {
        id: 'test-regex-mod',
        displayTemplate: '+[10-20]% (最大) 生命 *特別*',
        key: 'test',
      },
      searchQuery: '+[10-20]% (最大)',
    });

    const modName = host.querySelector('.mod-name');
    expect(modName).not.toBeNull();
    const marks = modName!.querySelectorAll<HTMLElement>('mark.mod-search-highlight');
    expect(marks.length).toBeGreaterThanOrEqual(1);
    const highlightedTexts = Array.from(marks).map((m: HTMLElement) => m.textContent);
    expect(highlightedTexts).toContain('+[10-20]%');
    expect(highlightedTexts).toContain('(最大)');
  });

  it('preserves ||||| as newline in formatted text', async () => {
    const { host } = await mountModItem({
      mod: {
        id: 'test-newline-mod',
        displayTemplate: '第一行|||||第二行|||||第三行',
        key: 'test',
      },
      searchQuery: '',
    });

    const modName = host.querySelector('.mod-name');
    expect(modName).not.toBeNull();
    expect(modName!.textContent).toBe('第一行\n第二行\n第三行');
  });

  it('converts literal escaped \\n alongside ||||| into real newlines without highlighting n', async () => {
    const { host } = await mountModItem({
      mod: {
        id: 'test-escaped-newline-mod',
        displayTemplate: '#% 更少持續時間|||||效果持續時間免疫點燃\\n使用時移除燃燒狀態',
        key: '#% less duration|||||immunity to ignite during effect\\nremoves burning on use',
      },
      searchQuery: 'n',
    });

    const modName = host.querySelector('.mod-name');
    expect(modName).not.toBeNull();
    expect(modName!.textContent).toBe('#% 更少持續時間\n效果持續時間免疫點燃\n使用時移除燃燒狀態');
    expect(modName!.querySelectorAll('mark.mod-search-highlight')).toHaveLength(0);
  });

  it('renders "無官方ID" badge and switches action button to "填入搜尋" with Search icon when mod has no officialId', async () => {
    const modWithoutId: ModGroup = {
      id: 'mod_no_id_test',
      key: 'unsupported_stat',
      displayKey: '無官方ID測試詞綴',
      displayTemplate: '無官方ID測試詞綴',
      details: 'Lv.1',
      generation_type: '1',
      affinities: ['normal'],
      tiers: [
        {
          level: '1',
          key: 'unsupported_stat_t1',
          displayKey: '無官方ID測試階級',
          displayTemplate: '無官方ID測試階級',
          values: [['10']],
          types: ['body-armour'],
          generation_type: '1',
          affinities: ['normal'],
        },
      ],
    };

    const { host, emitted } = await mountModItem({
      mod: modWithoutId,
      isExpanded: true,
    });

    // 1. 詞綴標題應渲染「無官方ID」標籤
    const badge = host.querySelector('.mod-row [data-badge="no-official-id"]');
    expect(badge).toBeTruthy();
    expect(badge?.textContent?.trim()).toBe('無官方ID');
    expect(badge?.getAttribute('title')).toContain('此詞綴尚無官方精確 ID');

    // 2. 主動作按鈕應切換為「填入搜尋」圖示按鈕（文字改由 aria-label / title 提供）
    const mainActionBtn = host.querySelector(
      '.mod-row [data-mod-action="add-now"]',
    ) as HTMLButtonElement;
    expect(mainActionBtn).toBeTruthy();
    expect(mainActionBtn.getAttribute('aria-label')).toBe('無官方ID，點擊將填入搜尋框');
    expect(mainActionBtn.getAttribute('title')).toBe('無官方ID，點擊將填入搜尋框');

    // 3. 點擊主動作按鈕應正常派發 add-filter
    mainActionBtn.click();
    await nextTick();
    expect(emitted['add-filter'].length).toBe(1);
    expect(emitted['add-filter'][0]).toEqual([modWithoutId, 'normal']);

    // 4. Tier 動作按鈕亦應切換為「填入搜尋」
    const tierActionBtn = host.querySelector(
      '.tier-row .tier-action-zone button',
    ) as HTMLButtonElement;
    expect(tierActionBtn).toBeTruthy();
    expect(tierActionBtn.textContent?.trim()).toContain('填入搜尋');
    expect(tierActionBtn.getAttribute('aria-label')).toBe('無官方ID，點擊將填入搜尋框');
    expect(tierActionBtn.getAttribute('title')).toBe('無官方ID，點擊將填入搜尋框');

    // 5. 點擊 Tier 動作按鈕應正常派發 add-tier-filter
    tierActionBtn.click();
    await nextTick();
    expect(emitted['add-tier-filter'].length).toBe(1);
    expect(emitted['add-tier-filter'][0]).toEqual([modWithoutId, modWithoutId.tiers![0], 'normal']);

    // 6. 無官方 ID 時主 Checkbox 應為 disabled 且點擊不觸發 toggle-select
    const mainCheckbox = host.querySelector('.mod-row [data-slot="checkbox"]') as HTMLButtonElement;
    expect(mainCheckbox).toBeTruthy();
    expect(mainCheckbox.disabled || mainCheckbox.getAttribute('disabled') !== null).toBe(true);
    expect(mainCheckbox.getAttribute('title')).toContain('此詞綴無官方ID，不支援批次套用');

    const selectZone = host.querySelector('.mod-select-zone') as HTMLElement;
    selectZone.click();
    await nextTick();
    expect(emitted['toggle-select'].length).toBe(0);

    // 7. 無官方 ID 時 Tier Checkbox 應為 disabled 且點擊不觸發 toggle-tier-select
    const tierCheckbox = host.querySelector(
      '.tier-row [data-slot="checkbox"]',
    ) as HTMLButtonElement;
    expect(tierCheckbox).toBeTruthy();
    expect(tierCheckbox.disabled || tierCheckbox.getAttribute('disabled') !== null).toBe(true);
    expect(tierCheckbox.getAttribute('title')).toContain('此詞綴無官方ID，不支援批次套用');

    const tierRow = host.querySelector('.tier-row') as HTMLElement;
    tierRow.click();
    await nextTick();
    expect(emitted['toggle-tier-select'].length).toBe(0);
  });

  it('hides tier summary on mod row, shows T-rank labels and tier hint when expanded, and high-contrast action buttons', async () => {
    const { host } = await mountModItem({ isExpanded: true });

    expect(host.querySelector('.mod-tier-summary')).toBeNull();
    expect(host.querySelector('.mod-row')?.textContent).not.toContain('Lv.');

    const hint = host.querySelector('.mod-tier-hint');
    expect(hint?.textContent?.trim()).toBe('勾選階級 = 至少此階（含以上）');

    const ranks = Array.from(host.querySelectorAll('.tier-rank')).map((el) =>
      el.textContent?.trim(),
    );
    expect(ranks).toEqual(['T2', 'T1']);

    const tierActionBtn = host.querySelector('.tier-action-zone button') as HTMLButtonElement;
    expect(tierActionBtn.className).toContain('text-accent-foreground');
  });

  it('renders an always-visible compact add icon button that is dimmed at rest and highlighted on row hover', async () => {
    const { host, emitted } = await mountModItem({ isExpanded: false });

    const trailing = host.querySelector('.mod-row-trailing') as HTMLElement;
    const addBtn = host.querySelector('.mod-row [data-mod-action="add-now"]') as HTMLElement;
    expect(trailing).toBeTruthy();
    expect(trailing.contains(addBtn)).toBe(true);
    expect(host.querySelector('.mod-action-zone')).toBeNull();

    // 常駐顯示，不靠 invisible / hidden 切換，避免 hover 時與標籤互換或位移
    expect(addBtn.className).not.toMatch(/(^|\s)(invisible|hidden)(\s|$)/);
    expect(addBtn.className).toContain('text-muted-foreground/50');
    expect(addBtn.className).toContain('group-hover/mod-row:text-accent-foreground');
    expect(addBtn.textContent?.trim()).toBe('');
    expect(addBtn.getAttribute('aria-label')).toBe('立即加入此屬性');
    expect(addBtn.getAttribute('title')).toBe('立即加入此屬性');

    addBtn.click();
    await nextTick();
    expect(emitted['add-filter']).toEqual([[sampleMod, 'normal']]);
    expect(emitted['toggle-expand']).toEqual([]);
  });

  describe('inline tag overflow (+N)', () => {
    const CHIP_WIDTH = 40;
    const OVERFLOW_WIDTH = 24;
    const taggedMod: ModGroup = {
      ...sampleMod,
      tags: ['fire', 'cold', 'lightning', 'elemental'],
    };

    /** happy-dom 沒有版面與真實 ResizeObserver：依元素角色回傳寬度並在 observe 時送出初始觀測 */
    const mockLayout = (rowTagSpace: number) => {
      stubImmediateResizeObserver();
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        let width = 0;
        if (this.hasAttribute('data-mod-tag')) width = CHIP_WIDTH;
        else if (this.hasAttribute('data-mod-tags-overflow')) width = OVERFLOW_WIDTH;
        else if (this.classList.contains('mod-main-zone')) width = rowTagSpace;
        else if (this.hasAttribute('data-mod-tags-inline')) {
          const hasOverflow = Boolean(
            this.parentElement?.querySelector('[data-mod-tags-overflow]'),
          );
          width = rowTagSpace - (hasOverflow ? OVERFLOW_WIDTH : 0);
        }
        return makeDomRect(width);
      });
    };

    it('shows +N with hidden tag names when not all inline tags fit, and expands on click', async () => {
      mockLayout(100);
      const { host, emitted } = await mountModItem({ mod: taggedMod, showModTags: true });
      await nextTick();
      await nextTick();

      const overflow = host.querySelector('[data-mod-tags-overflow]') as HTMLElement;
      expect(overflow).toBeTruthy();
      expect(overflow.textContent?.trim()).toBe('+3');
      expect(overflow.hasAttribute('data-mod-tag')).toBe(false);

      const renderedLabels = Array.from(
        host.querySelectorAll('[data-mod-tags-inline] [data-mod-tag]'),
      ).map((el) => el.textContent?.trim());
      expect(overflow.getAttribute('title')).toBe(
        `另有 3 個標籤：${renderedLabels.slice(1).join('、')}（點擊展開查看）`,
      );

      overflow.click();
      await nextTick();
      expect(emitted['toggle-expand']).toEqual([['mod_life_normal']]);
      expect(emitted['add-filter']).toEqual([]);
    });

    it('omits +N when every inline tag fits', async () => {
      mockLayout(200);
      const { host } = await mountModItem({ mod: taggedMod, showModTags: true });
      await nextTick();
      expect(host.querySelector('[data-mod-tags-inline]')).toBeTruthy();
      expect(host.querySelector('[data-mod-tags-overflow]')).toBeNull();
    });

    it('omits +N while hidden in display:none (zero bounding rects)', async () => {
      const { host } = await mountModItem({ mod: taggedMod, showModTags: true });
      await nextTick();
      await nextTick();
      expect(host.querySelector('[data-mod-tags-overflow]')).toBeNull();
    });

    it('shows all tags on the mod row (wrapping right-aligned) when expanded, without +N', async () => {
      mockLayout(50);
      const { host } = await mountModItem({
        mod: taggedMod,
        showModTags: true,
        isExpanded: true,
      });
      await nextTick();

      const expanded = host.querySelector('[data-mod-tags-expanded]') as HTMLElement;
      expect(expanded).toBeTruthy();
      expect(host.querySelector('.mod-row')?.contains(expanded)).toBe(true);
      expect(host.querySelector('.mod-tiers-list [data-mod-tags]')).toBeNull();
      expect(expanded.className).toContain('flex-wrap');
      expect(expanded.className).toContain('justify-end');
      expect(expanded.querySelectorAll('[data-mod-tag]')).toHaveLength(4);
      expect(host.querySelector('.mod-main-zone')?.className).toContain('flex-wrap');
      expect(host.querySelector('[data-mod-tags-inline]')).toBeNull();
      expect(host.querySelector('[data-mod-tags-overflow]')).toBeNull();
    });
  });

  it('locks higher tiers above itemLevelMax with disabled checkbox and lock indicator', async () => {
    const { host, emitted } = await mountModItem({
      isExpanded: true,
      itemLevelMax: 1,
      isTierSelected: (idx: number) => idx >= 0,
    });

    expect(host.querySelector('.mod-tier-summary')).toBeNull();

    const tierRows = host.querySelectorAll('.tier-row');
    expect(tierRows.length).toBe(2);

    // Tier Lv.1 (index 0) is within itemLevelMax=1 -> enabled and checked
    const enabledRow = tierRows[0] as HTMLElement;
    const enabledCheckbox = enabledRow.querySelector('[data-slot="checkbox"]') as HTMLButtonElement;
    expect(enabledRow.getAttribute('data-item-level-locked')).toBeNull();
    expect(enabledCheckbox.disabled || enabledCheckbox.getAttribute('disabled') !== null).toBe(
      false,
    );
    expect(enabledCheckbox.getAttribute('data-state')).toBe('checked');
    expect(enabledRow.querySelector('.tier-action-zone button')).toBeTruthy();

    // Tier Lv.2 (index 1) exceeds itemLevelMax=1 -> locked, disabled, unchecked, no add button, lock icon shown
    const lockedRow = tierRows[1] as HTMLElement;
    const lockedCheckbox = lockedRow.querySelector('[data-slot="checkbox"]') as HTMLButtonElement;
    expect(lockedRow.getAttribute('data-item-level-locked')).toBe('true');
    expect(lockedRow.getAttribute('title')).toBe('需要物品等級 Lv.2（超出目前篩選上限 1）');
    expect(lockedCheckbox.disabled || lockedCheckbox.getAttribute('disabled') !== null).toBe(true);
    expect(lockedCheckbox.getAttribute('data-state')).toBe('unchecked');
    expect(lockedRow.querySelector('.tier-action-zone')).toBeNull();
    expect(lockedRow.querySelector('[data-tier-lock-icon="item-level"]')).toBeTruthy();

    // Clicking locked row or checkbox must not emit toggle-tier-select
    lockedRow.click();
    lockedCheckbox.click();
    await nextTick();
    expect(emitted['toggle-tier-select'].length).toBe(0);
  });
});
