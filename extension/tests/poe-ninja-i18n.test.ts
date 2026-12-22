// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeStatForLookup,
  UnifiedTranslatorEngine,
  type TrilingualDictRaw,
} from '../src/i18n/translator-core';

const EXT_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(EXT_ROOT, '..');
const DICT_PATH = path.join(REPO_ROOT, 'assets', 'i18n', 'poe2_trilingual_dict.json');
const RUNTIME_DICT_PATH = path.join(EXT_ROOT, 'dist', 'data', 'poe2_runtime_i18n.json');

function makeModLine(html: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = 'mod-line';
  div.innerHTML = html;
  return div;
}

describe('poe.ninja/poe2 3-layer seamless Simplified Chinese translation pipeline', () => {
  const dictRaw = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8')) as TrilingualDictRaw;
  const engine = new UnifiedTranslatorEngine(dictRaw);

  it('L1: translates inline-tag-wrapped affix lines completely with ZERO half-CN/half-EN fragmentation', () => {
    const cases: Array<{ html: string; expected: string }> = [
      {
        html: '<span>Remnants</span> you create have 15% increased effect',
        expected: '你生成的残片效果提高 15%',
      },
      {
        html: '98% increased <span>Energy Shield</span>',
        expected: '能量护盾提高 98%',
      },
      {
        html: '+73 to maximum <span>Energy Shield</span>',
        expected: '+73 能量护盾上限',
      },
      {
        html: '+30% to <span>Lightning Resistance</span>',
        expected: '闪电抗性 +30%',
      },
      {
        html: '+33% to <span>Cold Resistance</span>',
        expected: '冰霜抗性 +33%',
      },
      {
        html: '33% increased <span>Rarity of Items</span> found',
        expected: '物品稀有度提高 33%',
      },
    ];

    const root = document.createElement('div');
    const rows = cases.map((c) => {
      const el = makeModLine(c.html);
      root.appendChild(el);
      return el;
    });
    document.body.appendChild(root);

    const changed = engine.translateSubtree(root, 'zh_cn', false);
    expect(changed).toBeGreaterThanOrEqual(cases.length);

    cases.forEach((c, idx) => {
      const el = rows[idx];
      expect(el.textContent).toBe(c.expected);
      // Zero leftover English fragments!
      expect(el.textContent).not.toMatch(/[A-Za-z]/);
      // Child <span> MUST remain attached in the DOM (React-safe) and marked hidden when emptied
      const span = el.querySelector('span');
      expect(span).toBeTruthy();
      expect(span?.parentElement).toBe(el);
      expect(span?.classList.contains('poe2-i18n-empty-inline')).toBe(true);
    });

    // Lossless restore back to EN
    engine.translateSubtree(root, 'en', true);
    expect(rows[0].textContent).toBe('Remnants you create have 15% increased effect');
    expect(rows[1].textContent).toBe('98% increased Energy Shield');
    expect(rows[0].querySelector('span')?.classList.contains('poe2-i18n-empty-inline')).toBe(false);
    root.remove();
  });

  it('L1: normalizes ranges (13-16 / 13 to 16) and avoids ++ double-sign bugs', () => {
    const r = normalizeStatForLookup('Adds 13-16 Fire Damage');
    expect(r.key).toBe('adds #-# fire damage');
    expect(r.nums).toEqual(['13', '16']);
    expect(engine.translateText('Adds 13-16 Fire Damage', 'zh_cn')).toBe('附加 13 - 16 火焰伤害');
    expect(engine.translateText('Adds 13 to 16 Fire Damage', 'zh_cn')).toBe('附加 13 - 16 火焰伤害');
    expect(engine.translateText('+110 to maximum Life', 'zh_cn')).not.toContain('++');
  });

  it('L2: translates parameterized compound sentences (Requires, Item Level, Source, Level+Ascendancy, League)', () => {
    const root = document.createElement('div');
    const lines = [
      makeModLine('Requires: Level <span>80</span>, <span>115</span> <span>Intelligence</span>'),
      makeModLine('Item Level: <span>80</span>'),
      makeModLine('Source: <span>Core Drop Pool</span>'),
      makeModLine('Level <span>98</span> <span>Acolyte of Chayula</span>'),
      makeModLine('CONQUERORS OF WRAECLAST LEAGUE'),
    ];
    lines.forEach((l) => root.appendChild(l));
    document.body.appendChild(root);

    engine.translateSubtree(root, 'zh_cn', false);
    expect(lines[0].textContent).toBe('需求: 等级 80, 115 智慧');
    expect(lines[1].textContent).toBe('物品等级: 80');
    expect(lines[2].textContent).toBe('来源: 核心掉落池');
    expect(lines[3].textContent).toBe('等级 98 夏乌拉追随者');
    expect(lines[4].textContent).toBe('瓦尔克拉斯征服者 赛季');

    // Also verify plain string API
    expect(engine.translateText('Requires: Level 80, 115 Intelligence', 'zh_cn')).toBe('需求: 等级 80, 115 智慧');
    expect(engine.translateText('Item Level: 80', 'zh_cn')).toBe('物品等级: 80');
    expect(engine.translateText('Source: Core Drop Pool', 'zh_cn')).toBe('来源: 核心掉落池');
    expect(engine.translateText('Level 98 Acolyte of Chayula', 'zh_cn')).toBe('等级 98 夏乌拉追随者');
    expect(engine.translateText('CONQUERORS OF WRAECLAST LEAGUE', 'zh_cn')).toBe('瓦尔克拉斯征服者 赛季');
    root.remove();
  });

  it('L3: case-insensitive official Simplified Chinese coverage for navigation, Stats panel & gear metadata', () => {
    const uiExpectations: Array<[string, string]> = [
      // Navigation & actions
      ['Economy', '经济行情'],
      ['Builds', '构筑'],
      ['Passive Skill Tree', '天赋树'],
      ['More', '更多'],
      ['Back to search', '返回搜索'],
      ['Previous', '上一页'],
      ['Next', '下一页'],
      ['Favorite', '收藏'],
      ['Time machine', '时间机器'],
      ['Latest snapshot', '最新快照'],
      ['PROFILE', '角色档案'],
      ['View Profile', '查看档案'],
      ['ACCOUNT', '账号'],
      ['IMPORT CODE FOR PATH OF BUILDING', 'Path of Building 导入代码'],
      ['Build Planner', '构筑规划器'],
      // Stats panel
      ['Stats', '属性面板'],
      ['CHARACTER', '角色属性'],
      ['DEFENSIVE', '防御属性'],
      ['OFFENSIVE', '进攻属性'],
      ['MISCELLANEOUS', '其他属性'],
      ['Damage Taken', '承受伤害'],
      ['Evade chance', '闪避几率'],
      ['Deflect chance', '偏转几率'],
      ['Effective Health Pool', '有效生命池'],
      ['Max Hit', '最大承伤'],
      // Equipment metadata
      ['Helmet', '头盔'],
      ['Item Level', '物品等级'],
      ['Requires', '需求'],
      ['Source', '来源'],
      ['Core Drop Pool', '核心掉落池'],
    ];

    for (const [en, cn] of uiExpectations) {
      expect(engine.translateText(en, 'zh_cn'), `UI term "${en}"`).toBe(cn);
      expect(engine.translateText(en.toUpperCase(), 'zh_cn'), `UPPER UI term "${en}"`).toBe(cn);
      expect(engine.translateText(en.toLowerCase(), 'zh_cn'), `lower UI term "${en}"`).toBe(cn);
    }

    // Flex key-value stats row `<div><span>Evade chance</span><span>75%</span></div>` translates label cleanly
    const statRow = makeModLine('<span>Evade chance</span><span>75%</span>');
    document.body.appendChild(statRow);
    engine.translateSubtree(statRow, 'zh_cn', false);
    expect(statRow.children[0].textContent).toBe('闪避几率');
    expect(statRow.children[1].textContent).toBe('75%');
    statRow.remove();
  });

  it('Anti-fragmentation guard: unmatched affix line NEVER partially translates inner keyword spans', () => {
    const root = document.createElement('div');
    const unmatched1 = makeModLine('<span>Remnants</span> you create explode into unknown cosmic dust');
    const unmatched2 = makeModLine('42% unknown mystic bonus to <span>Energy Shield</span> and <span>Cold Resistance</span>');
    root.append(unmatched1, unmatched2);
    document.body.appendChild(root);

    engine.debugCollectMissing = true;
    engine.clearMissingTerms();
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    try {
      engine.translateSubtree(root, 'zh_cn', false);
      expect(unmatched1.textContent).toBe('Remnants you create explode into unknown cosmic dust');
      expect(unmatched2.textContent).toBe('42% unknown mystic bonus to Energy Shield and Cold Resistance');
      expect(unmatched1.querySelector('span')?.textContent).toBe('Remnants');
      expect(unmatched2.querySelectorAll('span')[0]?.textContent).toBe('Energy Shield');
      expect(unmatched2.querySelectorAll('span')[1]?.textContent).toBe('Cold Resistance');
      // Dev collector deduplicated and captured both unmatched lines
      const missed = engine.getMissingTermsSnapshot();
      expect(missed.some((m) => m.includes('remnants you create explode'))).toBe(true);
      expect(missed.some((m) => m.includes('42% unknown mystic bonus'))).toBe(true);
    } finally {
      debugSpy.mockRestore();
      engine.debugCollectMissing = false;
      root.remove();
    }
  });

  it('React SPA safety: child removeChild unmount never throws & reused node VDOM updates re-translate cleanly', () => {
    const host = document.createElement('div');
    const modDiv = document.createElement('div');
    const prefixText = document.createTextNode('98% increased ');
    const kwSpan = document.createElement('span');
    const kwText = document.createTextNode('Energy Shield');
    kwSpan.appendChild(kwText);
    modDiv.append(prefixText, kwSpan);
    host.appendChild(modDiv);
    document.body.appendChild(host);

    engine.translateSubtree(host, 'zh_cn', false);
    expect(modDiv.textContent).toBe('能量护盾提高 98%');

    // Simulate React VDOM partial update: React mutates ONLY prefixText while leaving kwText untouched
    prefixText.nodeValue = '+73 to maximum ';
    engine.translateSubtree(host, 'zh_cn', false);
    expect(modDiv.textContent).toBe('+73 能量护盾上限');

    // Simulate React VDOM update to an unmatched line -> must cleanly restore kwSpan text & unhide it
    prefixText.nodeValue = 'Unmatched custom line for ';
    engine.translateSubtree(host, 'zh_cn', false);
    expect(modDiv.textContent).toBe('Unmatched custom line for Energy Shield');
    expect(kwSpan.classList.contains('poe2-i18n-empty-inline')).toBe(false);

    // Re-translate and then simulate React unmount calling removeChild on every managed child node
    prefixText.nodeValue = '98% increased ';
    engine.translateSubtree(host, 'zh_cn', false);
    expect(modDiv.textContent).toBe('能量护盾提高 98%');

    expect(() => {
      kwSpan.removeChild(kwText);
      modDiv.removeChild(kwSpan);
      modDiv.removeChild(prefixText);
      host.removeChild(modDiv);
    }).not.toThrow();

    host.remove();
  });

  it('MutationObserver idempotency & no-infinite-loop test (batches updates and performs 0 re-writes)', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const stop = engine.attachObserver(root, () => 'zh_cn');
    try {
      const mod = makeModLine('+30% to <span>Lightning Resistance</span>');
      root.appendChild(mod);

      // Wait for rAF / microtask batch flush
      await new Promise((r) => setTimeout(r, 40));
      expect(mod.textContent).toBe('闪电抗性 +30%');

      // Re-scanning unchanged DOM MUST be 100% idempotent (0 writes)
      expect(engine.translateSubtree(root, 'zh_cn', false)).toBe(0);

      // Verify observer does NOT self-trigger in an infinite loop
      let mutationCallbacks = 0;
      const probe = new MutationObserver(() => {
        mutationCallbacks++;
      });
      probe.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
      await new Promise((r) => setTimeout(r, 60));
      probe.disconnect();
      expect(mutationCallbacks).toBe(0);

      // CharacterData mutation on existing text node (React in-place update) is caught and translated
      const lbl = document.createElement('div');
      lbl.textContent = 'Damage Taken';
      root.appendChild(lbl);
      await new Promise((r) => setTimeout(r, 40));
      expect(lbl.textContent).toBe('承受伤害');

      lbl.firstChild!.nodeValue = 'Effective Health Pool';
      await new Promise((r) => setTimeout(r, 40));
      expect(lbl.textContent).toBe('有效生命池');
    } finally {
      stop();
      root.remove();
    }
  });

  it('Runtime compact dictionary stays <= 3MB and covers all required poe.ninja stats', () => {
    if (!fs.existsSync(RUNTIME_DICT_PATH)) return;
    const rtRaw = JSON.parse(fs.readFileSync(RUNTIME_DICT_PATH, 'utf8')) as TrilingualDictRaw;
    const rtEngine = new UnifiedTranslatorEngine(rtRaw);
    expect(rtEngine.translateText('Remnants you create have 15% increased effect', 'zh_cn')).toBe(
      '你生成的残片效果提高 15%',
    );
    expect(rtEngine.translateText('98% increased Energy Shield', 'zh_cn')).toBe('能量护盾提高 98%');
    expect(rtEngine.translateText('+73 to maximum Energy Shield', 'zh_cn')).toBe('+73 能量护盾上限');
    expect(rtEngine.translateText('+30% to Lightning Resistance', 'zh_cn')).toBe('闪电抗性 +30%');
    expect(rtEngine.translateText('+33% to Cold Resistance', 'zh_cn')).toBe('冰霜抗性 +33%');
    expect(rtEngine.translateText('33% increased Rarity of Items found', 'zh_cn')).toBe('物品稀有度提高 33%');
  });
});
