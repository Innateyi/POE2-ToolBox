// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, shallowRef, type App } from 'vue';
import PinnedItemCardView from '@/components/sidebar/pinned-items/PinnedItemCardView.vue';
import FilterAffixSection from '@/components/sidebar/FilterAffixSection.vue';
import ModItem from '@/components/sidebar/ModItem.vue';
import { provideStubFilterAffixListContext } from './helpers/context-stubs';
import TierScrollItems from '@/components/injected/TierScrollItems.vue';
import SimilarParetoChart from '@/components/similar-search/SimilarParetoChart.vue';
import type { ModGroup } from '@/components/sidebar/types';
import type { RenderedCategoryGroup } from '@/components/sidebar/composables/useProgressiveAffixRender';
import {
  mountSimilarSearchPanelHost,
  SIMILAR_PANEL_HOST_TAG,
} from '@/entrypoints/content/logic/similar-search-panel-host';
import type { SimilarSearchSession } from '@/entrypoints/content/logic/similar-search-session';
import type { SimilarSessionState } from '@/entrypoints/content/logic/similar-search-session-state';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';
import { createPinnedItemSnapshot } from '@/utils/pinned-items';
import type { ParetoChartData } from '@/utils/similar-item-search';
import * as tierSlotRegistry from '@/utils/tier-slot-registry';
import { makeDomRect, stubManualResizeObserver } from './helpers/fake-resize-observer';

const mountedApps: App[] = [];
const mountedHosts: HTMLElement[] = [];

function mountNode(renderFn: () => ReturnType<typeof h>): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  mountedHosts.push(host);
  const app = createApp({ render: renderFn });
  app.mount(host);
  mountedApps.push(app);
  return host;
}

