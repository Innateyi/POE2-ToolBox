# Third-Party Open Source Notices & Security Audit

## 1. Upstream MIT Component

This unified MV3 browser extension (`POE2 全能助手 · 市集与三语合体扩展`) is derived from and incorporates:

- **Project**: [yehshune/PoeXD-Extension](https://github.com/yehshune/PoeXD-Extension)
- **License**: MIT License (full license text preserved verbatim in `LICENSE`)
- **Upstream Commit**: `0ca554c67b1191169f60fb49dff2501678fedcfe` (`v1.18.1`)
- **Modifications Made**:
  1. Removed all `content-visibility: auto` and `contain-intrinsic-*` CSS declarations across Light DOM and Shadow DOM components (`BookmarkFolderNode.vue`, `BookmarkRow.vue`, `ResultBoardItemRow.vue`, `ResultBoardSellerRow.vue`, `injected-controls.ts`, `two-column-layout-styles.ts`) to eliminate Chromium Blink accessibility tree `STATUS_BREAKPOINT` crashes.
  2. Integrated a clean-room unified single-engine trilingual i18n translator (`src/i18n/`, `entrypoints/unified-i18n.content.ts`, `entrypoints/options/`) powered by the local 1.0.0.5.3 dictionary (`dist/data/poe2_trilingual_dict.json`), supporting `pathofexile.com/trade2`, `pathofexile2.com`, `pathofexile.tw`, `poe.ninja/poe2`, `pobb.in`, and `poe2scout.com`.
  3. Added Trade2 Chinese/Pinyin input search mapping and `poe.ninja/poe2` interactive tools (fuzzy search with keyboard nav, `Alt` tooltip lock, PoE2DB/Wiki jump links, 1-click gem copy, draggable sidebar).
  4. Zero code or assets were copied from any non-open-source / unlicensed extension.

## 2. Manifest V3 Permission & Security Audit

- **`permissions`**: `["storage", "unlimitedStorage", "alarms"]` (minimal; required by PoeXD bookmark/history/market-analytics persistence and per-site i18n options; no `cookies`, `tabs`, `webRequest`, or `debugger` permissions).
- **`host_permissions`**: Strictly scoped to official PoE2 trade domains (`*.pathofexile.com`, `*.pathofexile2.com`, `*.pathofexile.tw`, `web.poecdn.com`, `webtw.poecdn.com`) plus supported PoE2 ecosystem sites (`poe.ninja`, `pobb.in`, `poe2scout.com`). Unused third-party regional hosts (`kakaogames`, `qq.com`) removed to minimize attack surface.
- **CSP & Remote Code**: Default MV3 Content Security Policy is strictly preserved (no `'unsafe-eval'`, no remote script execution). All trilingual dictionary data is loaded locally from `data/poe2_trilingual_dict.json` through the extension background service worker.
