// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  createResultTranslator,
  RESULT_MOD_ENGLISH_SUBTITLE_CLASS,
  type ResultTranslatorData,
} from '@/utils/market-result-translator';

const BASE_DATA: ResultTranslatorData = {
  modLines: {
    '3837707023': [['Minions have {0:+d}% to Chaos Resistance', '召喚物{0:+d}%混沌抗性']],
    '2639966148': [['Minions Revive {0:d}% faster', '召喚物的復甦速度加快{0:d}%']],
    '777777': [['Chaos Resistance', '混沌抗性']],
    '888888': [['Chaos\nHits ignore Resistance', '混沌命中無視抗性']],
    '999999': [
      [
        'Minions Revive {0:d}% faster\nMinions have {1:+d}% to Chaos Resistance',
        '召喚物的復甦速度加快{0:d}%\n召喚物{1:+d}%混沌抗性',
      ],
    ],
  },
  tradeStats: {
    en: {
      'skill.summon_skeleton_warrior': 'Grants Skill: Level # Skeletal Warrior Minion',
    },
    localized: {
      'skill.summon_skeleton_warrior': '賦予技能: 等級 # 骷髏戰士召喚物',
    },
  },
  items: {},
  labels: {
    'Energy Shield': '能量護盾',
    'Critical Hit Chance': '暴擊率',
    'Elemental Damage': '元素傷害',
    'Physical Damage': '物理傷害',
    'Chaos Damage': '混沌傷害',
    'Reload Time': '重新載入時間',
    'Block chance': '格擋機率',
    Physical: '物理',
    Chaos: '混沌',
    Damage: '傷害',
    Reload: '重新載入',
    Time: '時間',
    Block: '格擋',
    Melee: '近戰',
    'Parried enemies take more damage.': '被招架的敵人承受更多傷害。',
  },
};

