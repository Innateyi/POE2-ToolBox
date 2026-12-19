import type { ResultModHighlightColor, ResultModHighlightStyle } from './preferences-contract';
import { TRADE_ROOT_SELECTOR } from '@/utils/trade-page-dom';

export const RESULT_MOD_HIGHLIGHT_STYLE_ATTR = 'data-poexd-mod-highlight-style';
export const RESULT_MOD_HIGHLIGHT_COLOR_ATTR = 'data-poexd-mod-highlight-color';

export interface ResultModHighlightPalette {
  readonly bg: string;
  readonly bgSubtle: string;
  readonly border: string;
  readonly borderSubtle: string;
  readonly glow: string;
  readonly shadow: string;
  readonly bar: string;
  readonly swatch: string;
}

/**
 * 結果詞綴高亮的 5 組深色背景驗證色票（全部使用 oklch，符合主題契約）。
 * `indigo` 保留最初版本的預設外觀。
 */
export const RESULT_MOD_HIGHLIGHT_PALETTES: Readonly<
  Record<ResultModHighlightColor, ResultModHighlightPalette>
> = Object.freeze({
  indigo: Object.freeze({
    bg: 'oklch(0.25 0.05 260 / 0.53)',
    bgSubtle: 'oklch(0.25 0.05 260 / 0.34)',
    border: 'oklch(0.85 0.08 265 / 0.65)',
    borderSubtle: 'oklch(0.75 0.08 265 / 0.45)',
    glow: 'oklch(0.70 0.12 265 / 0.25)',
    shadow: 'oklch(0.10 0.02 265 / 0.6)',
    bar: 'oklch(0.76 0.13 265)',
    swatch: 'oklch(0.68 0.14 265)',
  }),
  gold: Object.freeze({
    bg: 'oklch(0.28 0.055 82 / 0.50)',
    bgSubtle: 'oklch(0.28 0.055 82 / 0.30)',
    border: 'oklch(0.84 0.11 84 / 0.72)',
    borderSubtle: 'oklch(0.76 0.10 84 / 0.48)',
    glow: 'oklch(0.78 0.13 84 / 0.26)',
    shadow: 'oklch(0.12 0.03 82 / 0.6)',
    bar: 'oklch(0.82 0.12 84)',
    swatch: 'oklch(0.78 0.13 84)',
  }),
  emerald: Object.freeze({
    bg: 'oklch(0.26 0.065 158 / 0.50)',
    bgSubtle: 'oklch(0.26 0.065 158 / 0.30)',
    border: 'oklch(0.80 0.12 158 / 0.68)',
    borderSubtle: 'oklch(0.72 0.11 158 / 0.46)',
    glow: 'oklch(0.72 0.14 158 / 0.25)',
    shadow: 'oklch(0.10 0.03 158 / 0.6)',
    bar: 'oklch(0.76 0.14 158)',
    swatch: 'oklch(0.70 0.14 158)',
  }),
  amber: Object.freeze({
    bg: 'oklch(0.27 0.075 48 / 0.52)',
    bgSubtle: 'oklch(0.27 0.075 48 / 0.32)',
    border: 'oklch(0.80 0.13 52 / 0.72)',
    borderSubtle: 'oklch(0.72 0.12 52 / 0.48)',
    glow: 'oklch(0.72 0.15 50 / 0.26)',
    shadow: 'oklch(0.11 0.03 48 / 0.6)',
    bar: 'oklch(0.76 0.15 52)',
    swatch: 'oklch(0.72 0.15 52)',
  }),
  violet: Object.freeze({
    bg: 'oklch(0.26 0.07 320 / 0.52)',
    bgSubtle: 'oklch(0.26 0.07 320 / 0.32)',
    border: 'oklch(0.80 0.12 322 / 0.68)',
    borderSubtle: 'oklch(0.72 0.11 322 / 0.46)',
    glow: 'oklch(0.70 0.15 322 / 0.25)',
    shadow: 'oklch(0.10 0.03 320 / 0.6)',
    bar: 'oklch(0.74 0.15 322)',
    swatch: 'oklch(0.68 0.15 322)',
  }),
});

