// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ResultSimilarMarksAdapter } from '@/entrypoints/content/logic/result-similar-search';
import { resetI18nStateForTests, setActiveDisplayLocale } from '@/utils/i18n';
import type { CraftPlan, SimilarSearchDraft } from '@/utils/similar-item-search';
import { chestDraft, chestResult, englishStatText } from './helpers/similar-search-fixtures';

const COLD = 'explicit.stat_4220027924';

const plan: CraftPlan = {
  steps: [
    {
      kind: 'bench',
      statId: COLD,
      affix: 'suffix',
      value: 20,
      min: 16,
      cost: [{ currency: 'chaos', amount: 20 }],
      estimated: true,
    },
  ],
  cost: [{ currency: 'chaos', amount: 20 }],
  projection: {
    stats: { 'pseudo.pseudo_total_elemental_resistance': 30 },
    properties: {},
    baseline: { stats: { 'pseudo.pseudo_total_elemental_resistance': 10 }, properties: {} },
  },
};

function mountRow(id: string) {
  document.body.innerHTML = `
    <div id="trade">
      <div class="results">
        <div class="resultset">
          <div class="row" data-id="${id}">
            <div class="left"></div>
            <div class="middle">
              <div class="item-mod"><span data-field="stat.explicit.stat_3372524247">+10% to Fire Resistance</span></div>
              <div class="item-mod"><span data-field="stat.explicit.stat_3299347043">+90 to maximum Life</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

const draft: SimilarSearchDraft = chestDraft();

function view(craftPlan?: CraftPlan) {
  return {
    draft,
    englishStatText,
    batch: {
      key: 'craft-1',
      kind: 'craft' as const,
      stepIndex: 1,
      total: 1,
      inexact: false,
      results: [
        {
          id: 'r1',
          entry: chestResult('r1', { life: 90, fire: 10 }),
          similarity: 0.95,
          excess: 0,
          marks: {
            'pseudo.pseudo_total_life': 'met' as const,
            'pseudo.pseudo_total_elemental_resistance': craftPlan
              ? ('craftable' as const)
              : ('missing' as const),
          },
          ...(craftPlan ? { craftPlan } : {}),
        },
      ],
    },
  };
}

describe('結果列：Craft Plan 標章與 craftable 詞綴標記', () => {
  beforeEach(() => {
    resetI18nStateForTests();
    setActiveDisplayLocale('en');
    document.head.innerHTML = '';
  });
  afterEach(() => resetI18nStateForTests());

  it('靠加工才達標的詞綴行標記 craftable（不是紅色 missing），標章附簡短加工標籤，懸停顯示步驟與成本', () => {
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    adapter.setView(view(plan));

    const fire = document.querySelector(
      '[data-field="stat.explicit.stat_3372524247"]',
    )!.parentElement!;
    expect(fire.getAttribute('data-poexd-similar-mark')).toBe('craftable');
    const badge = document.querySelector<HTMLElement>('.poexd-similar-badge')!;
    expect(badge.textContent).toBe('Similar 95% · Bench');
    expect(badge.getAttribute('data-craft')).toBe('true');
    expect(badge.getAttribute('title')).toBe(
      [
        'Craft Plan',
        '1. Crafting Bench: +16–20% to Cold Resistance (suffix) · 20 Chaos',
        'Craft cost: 20 Chaos (estimated)',
      ].join('\n'),
    );
    expect(
      document.getElementById('poexd-result-similar-search-marks-style')?.textContent,
    ).toContain('="craftable"');
  });

  it('中文介面以面板共用的詞綴翻譯顯示加工步驟（ADR-0011），數值範圍保留', () => {
    setActiveDisplayLocale('zh-TW');
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    const translateLine = (line: string) =>
      line === '+20% to Cold Resistance' ? '+20% 冰冷抗性' : undefined;
    adapter.setView({ ...view(plan), translateLine });
    const title = document
      .querySelector<HTMLElement>('.poexd-similar-badge')!
      .getAttribute('title');
    expect(title).toContain('+16–20% 冰冷抗性');
    expect(title).not.toContain('Cold Resistance');
  });

  it('重做工藝：提示標出被洗掉的工藝現值，與保證值起算的新範圍', () => {
    setActiveDisplayLocale('zh-TW');
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    const recraft: CraftPlan = {
      ...plan,
      steps: [
        {
          kind: 'bench',
          statId: COLD,
          fromStatId: COLD,
          fromValue: 18,
          affix: 'suffix',
          value: 29,
          min: 29,
          max: 35,
          cost: [
            { currency: 'scour', amount: 1 },
            { currency: 'chaos', amount: 20 },
          ],
        },
      ],
    };
    adapter.setView({ ...view(recraft), translateLine: () => undefined });
    const badge = document.querySelector<HTMLElement>('.poexd-similar-badge')!;
    expect(badge.textContent).toBe('相似 95% · 重做工藝');
    expect(badge.getAttribute('title')).toContain(
      '1. 洗掉工藝詞綴「+18% to Cold Resistance」，重做：+29–35% to Cold Resistance（後綴）',
    );
  });

  it('重做工藝讀不到被洗掉工藝的數值時，不顯示原始的 # 模板', () => {
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    const recraft: CraftPlan = {
      ...plan,
      steps: [{ ...plan.steps[0], fromStatId: COLD, value: 29, min: 29, max: 35 }],
    };
    adapter.setView(view(recraft));
    const title = document
      .querySelector<HTMLElement>('.poexd-similar-badge')!
      .getAttribute('title')!;
    expect(title).toContain('"to Cold Resistance"');
    expect(title).not.toContain('#');
  });

  it('翻譯不到的詞綴退回英文寫法', () => {
    setActiveDisplayLocale('zh-TW');
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    adapter.setView({ ...view(plan), translateLine: () => undefined });
    const title = document
      .querySelector<HTMLElement>('.poexd-similar-badge')!
      .getAttribute('title');
    expect(title).toContain('+16–20% to Cold Resistance');
  });

  it('直接可用的物品維持原本的標章，沒有加工提示', () => {
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    adapter.setView(view(plan));
    adapter.setView(view());
    const badge = document.querySelector<HTMLElement>('.poexd-similar-badge')!;
    expect(badge.textContent).toBe('Similar 95%');
    expect(badge.hasAttribute('data-craft')).toBe(false);
    expect(badge.hasAttribute('title')).toBe(false);
    const fire = document.querySelector(
      '[data-field="stat.explicit.stat_3372524247"]',
    )!.parentElement!;
    expect(fire.getAttribute('data-poexd-similar-mark')).toBe('missing');
  });

  it('催化劑步驟與官方工藝台的各種通貨都有可讀的名稱', () => {
    mountRow('r1');
    const adapter = new ResultSimilarMarksAdapter(document);
    adapter.setView(
      view({
        ...plan,
        steps: [
          {
            kind: 'catalyst',
            value: 20,
            cost: [{ currency: 'prismatic-catalyst', amount: 20 }],
            estimated: true,
          },
          { ...plan.steps[0], cost: [{ currency: 'alch', amount: 2 }], estimated: undefined },
        ],
        cost: [
          { currency: 'prismatic-catalyst', amount: 20 },
          { currency: 'alch', amount: 2 },
        ],
      }),
    );
    const badge = document.querySelector<HTMLElement>('.poexd-similar-badge')!;
    expect(badge.textContent).toBe('Similar 95% · Catalyst+Bench');
    expect(badge.getAttribute('title')).toBe(
      [
        'Craft Plan',
        '1. Apply catalysts to 20% quality · 20 Prismatic Catalyst',
        '2. Crafting Bench: +16–20% to Cold Resistance (suffix) · 2 Alchemy',
        'Craft cost: 20 Prismatic Catalyst + 2 Alchemy (estimated)',
      ].join('\n'),
    );
  });
});
