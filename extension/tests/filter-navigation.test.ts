// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockModsData } from './helpers/mock-mods-data';
import { trackMountedApp } from './helpers/vue-test';
import { ref, computed, nextTick, defineComponent, h, createApp } from 'vue';
import fs from 'fs';
import path from 'path';
import { ConfigProvider } from 'reka-ui';
import { useFilterNavigation } from '@/components/sidebar/composables/useFilterNavigation';
import FilterPane from '@/components/sidebar/FilterPane.vue';
import { initPoeEventNonce } from '@/utils/event-contracts';

initPoeEventNonce('test-nonce-filter-nav');

// Global mock for chrome API
(global as any).chrome = {
  runtime: {
    getURL: (path: string) => path,
  },
  storage: {
    local: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => {}),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
};

const sampleModsData = {
  '+# 最大生命': [
    {
      id: 'stat_life_1',
      officialId: 'explicit.stat_life_1',
      displayKey: '最大生命',
      displayTemplate: '+# 最大生命',
      values: [['10', '20']],
      level: '1',
      generation_type: '1',
      affinities: ['normal'],
      types: ['body-armour'],
    },
  ],
  '+#% 火焰抗性': [
    {
      id: 'stat_fire_res_1',
      officialId: 'explicit.stat_fire_res_1',
      displayKey: '火焰抗性',
      displayTemplate: '+#% 火焰抗性',
      values: [['15', '25']],
      level: '1',
      generation_type: '2',
      affinities: ['normal'],
      types: ['body-armour'],
    },
  ],
};

global.fetch = vi.fn().mockImplementation(async () => ({
  ok: true,
  json: async () => sampleModsData,
}));

beforeEach(() => mockModsData(sampleModsData));

