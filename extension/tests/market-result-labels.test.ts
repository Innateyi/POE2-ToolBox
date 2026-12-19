// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { translateListedTime } from '@/utils/market-result-labels';
import { createResultTranslator } from '@/utils/market-result-translator';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('translateListedTime', () => {
  it('翻譯英文 listed 前綴與各種相對時間格式', () => {
    const rtfTw = new Intl.RelativeTimeFormat('zh-TW', { numeric: 'auto' });
    expect(translateListedTime('listed 4 years ago', 'zh-TW')).toBe(rtfTw.format(-4, 'year'));
    expect(translateListedTime('listed an hour ago', 'zh-TW')).toBe(rtfTw.format(-1, 'hour'));
    expect(translateListedTime('listed yesterday', 'zh-TW')).toBe(rtfTw.format(-1, 'day'));
    expect(translateListedTime('listed last week', 'zh-TW')).toBe(rtfTw.format(-1, 'week'));
    expect(translateListedTime('listed just now', 'zh-TW')).toBe(rtfTw.format(0, 'second'));
  });

  it('官網 translate("listed") 已轉成中文前綴時仍能翻譯英文相對時間', () => {
    const rtfTw = new Intl.RelativeTimeFormat('zh-TW', { numeric: 'auto' });
    const rtfCn = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
    expect(translateListedTime('清單 2 months ago', 'zh-TW', '清單')).toBe(
      rtfTw.format(-2, 'month'),
    );
    expect(translateListedTime('清單 yesterday', 'zh-TW', '清單')).toBe(rtfTw.format(-1, 'day'));
    expect(translateListedTime('上架 3 hours ago', 'zh-CN', '上架')).toBe(rtfCn.format(-3, 'hour'));
    // 未帶正確前綴或已翻譯完成時回傳 null（冪等）
    expect(translateListedTime('2 months ago', 'zh-TW', '清單')).toBeNull();
    expect(translateListedTime('清單 2 個月前', 'zh-TW', '清單')).toBeNull();
  });

  it('createResultTranslator 透過 data.labels.listed 翻譯結果列中「清單 2 months ago」標價時間', () => {
    const rtfTw = new Intl.RelativeTimeFormat('zh-TW', { numeric: 'auto' });
    document.body.innerHTML = `
      <div class="row" data-id="1">
        <div class="right"><div class="details">
          <div data-field="indexed" class="s info">
            <span class="profile-link"><a>Player#1234</a></span>&nbsp;<small id="t-tw">清單 2 months ago</small>
          </div>
          <div data-field="indexed" class="s info"><small id="t-en">listed 5 minutes ago</small></div>
        </div></div>
      </div>
    `;
    const translator = createResultTranslator({
      modLines: {},
      items: {},
      labels: { listed: '清單' },
      locale: 'zh-TW',
    });
    translator.translate(document.body);
    expect(document.getElementById('t-tw')?.textContent).toBe(rtfTw.format(-2, 'month'));
    expect(document.getElementById('t-en')?.textContent).toBe(rtfTw.format(-5, 'minute'));
  });
});
