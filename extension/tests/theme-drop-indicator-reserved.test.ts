import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 書籤資料夾拖曳的插入線畫在 `.group-container` 的 ::before（放到前面）與 ::after（放到後面）上
 * （見 BookmarkFolderNode.vue）。主題樣式若佔用這兩個偽元素，插入線會被蓋掉，看起來像無法放置。
 */
describe('theme stylesheets keep folder drop-indicator pseudo-elements free', () => {
  const themeDir = join(__dirname, '..', 'assets', 'themes');
  const files = readdirSync(themeDir).filter((name) => name.endsWith('.css'));

  it.each(files)('%s does not style .group-container::before / ::after', (file) => {
    const css = readFileSync(join(themeDir, file), 'utf8');
    const selectors = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('{')
      .map((chunk) => chunk.split('}').pop() ?? '')
      .flatMap((selectorList) => selectorList.split(','))
      .map((selector) => selector.replace(/\s+/g, ' ').trim());
    const offenders = selectors.filter((selector) =>
      /\.group-container(?:\[[^\]]*\]|:not\([^)]*\)|\.[\w-]+)*::?(?:before|after)\b/.test(selector),
    );
    expect(offenders).toEqual([]);
  });
});