afterEach(() => {
  while (mountedApps.length > 0) {
    mountedApps.pop()!.unmount();
  }
  while (mountedHosts.length > 0) {
    mountedHosts.pop()!.remove();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetI18nStateForTests('zh-TW');
});

describe('Issue #64: Render Performance (Hot Paths)', () => {
  describe('1. PinnedItemCardView shared CSSStyleSheet cache', () => {
    it('shares a single CSSStyleSheet instance across multiple mounted PinnedItemCardView instances', async () => {
      const makeSnapshot = (id: string) =>
        createPinnedItemSnapshot(
          {
            id,
            item: { name: 'Loath Visor', typeLine: 'Destroyer Regalia', frameType: 2 },
            listing: { account: { name: 'Seller#1' }, price: { amount: 10, currency: 'chaos' } },
          },
          { gameVersion: 'poe1', origin: 'https://www.pathofexile.com', league: 'Covens' },
          100,
        )!;

      const snap1 = makeSnapshot('card-1');
      const snap2 = makeSnapshot('card-2');

      const host = mountNode(() =>
        h('div', [
          h(PinnedItemCardView, { snapshot: snap1, collapsed: false, part: 'icon' }),
          h(PinnedItemCardView, { snapshot: snap1, collapsed: false, part: 'popup' }),
          h(PinnedItemCardView, { snapshot: snap2, collapsed: false, part: 'popup' }),
        ]),
      );
      await nextTick();

      const cards = Array.from(host.querySelectorAll<HTMLElement>('[data-pinned-item-card]'));
      expect(cards).toHaveLength(3);

      const sheets = cards.map((card) => card.shadowRoot?.adoptedStyleSheets?.[0]);
      expect(sheets[0]).toBeInstanceOf(CSSStyleSheet);
      expect(sheets[1]).toBe(sheets[0]);
      expect(sheets[2]).toBe(sheets[0]);
    });
  });

  describe('2. SimilarSearchPanel host drag closure stability', () => {
    const flush = async () => {
      await Promise.resolve();
      await nextTick();
      await Promise.resolve();
      await nextTick();
    };

    it('preserves translateLine, craftStatText, and all handler references across pointermove frames', async () => {
      resetI18nStateForTests('zh-TW');
      const listeners = new Set<(state: SimilarSessionState) => void>();
      const state: SimilarSessionState = {
        open: true,
        draftModified: false,
        phase: 'editing',
        sourceName: 'Test Chest',
        batches: [],
        activeKey: 'home',
        replaced: false,
        dropped: [],
        priceOrderAvailable: false,
        sortMode: 'similarity',
        fieldSorts: {},
        canSearchDeeper: false,
        tierLadders: {},
        draft: {
          version: 'poe1',
          category: 'armour.chest',
          baseType: 'Astral Plate',
          scope: 'category',
          goal: 'comparable',
          tolerance: 80,
          status: 'securable',
          stats: [],
          properties: [],
        },
      };
      const fakeSession = {
        getState: () => state,
        activeView: () => ({ englishStatText: (id: string) => id }),
        subscribe: (listener: (next: SimilarSessionState) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        updateDraft: vi.fn(),
        resetDraft: vi.fn(),
        start: vi.fn(async () => undefined),
        searchDeeper: vi.fn(async () => undefined),
        stop: vi.fn(),
        activate: vi.fn(async () => undefined),
        setSortMode: vi.fn(async () => undefined),
        locateResult: vi.fn(async () => undefined),
        backToMySearch: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined),
      } as unknown as SimilarSearchSession;

      const panelHost = mountSimilarSearchPanelHost({
        ctx: undefined,
        version: 'poe1',
        session: fakeSession,
        loadModTranslator: async (_version, locale) => ({
          translate: (line) => `${locale}:${line}`,
        }),
      });

      try {
        await flush();
        const shadow = document.querySelector(SIMILAR_PANEL_HOST_TAG)?.shadowRoot;
        const panelEl = shadow?.querySelector<HTMLElement>('[data-similar-panel]') as
          | (HTMLElement & {
              __vueParentComponent?: {
                props: Record<string, unknown>;
                vnode: { props?: Record<string, unknown> | null };
              };
            })
          | null;
        expect(panelEl).not.toBeNull();

        const readSnapshot = () => {
          const comp = panelEl!.__vueParentComponent!;
          const vnodeProps = comp.vnode.props ?? {};
          return {
            translateLine: comp.props.translateLine,
            craftStatText: comp.props.craftStatText,
            handlers: {
              onUpdateDraft: vnodeProps.onUpdateDraft,
              onResetDraft: vnodeProps.onResetDraft,
              onStart: vnodeProps.onStart,
              onSearchDeeper: vnodeProps.onSearchDeeper,
              onStop: vnodeProps.onStop,
              onActivate: vnodeProps.onActivate,
              onSetSortMode: vnodeProps.onSetSortMode,
              onLocateResult: vnodeProps.onLocateResult,
              onBack: vnodeProps.onBack,
              onClose: vnodeProps.onClose,
              onDragStart: vnodeProps.onDragStart,
              onRedock: vnodeProps.onRedock,
            },
          };
        };

        const before = readSnapshot();
        expect(before.translateLine).toBeTypeOf('function');
        expect(before.craftStatText).toBeTypeOf('function');
        for (const fn of Object.values(before.handlers)) {
          expect(fn).toBeTypeOf('function');
        }

        const handleEl = shadow!.querySelector<HTMLElement>('[data-similar-drag-handle]')!;
        handleEl.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            button: 0,
            pointerId: 7,
            clientX: 400,
            clientY: 20,
          }),
        );

        for (const [x, y] of [
          [320, 80],
          [260, 140],
          [200, 190],
        ]) {
          window.dispatchEvent(
            new PointerEvent('pointermove', {
              bubbles: true,
              pointerId: 7,
              clientX: x,
              clientY: y,
            }),
          );
          await nextTick();

          const during = readSnapshot();
          expect(panelEl!.getAttribute('data-detached')).toBe('true');
          expect(during.translateLine).toBe(before.translateLine);
          expect(during.craftStatText).toBe(before.craftStatText);
          expect(during.handlers).toEqual(before.handlers);
        }

        window.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            pointerId: 7,
            clientX: 200,
            clientY: 190,
          }),
        );
        await nextTick();

        // Switching display locale still refreshes translateLine reactively
        setActiveDisplayLocale('zh-CN');
        await flush();
        const afterLocaleSwitch = readSnapshot();
        expect(afterLocaleSwitch.translateLine).not.toBe(before.translateLine);
        expect(afterLocaleSwitch.handlers).toEqual(before.handlers);
      } finally {
        panelHost.dispose();
      }
    });
  });

  describe('3. ModItem single mount measurement, scoped tag updates, and cached highlight RegExp', () => {
    const makeMod = (id: string, template: string, tags: string[]): ModGroup => ({
      id,
      officialId: `explicit.${id}`,
      key: id,
      displayKey: template,
      displayTemplate: template,
      details: 'Lv.1',
      generation_type: '1',
      affinities: ['normal'],
      tags,
      tiers: [
        {
          level: '1',
          id: `${id}_t1`,
          key: `${id}_t1`,
          displayKey: `${template} (T1)`,
          displayTemplate: `${template} (T1)`,
          values: [['10']],
          types: ['wand'],
          generation_type: '1',
          affinities: ['normal'],
        },
      ],
    });

    it('lets useSharedResizeObserver own initial measurement and skips re-measuring on unrelated tag changes', async () => {
      const { observedTargets, emitResize } = stubManualResizeObserver();

      let tagRectCalls = 0;
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.hasAttribute('data-mod-tag')) {
          tagRectCalls += 1;
          return makeDomRect(40, 16);
        }
        if (this.hasAttribute('data-mod-tags-inline')) {
          return makeDomRect(100, 16);
        }
        return makeDomRect(200, 24);
      });

      const selectedTagSet = shallowRef<ReadonlySet<string>>(new Set());
      const excludedTagSet = shallowRef<ReadonlySet<string>>(new Set());
      const fireMod = makeMod('fire_mod', '+#% 火焰傷害', ['fire', 'elemental']);

      const modHost = document.createElement('div');
      document.body.appendChild(modHost);
      mountedHosts.push(modHost);
      const modApp = createApp({
        setup() {
          provideStubFilterAffixListContext({
            selectedTagSet,
            excludedTagSet,
            showModTags: shallowRef(true),
          });
          return () =>
            h(ModItem, {
              mod: fireMod,
              affinity: 'normal',
              isExpanded: false,
              isSelected: false,
            });
        },
      });
      modApp.mount(modHost);
      mountedApps.push(modApp);
      await nextTick();

      // No synchronous onMounted reflow before ResizeObserver fires
      expect(observedTargets).toHaveLength(1);
      expect(tagRectCalls).toBe(0);

      // ResizeObserver initial delivery triggers measurement exactly once
      emitResize(observedTargets[0], 200);
      await nextTick();
      const callsAfterInit = tagRectCalls;
      expect(callsAfterInit).toBeGreaterThan(0);

      // Toggling an unrelated tag ('cold') must NOT trigger re-measurement
      selectedTagSet.value = new Set(['cold']);
      excludedTagSet.value = new Set(['chaos']);
      await nextTick();
      expect(tagRectCalls).toBe(callsAfterInit);

      // Toggling a tag present on this mod ('fire') DOES trigger re-measurement
      excludedTagSet.value = new Set(['fire']);
      await nextTick();
      expect(tagRectCalls).toBeGreaterThan(callsAfterInit);
    });

    it('highlights multiple ModItems and expanded tiers accurately using shared cached searchQuery RegExp', async () => {
      const m1 = makeMod('m1', '+# 最大生命', ['life']);
      const m2 = makeMod('m2', '+#% 最大生命恢復', ['life']);
      const category: RenderedCategoryGroup = {
        affinity: 'normal',
        label: '一般',
        prefixes: [m1, m2],
        suffixes: [],
        all: [],
        hasSplit: true,
        hasOnlyPrefix: true,
        priority: 0,
        totals: { prefixes: 2, suffixes: 0, all: 0 },
      };

      const selectedTagSet = shallowRef<ReadonlySet<string>>(new Set());
      const host = document.createElement('div');
      document.body.appendChild(host);
      mountedHosts.push(host);
      const app = createApp({
        setup() {
          provideStubFilterAffixListContext({
            searchQuery: shallowRef('生命'),
            expandedKeys: shallowRef<ReadonlySet<string>>(new Set(['m1'])),
            selectedTagSet,
            getTierNumber: () => 1,
          });
          return () =>
            h(FilterAffixSection, {
              category,
              expanded: true,
            });
        },
      });
      app.mount(host);
      mountedApps.push(app);
      await nextTick();

      const marks = Array.from(host.querySelectorAll('mark.mod-search-highlight')).map(
        (el) => el.textContent,
      );
      // m1 header + m1 tier + m2 header
      expect(marks).toEqual(['生命', '生命', '生命']);

      // Updating selectedTags to include 'life' updates the tag chip state on matching mods
      selectedTagSet.value = new Set(['life']);
      await nextTick();
      expect(
        host.querySelector('[data-mod-id="m2"] [data-mod-tag="life"]')?.getAttribute('data-active'),
      ).toBe('true');
    });
  });

  describe('4. TierScrollItems pre-parsed view-models and O(1) selectedIds', () => {
    it('does not re-run tier regex parsing when selectedIds changes', async () => {
      const items: tierSlotRegistry.TierDropdownItemSpec[] = [
        {
          id: 't1',
          type: 'tier',
          label: 'T1 (Lv.84) (100 ~ 109)',
          valMin: '100',
          valMax: '109',
          isRange: true,
        },
        {
          id: 't2',
          type: 'tier',
          label: 'T2 (Lv.73) (90 ~ 99)',
          valMin: '90',
          valMax: '99',
          isRange: true,
        },
        {
          id: 't3',
          type: 'tier',
          label: 'T3 (Lv.64) (80 ~ 89)',
          valMin: '80',
          valMax: '89',
          isRange: true,
        },
      ];

      const getTierPartsSpy = vi.spyOn(tierSlotRegistry, 'getTierParts');
      const parseTierTagPartsSpy = vi.spyOn(tierSlotRegistry, 'parseTierTagParts');
      const getTierValuesSpy = vi.spyOn(tierSlotRegistry, 'getTierValues');

      const selectedIds = shallowRef<ReadonlySet<string>>(new Set());
      const host = mountNode(() =>
        h(TierScrollItems, {
          items,
          selectedIds: selectedIds.value,
        }),
      );
      await nextTick();

      // Parsed once per item on initial render (3 items -> 3 calls each)
      expect(getTierPartsSpy).toHaveBeenCalledTimes(3);
      expect(parseTierTagPartsSpy).toHaveBeenCalledTimes(3);
      expect(getTierValuesSpy).toHaveBeenCalledTimes(3);

      // Updating selection highlights rows without re-running regex parsers
      selectedIds.value = new Set(['t1', 't2']);
      await nextTick();

      const rows = host.querySelectorAll<HTMLElement>('[data-slot="tier-row"]');
      expect(rows[0].className).toContain('bg-primary/15');
      expect(rows[1].className).toContain('bg-primary/15');
      expect(rows[2].className).not.toContain('bg-primary/15');

      expect(getTierPartsSpy).toHaveBeenCalledTimes(3);
      expect(parseTierTagPartsSpy).toHaveBeenCalledTimes(3);
      expect(getTierValuesSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('5. SimilarParetoChart hover caching and unique yTicks keys', () => {
    it('does not recompute point titles on hover and produces unique yTicks keys when minY === maxY === 1', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const statText = vi.fn((statId: string) =>
        statId === 'explicit.stat_life' ? '+# to maximum Life' : undefined,
      );
      const translateLine = vi.fn((line: string) => `ZH:${line}`);

      const chart: ParetoChartData = {
        points: [
          {
            id: 'f1',
            label: 'Frontier Craftable',
            axisPrice: 100,
            basePrice: 100,
            listedBasePrice: 70,
            similarity: 1,
            excess: 0,
            craftable: true,
            craftPlan: {
              steps: [
                {
                  kind: 'bench',
                  statId: 'explicit.stat_life',
                  affix: 'prefix',
                  value: 80,
                  min: 70,
                  cost: [{ currency: 'chaos', amount: 30 }],
                  estimated: true,
                },
              ],
              cost: [{ currency: 'chaos', amount: 30 }],
              projection: {
                stats: {},
                properties: {},
                baseline: { stats: {}, properties: {} },
              },
            },
            onFrontier: true,
            x: 0.5,
            y: 1,
          },
          {
            id: 'nf1',
            label: 'Non-Frontier Direct',
            axisPrice: 150,
            basePrice: 150,
            similarity: 1,
            excess: 0,
            craftable: false,
            onFrontier: false,
            x: 1,
            y: 1,
          },
        ],
        frontier: [],
        minAxisPrice: 100,
        midAxisPrice: 120,
        maxAxisPrice: 150,
        minY: 1,
        maxY: 1,
        axisCurrency: 'chaos',
        baseCurrency: 'chaos',
        unpricedCount: 0,
      };
      chart.frontier = [chart.points[0]];

      const host = mountNode(() =>
        h(SimilarParetoChart, {
          chart,
          statText,
          translateLine,
        }),
      );
      await nextTick();

      // No duplicate key warnings even when all 3 yTicks display '100%'
      const duplicateKeyWarnings = warnSpy.mock.calls.filter((args) =>
        String(args[0]).includes('Duplicate keys'),
      );
      expect(duplicateKeyWarnings).toHaveLength(0);

      const initialStatCalls = statText.mock.calls.length;
      const initialTranslateCalls = translateLine.mock.calls.length;
      expect(initialStatCalls).toBeGreaterThan(0);
      expect(initialTranslateCalls).toBeGreaterThan(0);

      // Hovering across points updates the hover readout without re-running pointTitle/craftPlanDetailLines
      const f1 = host.querySelector('[data-pareto-point="f1"]')!;
      const nf1 = host.querySelector('[data-pareto-point="nf1"]')!;
      f1.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await nextTick();
      expect(host.querySelector('[data-similar-pareto-hover]')?.textContent).toContain(
        'Frontier Craftable',
      );
      expect(host.querySelector('[data-similar-pareto-hover]')?.textContent).toContain('70c + 30c');

      nf1.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await nextTick();
      expect(host.querySelector('[data-similar-pareto-hover]')?.textContent).toContain(
        'Non-Frontier Direct',
      );

      expect(statText).toHaveBeenCalledTimes(initialStatCalls);
      expect(translateLine).toHaveBeenCalledTimes(initialTranslateCalls);
    });
  });
});
