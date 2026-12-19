<p align="center">
  <img src="./docs/store/images/en/promo-marquee-1400x560.png" width="100%" alt="PoeXD Extension - a helper for the official Path of Exile trade site">
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/fbbkaeekjalfecgjfcephaiopffeobjg"><img src="https://img.shields.io/badge/Chrome-Web%20Store-1b1814?style=flat-square&labelColor=14120f" alt="Chrome Web Store"></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/hnnpgpcnmgjbmmhgogcljbnfoklblgmb"><img src="https://img.shields.io/badge/Edge-Add--ons-1b1814?style=flat-square&labelColor=14120f" alt="Edge Add-ons"></a>
  <a href="https://yehshune.github.io/poexd/"><img src="https://img.shields.io/badge/Guide-v1.18.1-c29a5b?style=flat-square&labelColor=14120f" alt="User Guide"></a>
  <a href="https://discord.gg/pSVjxmnBP7"><img src="https://img.shields.io/badge/Discord-Community-1b1814?style=flat-square&labelColor=14120f" alt="Discord"></a>
  <img src="https://img.shields.io/badge/PoE-1%20%26%202-1b1814?style=flat-square&labelColor=14120f" alt="PoE 1 & 2">
  <img src="https://img.shields.io/badge/License-MIT-1b1814?style=flat-square&labelColor=14120f" alt="License">
</p>

<p align="center"><a href="./README.md">繁體中文</a> · <b>English</b> · <a href="https://yehshune.github.io/poexd/">User Guide (zh-TW)</a> · <a href="https://yehshune.github.io/poexd/zh-cn/">使用教程 (zh-CN)</a></p>

**PoeXD Extension** is an open-source browser workbench for the official Path of Exile (PoE 1 / PoE 2) trade site. It attaches a collapsible sidebar directly beside the trade page with wide-screen two-column layout, rare-item similar search and craft cost estimation, a multi-stream live search console, tag-filtered affix and tier tools, Filter Shortcuts and Smart Search, PoB shopping lists, Market Analytics for your own sales, and Chinese market localization.

## Install

