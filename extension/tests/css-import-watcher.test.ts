import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BuildOutput } from 'wxt';
import {
  collectOutputCssModules,
  findCssImporters,
  parseLocalCssImports,
} from '@/lib/dev/css-import-watcher';

describe('css-import-watcher', () => {
  it('parses relative CSS @import specifiers while ignoring comments and package imports', () => {
    const css = `
      /* @import './commented-out.css'; */
      @import 'tailwindcss';
      @import "tw-animate-css";
      @import './themes/trade-skin.css';
      @import "./tokens.css" layer(base);
      @import url('../shared/reset.css');
      @import url("https://example.com/font.css");
      @import url(./inline.css);
    `;

    expect(parseLocalCssImports(css)).toEqual([
      './themes/trade-skin.css',
      './tokens.css',
      '../shared/reset.css',
      './inline.css',
    ]);
  });

  it('finds direct and transitive CSS importers without looping on cycles or matching self', () => {
    const root = resolve('/virtual-project/assets/main.css');
    const theme = resolve('/virtual-project/assets/themes/trade-skin.css');
    const nested = resolve('/virtual-project/assets/themes/parts/rows.css');
    const unrelated = resolve('/virtual-project/assets/other.css');

    const files = new Map<string, string>([
      [root, "@import 'tailwindcss';\n@import './themes/trade-skin.css';"],
      [theme, "@import './parts/rows.css';"],
      [nested, "@import '../trade-skin.css';"],
      [unrelated, 'body { color: red; }'],
    ]);
    const readFile = (p: string) => files.get(resolve(p));

    expect(findCssImporters(theme, [root, unrelated], { readFile })).toEqual([root]);
    expect(findCssImporters(nested, [root, unrelated], { readFile })).toEqual([root]);
    expect(findCssImporters(root, [root, unrelated], { readFile })).toEqual([]);
    expect(findCssImporters(unrelated, [root, unrelated], { readFile })).toEqual([]);
  });

  it('matches paths case-insensitively on Windows while preserving root moduleId casing', () => {
    const rootId = 'C:/Repo/assets/main.css';
    const files = new Map<string, string>([
      [resolve(rootId).toLowerCase(), "@import './themes/trade-skin.css';"],
    ]);
    const readFile = (p: string) => files.get(resolve(p).toLowerCase());

    expect(
      findCssImporters('c:\\repo\\assets\\themes\\trade-skin.css', [rootId], {
        readFile,
        caseInsensitive: true,
      }),
    ).toEqual([rootId]);
  });

  it('collects non-node_modules CSS moduleIds from WXT build output chunks', () => {
    const output = {
      manifest: {},
      publicAssets: [],
      steps: [
        {
          entrypoints: [],
          chunks: [
            {
              type: 'asset',
              fileName: 'content-scripts/content.css',
            },
            {
              type: 'chunk',
              moduleIds: [
                '\0virtual:wxt-entrypoint',
                'C:/Repo/entrypoints/content/index.ts',
                'C:/Repo/assets/main.css?used',
                'C:/Repo/node_modules/pkg/style.css',
              ],
            },
          ],
        },
      ],
    } as unknown as BuildOutput;

    expect(collectOutputCssModules(output)).toEqual(['C:/Repo/assets/main.css']);
  });

  it('resolves the real assets/themes/trade-skin.css to assets/main.css', () => {
    const mainCss = resolve('assets/main.css');
    const skinCss = resolve('assets/themes/trade-skin.css');
    expect(findCssImporters(skinCss, [mainCss])).toEqual([mainCss]);
  });
});