interface StyleLayoutSpec {
  readonly boxShadow: (p: ResultModHighlightPalette) => string;
  readonly backgroundColor: (p: ResultModHighlightPalette) => string;
  /** 1px 實線外框的顏色；null 表示無外框 */
  readonly borderColor: (p: ResultModHighlightPalette) => string | null;
  readonly padding: string;
  readonly margin: string;
  /** 設定頁置中預覽條用內距（不帶負外距）；省略時沿用 padding */
  readonly previewPadding?: string;
}

const CSS_VAR_PALETTE: ResultModHighlightPalette = {
  bg: 'var(--poexd-mod-hl-bg)',
  bgSubtle: 'var(--poexd-mod-hl-bg-subtle)',
  border: 'var(--poexd-mod-hl-border)',
  borderSubtle: 'var(--poexd-mod-hl-border-subtle)',
  glow: 'var(--poexd-mod-hl-glow)',
  shadow: 'var(--poexd-mod-hl-shadow)',
  bar: 'var(--poexd-mod-hl-bar)',
  swatch: 'var(--poexd-mod-hl-bar)',
};

const HIGHLIGHT_STYLE_SPECS: Readonly<Record<ResultModHighlightStyle, StyleLayoutSpec>> =
  Object.freeze({
    glow: {
      boxShadow: (p) => `0 0 20px ${p.glow}, 0 10px 30px ${p.shadow}`,
      backgroundColor: (p) => p.bg,
      borderColor: (p) => p.border,
      padding: '5px',
      margin: '5px 0',
    },
    subtle: {
      boxShadow: () => 'none',
      backgroundColor: (p) => p.bgSubtle,
      borderColor: (p) => p.borderSubtle,
      padding: '2px 5px',
      margin: '2px 0',
    },
    bar: {
      boxShadow: (p) => `inset 3px 0 0 ${p.bar}`,
      backgroundColor: (p) => p.bgSubtle,
      borderColor: () => null,
      padding: '1px 0 1px 8px',
      margin: '1px 0 1px -8px',
      previewPadding: '1px 8px',
    },
    fill: {
      boxShadow: () => 'none',
      backgroundColor: (p) => p.bg,
      borderColor: () => null,
      padding: '1px 0 1px 6px',
      margin: '1px 0 1px -6px',
      previewPadding: '1px 6px',
    },
  });

/**
 * 官方頁只用 border 長寫屬性：`border` 簡寫會連帶把 `border-image` 重設成 none，
 * 官方褻瀆詞綴的墨綠橫幅就是 border-image，高亮時會被抹掉。
 */
function formatStyleDeclarations(
  spec: StyleLayoutSpec,
  palette: ResultModHighlightPalette,
): string {
  const borderColor = spec.borderColor(palette);
  const border = borderColor
    ? `border-width: 1px;\n        border-style: solid;\n        border-color: ${borderColor};`
    : 'border-style: none;';
  return `
        box-shadow: ${spec.boxShadow(palette)};
        background-color: ${spec.backgroundColor(palette)};
        ${border}
        padding: ${spec.padding};
        margin: ${spec.margin};`;
}

