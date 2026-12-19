// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  RESULT_MOD_ENGLISH_SUBTITLE_CLASS,
  createResultTranslator,
  type ResultTranslatorData,
} from '@/utils/market-result-translator';

// 取自 2026-12-17 國際服 PoE 2 已培育瓦爾傳奇（Atziri's Step）實測結果列：
// 突變詞綴排在 explicitMods[0]，但官網把 extended.hashes.explicit 的突變 hash 排在最後，
// 導致 6 條 explicit/mutated 詞綴的 data-field 全部錯位一格。
const SHIFTED_MUTATED_ITEM_HTML = `
<div class="row"><div class="middle"><div class="item-popup item-popup--unique item-popup--poe2">
  <div class="item-popup__content">
    <div class="item-mod item-mod--mutated">
      <span data-field="stat.explicit.stat_124859000" class="s lc"><span>20% increased <span class="keyword" keyword="Deflect">Deflection Rating</span> while moving</span></span>
      <span class="lc l"><span class="d">[80—120]</span></span>
      <span class="lc r"><span class="d">(mutated)</span></span>
    </div>
    <div class="item-mod item-mod--explicit">
      <span data-field="stat.explicit.stat_3299347043" class="s lc"><span>119% increased <span class="keyword" keyword="Evasion">Evasion</span> Rating</span></span>
      <span class="lc l"><span class="d">[70—100]</span></span>
    </div>
    <div class="item-mod item-mod--explicit">
      <span data-field="stat.explicit.stat_3033371881" class="s lc"><span>+79 to maximum Life</span></span>
      <span class="lc l"><span class="d">[40—60]</span></span>
    </div>
    <div class="item-mod item-mod--explicit">
      <span data-field="stat.explicit.stat_3552135623" class="s lc"><span>Gain <span class="keyword" keyword="Deflect">Deflection Rating</span> equal to 60% of <span class="keyword" keyword="Evasion">Evasion Rating</span></span></span>
      <span class="lc l"><span class="d">[-12—-6]</span></span>
    </div>
    <div class="item-mod item-mod--explicit">
      <span data-field="stat.explicit.stat_2252419505" class="s lc"><span>-7% to amount of <span class="keyword" keyword="Hit">Damage</span> Prevented by <span class="keyword" keyword="Deflect">Deflection</span></span></span>
      <span class="lc l"><span class="d">[1]</span></span>
    </div>
    <div class="item-mod item-mod--explicit">
      <span data-field="stat.explicit.stat_1382805233" class="s lc"><span>Cannot be <span class="keyword" keyword="LightStun">Light Stunned</span> by <span class="keyword" keyword="Deflect">Deflected</span> <span class="keyword" keyword="Hit">Hits</span></span></span>
      <span class="lc l"><span class="d">[15—25]</span></span>
    </div>
  </div>
</div></div></div>`;

const DATA: ResultTranslatorData = {
  modLines: {
    '124859000': [['{0:d}% increased Evasion Rating', '增加{0:d}%閃避值']],
    '3299347043': [['{0:+d} to maximum Life', '{0:+d}最大生命']],
    '3033371881': [
      ['Gain Deflection Rating equal to {0:d}% of Evasion Rating', '獲得等同{0:d}%閃避值的偏斜值'],
    ],
    '3552135623': [
      ['{0:+d}% to amount of Damage Prevented by Deflection', '{0:+d}%偏斜抵禦傷害量'],
    ],
    '2252419505': [['Cannot be Light Stunned by Deflected Hits', '無法被偏斜的擊中輕微暈眩']],
    '1382805233': [['{0:d}% increased Deflection Rating while moving', '移動時增加{0:d}%偏斜率']],
  },
  tradeStats: {
    en: {
      'explicit.stat_1137305356':
        'Small Passive Skills in Radius also grant #% increased Spell Damage',
      'explicit.stat_999999|42': 'Allocates Secret Power',
    },
    localized: {
      'explicit.stat_1137305356': '範圍內的小型天賦也會給予增加 #% 法術傷害',
      'explicit.stat_999999|42': '配置 神秘力量',
    },
  },
  items: {},
  labels: {},
};

