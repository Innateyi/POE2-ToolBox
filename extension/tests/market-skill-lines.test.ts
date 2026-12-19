// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createResultTranslator } from '@/utils/market-result-translator';
import {
  skillTemplatePairs,
  splitSkillTranslation,
  translateSkillByLabels,
} from '@/utils/market-skill-lines';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('賦予技能行的句型', () => {
  it('從 trade-stats 衍生無等級與無冒號寫法', () => {
    expect(skillTemplatePairs('Grants Skill: Level # Parry', '賦予技能: 等級 # 招架')).toEqual([
      ['Grants Skill: Level {0:d} Parry', '賦予技能: 等級 {0:d} 招架'],
      ['Grants Skill Level {0:d} Parry', '賦予技能 等級 {0:d} 招架'],
      ['Grants Skill: Parry', '賦予技能: 招架'],
      ['Grants Skill Parry', '賦予技能 招架'],
    ]);
  });

  it('結尾帶括號的技能與其他詞綴一樣多衍生去掉括號的寫法', () => {
    expect(skillTemplatePairs('Grants Skill: Foo (Bar)', '賦予技能: 福 (巴)')).toEqual([
      ['Grants Skill: Foo (Bar)', '賦予技能: 福 (巴)'],
      ['Grants Skill Foo (Bar)', '賦予技能 福 (巴)'],
      ['Grants Skill: Foo', '賦予技能: 福'],
      ['Grants Skill Foo', '賦予技能 福'],
    ]);
  });

  it('labels 退回沿用原本的分隔，缺任何一段就不翻', () => {
    const labels = { 'Grants Skill': '賦予技能', Level: '等級', 'Shield Wall': '盾牆' };
    expect(translateSkillByLabels('Grants Skill: Level 3 Shield Wall', labels)).toBe(
      '賦予技能: 等級 3 盾牆',
    );
    expect(translateSkillByLabels('Grants Skill Shield Wall', labels)).toBe('賦予技能 盾牆');
    expect(translateSkillByLabels('Grants Skill Level 3 Unknown', labels)).toBeNull();
  });

  it('只有兩個節點時在第一個空白切段', () => {
    expect(splitSkillTranslation(2, '賦予技能 等級 9 冰霜淨化')).toEqual([
      '賦予技能',
      '等級 9 冰霜淨化',
    ]);
    expect(splitSkillTranslation(3, '賦予技能: 等級 9 冰霜淨化')).toBeNull();
    expect(splitSkillTranslation(2, '賦予技能')).toBeNull();
  });
});