describe('useFilterNavigation Composable (Unit Contracts)', () => {
  it('A. initial state has empty currentActiveCategory', () => {
    const groupedAffixes = ref([{ label: '前綴' }, { label: '後綴' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    expect(nav.currentActiveCategory.value).toBe('');
    expect(nav.navAnchorsRef.value).toBeNull();
    expect(nav.scrollContainerRef.value).toBeNull();
  });

  it('B. scrollToCategory updates container.scrollTop using relative coordinates', () => {
    const groupedAffixes = ref([{ label: '一般' }, { label: '精髓' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const container = document.createElement('div');
    container.scrollTop = 100;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 50,
      bottom: 500,
      left: 0,
      right: 300,
      width: 300,
      height: 450,
      x: 0,
      y: 50,
      toJSON: () => {},
    });

    const target = document.createElement('div');
    target.id = 'category_精髓';
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
      top: 250,
      bottom: 300,
      left: 0,
      right: 300,
      width: 300,
      height: 50,
      x: 0,
      y: 250,
      toJSON: () => {},
    });
    container.appendChild(target);

    nav.scrollContainerRef.value = container;
    nav.scrollToCategory('精髓');

    // relativeTop = targetRect.top (250) - containerRect.top (50) + container.scrollTop (100) = 300
    expect(container.scrollTop).toBe(300);
    expect(nav.currentActiveCategory.value).toBe('精髓');
  });

  it('C. handleScroll normal case: selects the last group-header within the top threshold without skipping collapsed groups', () => {
    const groupedAffixes = ref([{ label: 'A' }, { label: 'B' }, { label: 'C' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
    container.scrollTop = 100;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 50,
      bottom: 450,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 50,
      toJSON: () => {},
    });

    // Header A: top = 3 -> relativeTop = -47 <= 12 (已捲過頂部)
    const headerA = document.createElement('div');
    headerA.className = 'group-header';
    headerA.id = 'category_A';
    vi.spyOn(headerA, 'getBoundingClientRect').mockReturnValue({
      top: 3,
      bottom: 32,
      left: 0,
      right: 300,
      width: 300,
      height: 29,
      x: 0,
      y: 3,
      toJSON: () => {},
    });

    // Header B: top = 50 -> relativeTop = 0 <= 12 (收合群組對齊頂部)
    const headerB = document.createElement('div');
    headerB.className = 'group-header';
    headerB.id = 'category_B';
    vi.spyOn(headerB, 'getBoundingClientRect').mockReturnValue({
      top: 50,
      bottom: 79,
      left: 0,
      right: 300,
      width: 300,
      height: 29,
      x: 0,
      y: 50,
      toJSON: () => {},
    });

    // Header C: top = 97 -> relativeTop = 47 > 12 (下一個收合群組不該搶走焦點)
    const headerC = document.createElement('div');
    headerC.className = 'group-header';
    headerC.id = 'category_C';
    vi.spyOn(headerC, 'getBoundingClientRect').mockReturnValue({
      top: 97,
      bottom: 126,
      left: 0,
      right: 300,
      width: 300,
      height: 29,
      x: 0,
      y: 97,
      toJSON: () => {},
    });

    container.appendChild(headerA);
    container.appendChild(headerB);
    container.appendChild(headerC);

    nav.scrollContainerRef.value = container;
    nav.handleScroll();

    expect(nav.currentActiveCategory.value).toBe('B');
  });

  it('C2. handleScroll at top with collapsed groups keeps first category active', () => {
    const groupedAffixes = ref([{ label: '一般' }, { label: '灼烙總督' }, { label: '吞噬天地' }]);
    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel: (aff: string) => aff,
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', { value: 975, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 438, configurable: true });
    container.scrollTop = 0;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 538,
      left: 0,
      right: 300,
      width: 300,
      height: 438,
      x: 0,
      y: 100,
      toJSON: () => {},
    });

    [
      { label: '一般', relTop: 0 },
      { label: '灼烙總督', relTop: 47 },
      { label: '吞噬天地', relTop: 94 },
    ].forEach(({ label, relTop }) => {
      const header = document.createElement('div');
      header.className = 'group-header';
      header.id = `category_${label}`;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
        top: 100 + relTop,
        bottom: 100 + relTop + 29,
        left: 0,
        right: 300,
        width: 300,
        height: 29,
        x: 0,
        y: 100 + relTop,
        toJSON: () => {},
      });
      container.appendChild(header);
    });

    nav.scrollContainerRef.value = container;
    nav.handleScroll();

    expect(nav.currentActiveCategory.value).toBe('一般');
  });

  it('C3. scrollToCategory preserves clicked near-bottom category when scrollTop clamps, then resumes tracking on manual scroll', () => {
    const groupedAffixes = ref([{ label: '一般' }, { label: '隱匿' }, { label: '附魔' }]);
    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel: (aff: string) => aff,
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', { value: 975, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 438, configurable: true });
    let scrollTopValue = 0;
    Object.defineProperty(container, 'scrollTop', {
      get: () => scrollTopValue,
      set: (val: number) => {
        scrollTopValue = Math.max(0, Math.min(537, val));
      },
      configurable: true,
    });
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 438,
      left: 0,
      right: 300,
      width: 300,
      height: 438,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const positions: Record<string, number> = { 一般: 0, 隱匿: 564, 附魔: 940 };
    Object.entries(positions).forEach(([label, docTop]) => {
      const header = document.createElement('div');
      header.className = 'group-header';
      header.id = `category_${label}`;
      vi.spyOn(header, 'getBoundingClientRect').mockImplementation(() => ({
        top: docTop - scrollTopValue,
        bottom: docTop - scrollTopValue + 29,
        left: 0,
        right: 300,
        width: 300,
        height: 29,
        x: 0,
        y: docTop - scrollTopValue,
        toJSON: () => {},
      }));
      container.appendChild(header);
    });

    nav.scrollContainerRef.value = container;

    // 點擊無法捲到頂端的貼底群組：scrollTop 被夾在 537，隨後的 scroll 事件不該改成「附魔」
    nav.scrollToCategory('隱匿');
    expect(container.scrollTop).toBe(537);
    expect(nav.currentActiveCategory.value).toBe('隱匿');
    nav.handleScroll();
    expect(nav.currentActiveCategory.value).toBe('隱匿');

    // 使用者之後手動捲回頂端時，恢復正常追蹤
    container.scrollTop = 0;
    nav.handleScroll();
    expect(nav.currentActiveCategory.value).toBe('一般');
  });

  it('C4. handleScroll does not jump to last category when content fits without scrolling', () => {
    const groupedAffixes = ref([{ label: '一般' }, { label: '精髓' }, { label: '附魔' }]);
    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel: (aff: string) => aff,
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', { value: 150, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
    container.scrollTop = 0;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 400,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    [
      { label: '一般', relTop: 0 },
      { label: '精髓', relTop: 47 },
      { label: '附魔', relTop: 94 },
    ].forEach(({ label, relTop }) => {
      const header = document.createElement('div');
      header.className = 'group-header';
      header.id = `category_${label}`;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
        top: relTop,
        bottom: relTop + 29,
        left: 0,
        right: 300,
        width: 300,
        height: 29,
        x: 0,
        y: relTop,
        toJSON: () => {},
      });
      container.appendChild(header);
    });

    nav.scrollContainerRef.value = container;
    nav.handleScroll();

    expect(nav.currentActiveCategory.value).toBe('一般');
  });

  it('D. handleScroll bottom: activates the last group label when scrolled to bottom', () => {
    const groupedAffixes = ref([{ label: 'A' }, { label: 'B' }, { label: 'LastGroup' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const container = document.createElement('div');
    // scrollHeight (1000) - scrollTop (600) = 400 <= clientHeight (400) + 10
    Object.defineProperty(container, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
    container.scrollTop = 600;

    nav.scrollContainerRef.value = container;
    nav.handleScroll();

    expect(nav.currentActiveCategory.value).toBe('LastGroup');
  });

  it('E. handleScroll fallback: defaults to the first category label if no header is <= 50', () => {
    const groupedAffixes = ref([{ label: 'FirstGroup' }, { label: 'SecondGroup' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true });
    container.scrollTop = 0;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 400,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const header = document.createElement('div');
    header.className = 'group-header';
    header.id = 'category_FirstGroup';
    // relativeTop = 100 > 50
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 130,
      left: 0,
      right: 300,
      width: 300,
      height: 30,
      x: 0,
      y: 100,
      toJSON: () => {},
    });
    container.appendChild(header);

    nav.scrollContainerRef.value = container;
    nav.handleScroll();

    expect(nav.currentActiveCategory.value).toBe('FirstGroup');
  });

  it('F. active anchor auto-scrolls into view smoothly when currentActiveCategory changes', async () => {
    const groupedAffixes = ref([{ label: 'CatA' }, { label: 'CatB' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const anchorContainer = document.createElement('div');
    const activeBtn = document.createElement('button');
    activeBtn.className = 'anchor-btn-inline active';
    const scrollIntoViewSpy = vi.fn();
    activeBtn.scrollIntoView = scrollIntoViewSpy;
    anchorContainer.appendChild(activeBtn);

    nav.navAnchorsRef.value = anchorContainer;

    nav.setCurrentActiveCategory('CatB');
    await nextTick();
    await new Promise((r) => setTimeout(r, 60));

    expect(scrollIntoViewSpy).toHaveBeenCalledWith({
      block: 'nearest',
      behavior: 'smooth',
    });
  });

  it('G. nav ref null safety: changing currentActiveCategory does not throw if navAnchorsRef is null', async () => {
    const groupedAffixes = ref([{ label: 'CatA' }]);
    const getCategoryLabel = (aff: string) => aff;

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    nav.navAnchorsRef.value = null;

    expect(() => {
      nav.setCurrentActiveCategory('CatA');
    }).not.toThrow();

    await nextTick();
    await new Promise((r) => setTimeout(r, 60));
  });

  it('H. scrollToMod expands target category and target mod key', () => {
    const groupedAffixes = ref([{ label: '一般' }]);
    const expandedCategories = new Set<string>();
    const expandedKeys = new Set<string>();
    const getCategoryLabel = (aff: string) => (aff === 'normal' ? '一般' : aff);

    const nav = useFilterNavigation({
      groupedAffixes,
      expandCategory: (label) => expandedCategories.add(label),
      expandMod: (modId) => expandedKeys.add(modId),
      getCategoryLabel,
    });

    expect(expandedCategories.has('一般')).toBe(false);
    expect(expandedKeys.has('mod_123')).toBe(false);

    nav.scrollToMod('mod_123', 'normal');

    expect(expandedCategories.has('一般')).toBe(true);
    expect(expandedKeys.has('mod_123')).toBe(true);
  });

  it('I. scrollToMod scrolls container to target mod after 50ms', async () => {
    const groupedAffixes = ref([{ label: '一般' }]);
    const getCategoryLabel = (aff: string) => '一般';

    const nav = useFilterNavigation({
      groupedAffixes,
      getCategoryLabel,
    });

    const container = document.createElement('div');
    container.scrollTop = 50;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
      top: 20,
      bottom: 420,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 20,
      toJSON: () => {},
    });

    const targetMod = document.createElement('div');
    targetMod.id = 'mod_container_mod_999';
    vi.spyOn(targetMod, 'getBoundingClientRect').mockReturnValue({
      top: 180,
      bottom: 230,
      left: 0,
      right: 300,
      width: 300,
      height: 50,
      x: 0,
      y: 180,
      toJSON: () => {},
    });
    container.appendChild(targetMod);

    nav.scrollContainerRef.value = container;
    nav.scrollToMod('mod_999', 'normal');

    await nextTick();
    await new Promise((r) => setTimeout(r, 60));

    // relativeTop = 180 - 20 + 50 = 210
    expect(container.scrollTop).toBe(210);
  });

  it('J. existing expanded state is preserved and not cleared when calling scrollToMod', () => {
    const groupedAffixes = ref([{ label: '一般' }]);
    const expandedCategories = new Set<string>(['既有大類']);
    const expandedKeys = new Set<string>(['既有詞綴']);
    const getCategoryLabel = (aff: string) => '一般';

    const nav = useFilterNavigation({
      groupedAffixes,
      expandCategory: (label) => expandedCategories.add(label),
      expandMod: (modId) => expandedKeys.add(modId),
      getCategoryLabel,
    });

    nav.scrollToMod('新詞綴', 'normal');

    expect(expandedCategories.has('既有大類')).toBe(true);
    expect(expandedCategories.has('一般')).toBe(true);
    expect(expandedKeys.has('既有詞綴')).toBe(true);
    expect(expandedKeys.has('新詞綴')).toBe(true);
  });
});

describe('FilterPane Navigation Integration & Static Contracts', () => {
  const filterPanePath = path.resolve(__dirname, '../components/sidebar/FilterPane.vue');
  const filterPaneSource = fs.readFileSync(filterPanePath, 'utf-8');

  it('eliminates dead code (selectedModsArray, closeModalDirect, filterPaneRoot) from FilterPane.vue', () => {
    expect(filterPaneSource).not.toContain('selectedModsArray');
    expect(filterPaneSource).not.toContain('closeModalDirect');
    expect(filterPaneSource).not.toContain('filterPaneRoot');
  });

  it('enforces navigation ownership: imports and consumes useFilterNavigation without duplicate definitions', () => {
    expect(filterPaneSource).toContain(
      "import { useFilterNavigation } from './composables/useFilterNavigation'",
    );
    expect(filterPaneSource).toContain('useFilterNavigation({');

    // Should no longer declare its own definitions in script
    expect(filterPaneSource).not.toMatch(/const\s+scrollActiveCategory\s*=/);
    expect(filterPaneSource).not.toMatch(/const\s+navAnchorsRef\s*=\s*ref/);
    expect(filterPaneSource).not.toMatch(/const\s+scrollContainerRef\s*=\s*ref/);
    expect(filterPaneSource).not.toMatch(/const\s+scrollToCategory\s*=/);
    expect(filterPaneSource).not.toMatch(/const\s+handleScroll\s*=/);
    expect(filterPaneSource).not.toMatch(/const\s+scrollToMod\s*=/);
  });

  it('FilterPane integration: clicking navigation anchor triggers scrollToCategory path', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const appRoot = document.createElement('div');
    appRoot.id = 'poexd-app-root';
    const portalRoot = document.createElement('div');
    portalRoot.id = 'poexd-portal-root';
    shadowRoot.appendChild(appRoot);
    shadowRoot.appendChild(portalRoot);

    const Wrapper = defineComponent({
      setup() {
        return () =>
          h(ConfigProvider, { teleportTo: portalRoot, scrollBody: false }, () => [
            h(FilterPane, { isOpen: true }),
          ]);
      },
    });

    const app = createApp(Wrapper);
    trackMountedApp(app, host);
    app.mount(appRoot);
    await nextTick();
    await new Promise((r) => setTimeout(r, 70));
    await nextTick();

    const anchorBtn = appRoot.querySelector('.anchor-btn-inline') as HTMLElement;
    expect(anchorBtn).toBeTruthy();
    expect(() => anchorBtn.click()).not.toThrow();

    app.unmount();
    host.remove();
  });
});