| Browser                          | How                                                                                                                                                                         |
| :------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome, Brave and other Chromium | [Chrome Web Store](https://chromewebstore.google.com/detail/fbbkaeekjalfecgjfcephaiopffeobjg)                                                                               |
| Microsoft Edge                   | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/hnnpgpcnmgjbmmhgogcljbnfoklblgmb)                                                                          |
| Manual install (no auto-update)  | Download `chromium.zip` from [Releases](https://github.com/yehshune/PoeXD-Extension/releases), unzip, enable Developer mode in `chrome://extensions/`, then "Load unpacked" |

Store versions update automatically and are recommended. Firefox is not published yet. After installing, open the [official trade site](https://www.pathofexile.com/trade) (`pathofexile2.com`, Taiwan, China and Korea realms are also supported) and click the edge handle to expand the sidebar and start the guided tour. See [first run](https://yehshune.github.io/poexd/#first-run).

## Features

| Feature                                                                                                                                 | What it does                                                                                                                                                                                                                                                    |
| :-------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Wide-screen two-column layout](https://yehshune.github.io/poexd/#two-column)                                                           | Pins the official filters beside the results with a resizable splitter, quick collapse, auto-hide header, and an active-only property filter bar                                                                                                                |
| [Similar Item Search](https://yehshune.github.io/poexd/#similar-search)                                                                 | Finds comparable, upgrade, or craftable rare items with a Pareto effective-cost vs. similarity chart and PoE 1 bench, Harvest, quality, and catalyst cost estimates                                                                                             |
| [Live Search Console](https://yehshune.github.io/poexd/#live-search)                                                                    | Monitors multiple live searches in one tab with auto-reconnect, per-connection mute, newest-first rate-limit handling, skipped-item stats, sound, and notifications                                                                                             |
| [Stat groups & search preview](https://yehshune.github.io/poexd/#stat-groups)                                                           | Saves frequent filter groups to overlay onto any search (with undo); previews and edits bookmark or history criteria before opening                                                                                                                             |
| [Affix selector & tier tools](https://yehshune.github.io/poexd/#affix)                                                                  | Browses affixes by item class and item level with include/exclude tag filters, mutex group hints, inline tier selection, and `T` range buttons                                                                                                                  |
| [Filter Shortcuts](https://yehshune.github.io/poexd/#filter-shortcuts) & [Smart Search](https://yehshune.github.io/poexd/#smart-search) | A custom shortcut bar in the official search panel sets rarity, level and other non-stat fields in one click; official dropdowns use Smart Search, so Chinese stats match without typing the exact text, including pinyin and Zhuyin keys                       |
| [Result enhancements](https://yehshune.github.io/poexd/#results)                                                                        | International (poe.ninja) & Taiwan (official Currency Exchange) price conversion, PoE 2 3-tier ladder, Rune Override (auto plans, Ward, completion & effective cost) & sort toolbar, mod highlights (4 styles × 5 colors), tier ranges, `+And / -Not`, PoB copy |
| [Result Board](https://yehshune.github.io/poexd/#result-board)                                                                          | Inline secondary & multi-item seller quick filters (compact on narrow headers), independent mod/tier filters, batch load controls, per-stash hideout travel with auto-copied stash regex                                                                        |
| [Pinned items](https://yehshune.github.io/poexd/#pinned)                                                                                | Keeps results with price, gold fee, and seller in the sidebar as official-style cards; automatically groups sold items                                                                                                                                          |
| [Market Analytics](https://yehshune.github.io/poexd/#market-analytics)                                                                  | Archives the sales from your official Trade history on your device, shows revenue per league and account converted at sale-time rates, and compares your sale prices by mod values, estimated non-unique tiers and unique roll percentages                      |
| [PoB shopping list](https://yehshune.github.io/poexd/#pob)                                                                              | Imports PoB codes or `poe.ninja`, `pobb.in`, and `pastebin` share links into a paper-doll gear and gem view with one-click trade searches and `pobb.in` translation                                                                                             |
| [Bookmarks & history](https://yehshune.github.io/poexd/#bookmarks)                                                                      | Nested folders with custom icons and colors, date-grouped search history, two-way import/export with TFT Trade Extension, and auto-detected import of browser bookmark HTML or URL lists                                                                        |
| [Market translation](https://yehshune.github.io/poexd/#translation)                                                                     | Displays the international trade site in Traditional or Simplified Chinese with optional bilingual filter dropdowns and result mod subtitles                                                                                                                    |
| [Settings, themes & Data Update](https://yehshune.github.io/poexd/#settings)                                                            | 12 official trade-skin themes with 4-color JSON sharing, automatic game-data updates between store releases, compact density, module toggles, hotkeys, and backup                                                                                               |

Release notes are on [Releases](https://github.com/yehshune/PoeXD-Extension/releases); common questions live in the [FAQ](https://yehshune.github.io/poexd/#faq).

## Feedback

Join the [Discord community](https://discord.gg/pSVjxmnBP7) for discussion and quick feedback, or file bug reports and feature requests on [GitHub Issues](https://github.com/yehshune/PoeXD-Extension/issues). Including the extension version, browser, PoE 1 or 2, realm (International / Taiwan / China / Korea), and steps to reproduce helps a lot. Never post your `POESESSID` or other cookies.

## Privacy

Your bookmarks, stat groups, pinned items, PoB lists, Market Analytics sale records, and preferences stay in local browser storage. Market Analytics reads your own Trade history with your own login, through an open official trade tab (every 60 minutes by default; adjustable from 30 minutes to 6 hours, or off). This project runs no user backend and has no analytics or tracking. "Game data updates" is enabled by default to fetch public static game-data JSON files from Cloudflare Workers (falling back to GitHub Pages) without cookies or personal data, and can be disabled anytime in Settings. See [PRIVACY.md](./PRIVACY.md); report security issues privately per [SECURITY.md](./SECURITY.md).

## Development

Requires Node.js `>= 22` and pnpm.

```bash
pnpm install
pnpm dev        # Chrome dev mode with hot reload
pnpm test       # unit tests
pnpm compile    # type check
pnpm build      # production build
```

See the [contributing guide](./CONTRIBUTING.md) for the full workflow; architecture and decision records live in [GLOSSARY.md](./GLOSSARY.md) and [`docs/`](./docs/). Stack: WXT, Vue 3, TypeScript, Tailwind CSS 4, Vitest, Playwright.

## Support and license

- PoeXD is free and open source. If it saves you time, consider [supporting development](https://yehshune.github.io/support/).
- This is an unofficial community tool, not affiliated with or endorsed by Grinding Gear Games or Tencent. "Path of Exile" is a trademark of Grinding Gear Games.
- Source code is under the [MIT License](./LICENSE). Game data in `public/json/` is copyrighted by Grinding Gear Games and is not covered by the MIT license; see [NOTICE.md](./NOTICE.md).
