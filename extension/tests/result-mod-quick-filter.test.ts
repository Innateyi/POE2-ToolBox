// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResultEnhancementHost } from '@/entrypoints/content/logic/result-enhancement-pipeline';
import {
  RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS,
  RESULT_MOD_QUICK_FILTER_HOST_CLASS,
} from '@/entrypoints/content/logic/result-enhancement-styles';
import { resetI18nStateForTests } from '@/utils/i18n';
import {
  createFakeHostHarness,
  makePrefs,
  makeRowHtml,
  mountTradeDom,
} from './helpers/result-enhancement-harness';

/** 官方 PoE2 卡片：「賦予技能」欄位直接掛在整張卡片的內容容器下，詞綴則各自包一層 */
const SKILL_AND_MODS_HTML = `
  <div class="item-popup__content">
    <span class="s lc item-popup__property--skill" data-field="stat.skill.blazing_glare">Grants Skill: Level 18 Blazing Glare</span>
    <div class="explicitMod"><span class="s" data-field="stat.explicit.stat_3299347043">+65 to maximum Life</span></div>
    <div class="explicitMod"><span class="s" data-field="stat.explicit.stat_4220027924">+32% to Fire Resistance</span></div>
  </div>
`;

describe('ResultModQuickFilterAdapter host 判定', () => {
  let activeHost: ResultEnhancementHost | undefined;

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    activeHost = undefined;
  });

  afterEach(() => {
    activeHost?.cleanup();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('欄位的父層同時容納其他詞綴時不注入，避免整張卡片內容被當成一列', async () => {
    const harness = createFakeHostHarness();
    activeHost = harness.host;
    mountTradeDom(makeRowHtml('skill', { modsHtml: SKILL_AND_MODS_HTML }));
    await harness.host.applyPreferences(makePrefs({ enableResultModQuickFilter: true }));

    const content = document.querySelector('.item-popup__content')!;
    expect(content.classList.contains(RESULT_MOD_QUICK_FILTER_HOST_CLASS)).toBe(false);
    expect(content.querySelector(`:scope > .${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).toBeNull();

    const hosts = Array.from(document.querySelectorAll(`.${RESULT_MOD_QUICK_FILTER_HOST_CLASS}`));
    expect(hosts.map((host) => host.className.split(' ')[0])).toEqual([
      'explicitMod',
      'explicitMod',
    ]);
    expect(
      Array.from(document.querySelectorAll(`.${RESULT_MOD_QUICK_FILTER_ACTIONS_CLASS}`)).map(
        (actions) => actions.getAttribute('data-poexd-stat-id'),
      ),
    ).toEqual(['explicit.stat_3299347043', 'explicit.stat_4220027924']);
  });
});