const statTexts = () =>
  Array.from(document.querySelectorAll('[data-field^="stat."]')).map((el) =>
    el.textContent?.trim(),
  );

afterEach(() => {
  document.body.innerHTML = '';
});

describe('createResultTranslator — mismatched data-field stat hash fallback', () => {
  it('translates all mods when official mutated unique shifts data-field hashes off by one and preserves bilingual subtitles', () => {
    document.body.innerHTML = SHIFTED_MUTATED_ITEM_HTML;
    createResultTranslator(DATA, { resultBilingual: true }).translate(document.body);

    expect(statTexts()).toEqual([
      '移動時增加20%偏斜率',
      '增加119%閃避值',
      '+79最大生命',
      '獲得等同60%閃避值的偏斜值',
      '-7%偏斜抵禦傷害量',
      '無法被偏斜的擊中輕微暈眩',
    ]);

    const subtitles = Array.from(
      document.querySelectorAll(`.${RESULT_MOD_ENGLISH_SUBTITLE_CLASS}`),
    ).map((el) => el.textContent);
    expect(subtitles).toEqual([
      '20% increased Deflection Rating while moving',
      '119% increased Evasion Rating',
      '+79 to maximum Life',
      'Gain Deflection Rating equal to 60% of Evasion Rating',
      '-7% to amount of Damage Prevented by Deflection',
      'Cannot be Light Stunned by Deflected Hits',
    ]);
  });

  it('translates shifted trade-stats-only and option stats using sibling data-fields on the same item', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <div class="item-mod item-mod--mutated">
          <span data-field="stat.explicit.stat_1137305356" class="s lc"><span>Allocates Secret Power</span></span>
        </div>
        <div class="item-mod item-mod--explicit">
          <span data-field="stat.explicit.stat_999999|42" class="s lc"><span>Small Passive Skills in Radius also grant 5% increased Spell Damage</span></span>
        </div>
      </div>`;

    createResultTranslator(DATA).translate(document.body);

    expect(statTexts()).toEqual(['配置 神秘力量', '範圍內的小型天賦也會給予增加 5% 法術傷害']);
  });

  it('falls back to sentence matching when a stat_<hash> mismatches and no sibling carries the true hash, while keeping unknown stats in English', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <div class="item-mod item-mod--explicit">
          <span data-field="stat.explicit.stat_124859000" class="s lc"><span>+79 to maximum Life</span></span>
        </div>
        <div class="item-mod item-mod--explicit">
          <span data-field="stat.explicit.stat_404" class="s lc"><span>Some brand new unknown stat</span></span>
        </div>
      </div>`;

    createResultTranslator(DATA).translate(document.body);

    expect(statTexts()).toEqual(['+79最大生命', 'Some brand new unknown stat']);
  });

  it('prefers a later sibling modLines game-wording hash over an earlier sibling tradeStats fallback', () => {
    document.body.innerHTML = `
      <div class="item-popup__content">
        <div class="item-mod item-mod--explicit">
          <span data-field="stat.explicit.stat_124859000" class="s lc"><span>+79 to maximum Life</span></span>
        </div>
        <div class="item-mod item-mod--implicit">
          <span data-field="stat.implicit.stat_999" class="s lc"><span>119% increased Evasion Rating</span></span>
        </div>
        <div class="item-mod item-mod--explicit">
          <span data-field="stat.explicit.stat_3299347043" class="s lc"><span>Unrelated stat</span></span>
        </div>
      </div>`;

    createResultTranslator({
      ...DATA,
      tradeStats: {
        en: {
          'implicit.stat_999': '# to maximum Life',
        },
        localized: {
          'implicit.stat_999': '市集寫法 # 生命',
        },
      },
    }).translate(document.body);

    expect(statTexts()[0]).toBe('+79最大生命');
  });
});