describe('createResultTranslator：賦予技能行', () => {
  it('poe-next 拿掉冒號的賦予技能列（2026-12-12 國際服）仍以市集寫法翻譯，結果也不帶冒號', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <span data-field="stat.skill.summon_skeleton_warrior" class="s lc item-popup__property--skill"><img class="lci"><span>Grants Skill</span> <span class="keyword">Level 9 Skeletal Warrior Minion</span></span>
        <span data-field="stat.skill.new_unlisted_skill" class="s lc item-popup__property--skill"><img class="lci"><span>Grants Skill</span> <span class="keyword">Level 3 Shield Wall</span></span>
      </div>`;
    createResultTranslator({
      modLines: {},
      items: {},
      tradeStats: {
        en: { 'skill.summon_skeleton_warrior': 'Grants Skill: Level # Skeletal Warrior Minion' },
        localized: { 'skill.summon_skeleton_warrior': '賦予技能: 等級 # 骷髏戰士召喚物' },
      },
      labels: { 'Grants Skill': '賦予技能', Level: '等級', 'Shield Wall': '盾牆' },
    }).translate(document.body);
    const field = document.querySelector('[data-field="stat.skill.summon_skeleton_warrior"]')!;
    expect(field.textContent).toBe('賦予技能 等級 9 骷髏戰士召喚物');
    expect(field.querySelector('.keyword')?.textContent).toBe('等級 9 骷髏戰士召喚物');
    // 尚不在 trade-stats 的技能退回 labels，同樣不補冒號
    expect(
      document.querySelector('[data-field="stat.skill.new_unlisted_skill"]')!.textContent,
    ).toBe('賦予技能 等級 3 盾牆');
  });

  it('PoE 2 無等級的 Grants Skill（如盾牌舉盾、輕盾招架）從帶 Level # 的 trade-stats 衍生翻譯，新技能退回 labels', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <div class="item-property item-popup__property item-popup__property--skill">
          <span data-field="stat.skill.shield_block" class="s lc"><img class="lci"><span>Grants Skill</span>: <span class="keyword">Raise Shield</span></span>
        </div>
        <div class="item-property item-popup__property item-popup__property--skill">
          <span data-field="stat.skill.parry" class="s lc"><img class="lci"><span>Grants Skill</span>: <span class="keyword">Parry</span></span>
        </div>
        <div class="item-property item-popup__property item-popup__property--skill">
          <span data-field="stat.skill.new_unlisted_skill" class="s lc"><img class="lci"><span>Grants Skill</span>: <span class="keyword">Shield Wall</span></span>
        </div>
      </div>`;
    createResultTranslator({
      modLines: {},
      tradeStats: {
        en: {
          'skill.shield_block': 'Grants Skill: Level # Raise Shield',
          'skill.parry': 'Grants Skill: Level # Parry',
        },
        localized: {
          'skill.shield_block': '賦予技能: 等級 # 舉盾',
          'skill.parry': '賦予技能: 等級 # 招架',
        },
      },
      items: {},
      labels: {
        'Grants Skill': '賦予技能',
        'Shield Wall': '盾牆',
      },
    }).translate(document.body);

    const shield = document.querySelector('[data-field="stat.skill.shield_block"]')!;
    expect(shield.textContent).toBe('賦予技能: 舉盾');
    expect(shield.querySelector('.keyword')?.textContent).toBe('舉盾');

    const parry = document.querySelector('[data-field="stat.skill.parry"]')!;
    expect(parry.textContent).toBe('賦予技能: 招架');
    expect(parry.querySelector('.keyword')?.textContent).toBe('招架');

    const unlisted = document.querySelector('[data-field="stat.skill.new_unlisted_skill"]')!;
    expect(unlisted.textContent).toBe('賦予技能: 盾牆');
    expect(unlisted.querySelector('.keyword')?.textContent).toBe('盾牆');
  });

  it('無 data-field 的內建武器技能列（如長矛的 Spear Throw）以 labels 翻譯並支援雙語副標切換', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <span class="lc item-popup__property--skill"><img class="lci"><span>Grants Skill</span> <span class="keyword">Spear Throw</span></span>
        <span class="lc item-popup__property--skill"><img class="lci"><span>Grants Skill</span> <span class="keyword">Level 10 Spear Throw</span></span>
      </div>`;
    const translator = createResultTranslator({
      modLines: {},
      items: {},
      labels: { 'Grants Skill': '賦予技能', Level: '等級', 'Spear Throw': '長矛投擲' },
    });
    const stop = translator.observe(document.body);
    try {
      const skills = document.querySelectorAll('span.item-popup__property--skill');
      expect(skills[0].textContent).toBe('賦予技能 長矛投擲');
      expect(skills[0].querySelector('.keyword')?.textContent).toBe('長矛投擲');
      expect(skills[1].textContent).toBe('賦予技能 等級 10 長矛投擲');
      expect(skills[1].querySelector('.keyword')?.textContent).toBe('等級 10 長矛投擲');

      translator.setResultBilingual(true);
      expect(skills[0].nextElementSibling?.className).toBe('poexd-result-mod-en');
      expect(skills[0].nextElementSibling?.textContent).toBe('Grants Skill Spear Throw');
      expect(skills[1].nextElementSibling?.textContent).toBe('Grants Skill Level 10 Spear Throw');

      translator.setResultBilingual(false);
      expect(document.querySelectorAll('.poexd-result-mod-en')).toHaveLength(0);
    } finally {
      stop();
    }
  });
});
