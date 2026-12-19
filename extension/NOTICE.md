# Third-Party Open Source Notices & Security Audit

## 1. Upstream MIT Component

This unified MV3 browser extension (`POE2 全能助手 · 市集与全站汉化扩展`) is derived from and incorporates:

- **Project**: [yehshune/PoeXD-Extension](https://github.com/yehshune/PoeXD-Extension)
- **License**: MIT License (full license text preserved verbatim in `LICENSE`)
- **Upstream Commit**: `0ca554c67b1191169f60fb49dff2501678fedcfe` (`v1.18.1`)
- **Modifications Made**:
  1. Removed all `content-visibility: auto`, `contain-intrinsic-*`, `contentVisibility`, and `containIntrinsic` declarations across Light DOM and Shadow DOM components (`BookmarkFolderNode.vue`, `BookmarkRow.vue`, `ResultBoardItemRow.vue`, `ResultBoardSellerRow.vue`, `injected-controls.ts`, `two-column-layout-styles.ts`) to natively eliminate Chromium Blink accessibility tree `AXBlockFlowData::ComputeNeighborOnLine` (`STATUS_BREAKPOINT`) crashes without needing any external Tampermonkey script.
  2. Preserved PoeXD's native single-engine market translation (`market-translation` MAIN + isolated with official PoE2 `trade-ui.json`, `trade-filters.json`, `trade-stats.json`, `result-labels.json`, `pinyin.json`) for official `/trade` & `/trade2` pages, while integrating a clean-room unified single-engine trilingual i18n translator (`src/i18n/`, `entrypoints/unified-i18n.content.ts`, `entrypoints/options/`) powered by the compact local dictionary (`dist/data/poe2_runtime_i18n.json`) for `poe.ninja/poe2`, `pobb.in`, `poe2scout.com`, `maxroll.gg/poe2`, `mobalytics.gg/poe-2`, `filterblade.xyz`, and `craftofexile.com` with zero DOM contention.
  3. Replaced extension name, toolbar/store icons, and removed the upstream hardcoded Chromium public `key` so this extension never collides with an existing Chrome Web Store PoeXD installation.
  4. Added `poe.ninja/poe2` interactive tools (fuzzy search with keyboard nav, `Alt` tooltip lock, PoE2DB/Wiki jump links, 1-click gem copy, draggable sidebar).
  5. Zero code or assets were copied from any non-open-source / unlicensed extension.

## 2. Manifest V3 Permission & Security Audit

- **`permissions`**: `["storage", "unlimitedStorage", "alarms"]` (minimal; required by PoeXD bookmark/history/market-analytics persistence and per-site i18n options; no `cookies`, `tabs`, `webRequest`, or `debugger` permissions).
- **`host_permissions`**: Strictly scoped to official PoE2 trade domains (`*.pathofexile.com`, `*.pathofexile2.com`, `*.pathofexile.tw`, `web.poecdn.com`, `webtw.poecdn.com`) plus supported PoE2 ecosystem sites (`poe.ninja`, `pobb.in`, `poe2scout.com`). Unused third-party regional hosts (`kakaogames`, `qq.com`) removed to minimize attack surface.
- **CSP & Remote Code**: Default MV3 Content Security Policy is strictly preserved (no `'unsafe-eval'`, no remote script execution). All trilingual dictionary data is loaded locally from `data/poe2_trilingual_dict.json` through the extension background service worker.