/** 產生注入至官方交易頁的結果詞綴高亮樣式表（透過 data 屬性切換預設組合，包含預設值以確保巢狀預覽框可獨立覆寫） */
export function buildResultModHighlightCss(): string {
  const defaultPalette = RESULT_MOD_HIGHLIGHT_PALETTES.indigo;
  const colorRules = (
    Object.entries(RESULT_MOD_HIGHLIGHT_PALETTES) as [
      ResultModHighlightColor,
      ResultModHighlightPalette,
    ][]
  )
    .map(
      ([color, p]) => `
      [${RESULT_MOD_HIGHLIGHT_COLOR_ATTR}="${color}"] .poexd-filter-mod-highlight {
        --poexd-mod-hl-bg: ${p.bg};
        --poexd-mod-hl-bg-subtle: ${p.bgSubtle};
        --poexd-mod-hl-border: ${p.border};
        --poexd-mod-hl-border-subtle: ${p.borderSubtle};
        --poexd-mod-hl-glow: ${p.glow};
        --poexd-mod-hl-shadow: ${p.shadow};
        --poexd-mod-hl-bar: ${p.bar};
      }`,
    )
    .join('\n');

  const styleRules = (
    Object.entries(HIGHLIGHT_STYLE_SPECS) as [ResultModHighlightStyle, StyleLayoutSpec][]
  )
    .map(
      ([style, spec]) => `
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="${style}"] .poexd-filter-mod-highlight {${formatStyleDeclarations(spec, CSS_VAR_PALETTE)}
      }`,
    )
    .join('\n');

  return `
      .poexd-filter-mod-highlight {
        --poexd-mod-hl-bg: ${defaultPalette.bg};
        --poexd-mod-hl-bg-subtle: ${defaultPalette.bgSubtle};
        --poexd-mod-hl-border: ${defaultPalette.border};
        --poexd-mod-hl-border-subtle: ${defaultPalette.borderSubtle};
        --poexd-mod-hl-glow: ${defaultPalette.glow};
        --poexd-mod-hl-shadow: ${defaultPalette.shadow};
        --poexd-mod-hl-bar: ${defaultPalette.bar};${formatStyleDeclarations(HIGHLIGHT_STYLE_SPECS.glow, CSS_VAR_PALETTE)}
      }
${colorRules}
${styleRules}
      /* 官方褻瀆詞綴的墨綠橫幅圖畫在外框與背景之上：有外框的樣式另以 outline 疊一圈高亮框 */
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="glow"] .item-mod--desecrated.poexd-filter-mod-highlight,
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="subtle"] .item-mod--desecrated.poexd-filter-mod-highlight {
        outline: 1px solid var(--poexd-mod-hl-border);
        outline-offset: -1px;
      }
      /* 左側線條（inset 陰影）會被橫幅蓋住，改由疊在橫幅上方的偽元素繪製；詞綴列本身已是 position: relative */
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="bar"] .item-mod--desecrated.poexd-filter-mod-highlight::before {
        content: '';
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 3px;
        background: var(--poexd-mod-hl-bar);
        pointer-events: none;
      }
      /* poe-next 的技能列是物品內容裡的 inline-block 欄位，沒有外層列；高亮時撐滿整列，外觀與詞綴列一致 */
      .item-popup__content > span.poexd-filter-mod-highlight {
        display: block !important;
      }
      /* 沉浸模式為置中排版且外圍有官方道具框線，無外框樣式（bar／fill）改採內縮對稱內距避免左溢破框 */
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="bar"] ${TRADE_ROOT_SELECTOR} .results:not(.compact) .poexd-filter-mod-highlight,
      [${RESULT_MOD_HIGHLIGHT_STYLE_ATTR}="fill"] ${TRADE_ROOT_SELECTOR} .results:not(.compact) .poexd-filter-mod-highlight {
        margin-left: 0;
        padding-left: 8px;
        padding-right: 8px;
      }
    `;
}

/** 設定頁預覽條在 Shadow DOM 內，沒有官方橫幅要保留，直接用簡寫 */
function borderShorthand(color: string | null): string {
  return color ? `1px solid ${color}` : 'none';
}

/** 供設定頁即時預覽條使用（Shadow DOM 內不吃頁面 `<style>`），與官方頁樣式共用同一份規格定義 */
export function getResultModHighlightPreviewStyle(
  style: ResultModHighlightStyle,
  color: ResultModHighlightColor,
): Record<string, string> {
  const palette = RESULT_MOD_HIGHLIGHT_PALETTES[color];
  const spec = HIGHLIGHT_STYLE_SPECS[style];
  return {
    boxShadow: spec.boxShadow(palette),
    backgroundColor: spec.backgroundColor(palette),
    border: borderShorthand(spec.borderColor(palette)),
    padding: spec.previewPadding ?? spec.padding,
  };
}