describe('createResultTranslator — PoE 2 stat keyword spans', () => {
  it('translates stats with adjacent <span class="keyword"> spans and Vue empty text anchors without trailing spaces', () => {
    document.body.innerHTML = `
      <div class="item-mod">
        <span data-field="stat.explicit.stat_3837707023" class="s lc"><span><span class="keyword" keyword="Minion">Minions</span> have +18% to <span class="keyword" keyword="Chaos">Chaos</span> <span class="keyword" keyword="Resistances">Resistance</span></span></span>
      </div>
      <div class="item-mod">
        <span data-field="stat.explicit.stat_2639966148" class="s lc"><span><span class="keyword" keyword="Minion">Minions</span> <span class="keyword" keyword="Reviving">Revive</span> 50% faster</span></span>
      </div>
    `;
    // 模擬 pathofexile2.com Vue 3 片段在前後插入的空文字錨點
    const chaosSpan = document.querySelector(
      '[data-field="stat.explicit.stat_3837707023"] > span',
    )!;
    const leadingAnchor = document.createTextNode('');
    chaosSpan.insertBefore(leadingAnchor, chaosSpan.firstChild);

    const translator = createResultTranslator(BASE_DATA, { resultBilingual: true });
    translator.translate(document.body);

    const chaosField = document.querySelector('[data-field="stat.explicit.stat_3837707023"]')!;
    const reviveField = document.querySelector('[data-field="stat.explicit.stat_2639966148"]')!;

    expect(chaosField.textContent).toBe('召喚物+18%混沌抗性');
    expect(reviveField.textContent).toBe('召喚物的復甦速度加快50%');
    expect(leadingAnchor.data).toBe('');
    // 譯文寫在 .keyword 外的純文字節點，所有 .keyword 皆為空，避免整行誤套底線與手形游標
    expect(Array.from(chaosField.querySelectorAll('.keyword')).map((el) => el.textContent)).toEqual(
      ['', '', ''],
    );
    expect(
      Array.from(reviveField.querySelectorAll('.keyword')).map((el) => el.textContent),
    ).toEqual(['', '']);

    const subtitles = Array.from(
      document.querySelectorAll(`.${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}`),
    ).map((el) => el.textContent);
    expect(subtitles).toEqual([
      'Minions have +18% to Chaos Resistance',
      'Minions Revive 50% faster',
    ]);
  });

  it('translates multiline <br> stat mods containing adjacent <span class="keyword"> spans per line', () => {
    document.body.innerHTML = `
      <div class="item-mod">
        <span data-field="stat.explicit.stat_999999" class="s lc"><span><span class="keyword">Minions</span> <span class="keyword">Revive</span> 50% faster</span><br><span><span class="keyword">Minions</span> have +18% to <span class="keyword">Chaos</span> <span class="keyword">Resistance</span></span></span>
      </div>
    `;

    const translator = createResultTranslator(BASE_DATA);
    translator.translate(document.body);

    const field = document.querySelector('[data-field="stat.explicit.stat_999999"]')!;
    expect(field.querySelector('br')).not.toBeNull();
    const lines = Array.from(field.children)
      .filter((el) => el.tagName === 'SPAN')
      .map((el) => el.textContent);
    expect(lines).toEqual(['召喚物的復甦速度加快50%', '召喚物+18%混沌抗性']);
  });

  it('keeps spacing intact for Grants Skill stats with and without colon separators', () => {
    document.body.innerHTML = `
      <div class="item-property">
        <span id="colon" data-field="stat.skill.summon_skeleton_warrior" class="s lc"><span>Grants Skill</span>: <span class="keyword">Level 17 Skeletal Warrior Minion</span></span>
      </div>
      <div class="item-property">
        <span id="space" data-field="stat.skill.summon_skeleton_warrior" class="s lc"><span>Grants Skill</span> <span class="keyword">Level 9 Skeletal Warrior Minion</span></span>
      </div>
    `;

    const translator = createResultTranslator(BASE_DATA);
    translator.translate(document.body);

    expect(document.getElementById('colon')!.textContent).toBe('賦予技能: 等級 17 骷髏戰士召喚物');
    expect(document.getElementById('colon')!.querySelector('.keyword')?.textContent).toBe(
      '等級 17 骷髏戰士召喚物',
    );
    expect(document.getElementById('space')!.textContent).toBe('賦予技能 等級 9 骷髏戰士召喚物');
    expect(document.getElementById('space')!.querySelector('.keyword')?.textContent).toBe(
      '等級 9 骷髏戰士召喚物',
    );
  });

  it('places merged text outside .keyword even for keyword-only lines and descriptions, while keeping single standalone keywords', () => {
    document.body.innerHTML = `
      <div class="item-property">
        <span id="prop" data-field="es" class="s lc"><span><span class="keyword">Energy Shield</span></span>: <span>54</span></span>
      </div>
      <div class="item-mod">
        <span id="kw-only" data-field="stat.explicit.stat_777777" class="s lc"><span><span class="keyword">Chaos</span> <span class="keyword">Resistance</span></span></span>
      </div>
      <div class="item-popup__desc-text">
        <span id="desc" class="lc"><span class="keyword">Parried</span> enemies take more damage.</span>
      </div>
    `;

    const translator = createResultTranslator(BASE_DATA);
    translator.translate(document.body);

    // 單一獨立關鍵字保留在原本的 .keyword 內
    expect(document.getElementById('prop')!.querySelector('.keyword')?.textContent).toBe(
      '能量護盾',
    );

    // 多關鍵字合併時寫在中間的非 .keyword 文字節點，所有 .keyword 清空
    const kwOnly = document.getElementById('kw-only')!;
    expect(kwOnly.textContent).toBe('混沌抗性');
    expect(Array.from(kwOnly.querySelectorAll('.keyword')).map((el) => el.textContent)).toEqual([
      '',
      '',
    ]);

    const desc = document.getElementById('desc')!;
    expect(desc.textContent).toBe('被招架的敵人承受更多傷害。');
    expect(desc.querySelector('.keyword')?.textContent).toBe('');
  });

  it('keeps collapsed multiline translations before <br> even when only the second line has plain text', () => {
    document.body.innerHTML = `
      <div class="item-mod">
        <span data-field="stat.explicit.stat_888888" class="s lc"><span><span class="keyword">Chaos</span></span><br><span>Hits ignore Resistance</span></span>
      </div>
    `;

    const translator = createResultTranslator(BASE_DATA);
    translator.translate(document.body);

    const field = document.querySelector('[data-field="stat.explicit.stat_888888"]')!;
    const spans = Array.from(field.children).filter((el) => el.tagName === 'SPAN');
    expect(spans.map((el) => el.textContent)).toEqual(['混沌命中無視抗性', '']);
  });

  it('merges PoE 2 property labels split across <span class="keyword"> spans without half-translations or stray spaces', () => {
    document.body.innerHTML = `
      <div class="item-property"><span id="crit" data-field="crit" class="s lc"><span><span class="keyword" keyword="Critical">Critical Hit</span> Chance</span>: <span>10.00%</span></span></div>
      <div class="item-property"><span id="edamage" data-field="edamage" class="s lc"><span><span class="keyword" keyword="ElementalDamage">Elemental</span> Damage</span>: <span>62-128</span>, <span>1-107</span></span></div>
      <div class="item-property"><span id="pdamage" data-field="pdamage" class="s lc"><span><span class="keyword" keyword="Physical">Physical</span> Damage</span>: <span>172-286</span></span></div>
      <div class="item-property"><span id="cdamage" data-field="cdamage" class="s lc"><span><span class="keyword" keyword="Chaos">Chaos</span> Damage</span>: <span>19-29</span></span></div>
      <div class="item-property"><span id="reload" data-field="reload_time" class="s lc"><span><span class="keyword" keyword="Reload">Reload</span> Time</span>: <span>0.85</span></span></div>
      <div class="item-property"><span id="block" data-field="block" class="s lc"><span><span class="keyword" keyword="Block">Block</span> chance</span>: <span>26%</span></span></div>
      <div class="gem-popup__tags"><span class="keyword">Melee</span>, <span class="keyword">Physical</span></div>
    `;

    const translator = createResultTranslator(BASE_DATA);
    translator.translate(document.body);
    // 重複執行應保持冪等
    translator.translate(document.body);

    expect(document.getElementById('crit')!.textContent).toBe('暴擊率: 10.00%');
    expect(document.getElementById('crit')!.querySelector('.keyword')?.textContent).toBe('');
    expect(document.getElementById('edamage')!.textContent).toBe('元素傷害: 62-128, 1-107');
    expect(document.getElementById('pdamage')!.textContent).toBe('物理傷害: 172-286');
    expect(document.getElementById('cdamage')!.textContent).toBe('混沌傷害: 19-29');
    expect(document.getElementById('reload')!.textContent).toBe('重新載入時間: 0.85');
    expect(document.getElementById('block')!.textContent).toBe('格擋機率: 26%');

    // 逗號分隔的多關鍵字標籤不應合併進逗號節點，維持各自獨立的 .keyword span
    const gemTags = Array.from(document.querySelectorAll('.gem-popup__tags .keyword')).map(
      (el) => el.textContent,
    );
    expect(gemTags).toEqual(['近戰', '物理']);
  });
});
