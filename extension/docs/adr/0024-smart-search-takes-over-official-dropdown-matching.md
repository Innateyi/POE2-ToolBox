---
status: accepted
---

# Smart Search takes over the official dropdown matching instead of rewriting the query

Chinese players cannot find a stat in the official dropdowns unless they type it exactly: the official matcher lowercases the option label and checks one contiguous substring, and only a leading `~` splits the query on spaces into words that must all appear. Chinese has no spaces, so "生命最大" or the common shorthand "火抗" find nothing, and our "fuzzy search" setting, which just adds `~`, does not help. Players also asked for pinyin input (initials or full syllables) for Simplified text and for Zhuyin accidentally typed on an English keyboard. We add **Smart Search (智慧搜尋)**: PoeXD replaces the matching step of the official dropdowns and keeps everything else official.

Verified on 2026-12-08 through `pnpm poe` against the Taiwan realm, the China realm and the international site (PoE 1):

- **Taiwan and international share one dropdown.** Both run `poe-next` and the same modified `vue-multiselect`: `filteredOptions` calls the component method `filterOptions(options, query, label, customLabel)`, which tests each label with a module-private matcher (`~` → split on spaces, every word a substring; otherwise one substring). Grouped dropdowns call `filterOptions` once per group. A `filteringSortFunc` prop exists and is unused.
- **The China realm is mid-migration.** It has the `poe-next` shell (`window.localeContext`, Vue 3.5) but still loads require.js, `translate.zh_CN.js` and a standalone UMD `vue-multiselect.min.js`, whose matcher (same `~` semantics) is module-private and called directly, not through a component method.
- **All three realms honour `~`.** On every searchable dropdown (item search bar, add stat filter, add stat group) `~a b` matches labels containing both `a` and `b`, so the existing auto-`~` works everywhere.
- **Replacing one instance's method works.** In production builds Vue caches merged component options, so patching the shared mixin does not reach instances. Assigning a new `filterOptions` on an instance's `ctx` takes effect on the next keystroke ("生命最大" 0 → 233 options, "火抗" → 117 on Taiwan) and restoring the original undoes it. The owner component's `underline` method, which marks matches in the option text, can be replaced the same way.
- **Character-level matching is only slightly looser.** Splitting every character ("~最 大 生 命") returned 233 options against 215 for the contiguous query on Taiwan, 156 against 148 on China.

## Decision

1. **Takeover point.** In the main world, when a searchable official multiselect gains focus, PoeXD replaces that instance's `filterOptions` and its owner's `underline` with Smart Search, and debounces rapid `input`-driven `updateSearch` calls (80ms, flushed immediately on navigation keys or pointer hover and cancelled/flushed around `select`/`deactivate`/blur while preserving IME composition) so rapid English/pinyin typing does not re-render up to 500 official DOM nodes per keystroke. The official component keeps grouping, the 500-option limit, keyboard navigation, selection and the "no results" message. Instances are found by capability (a `filterOptions` method with the expected shape), never by realm.
2. **Match Tiers.** A query starting with `~` keeps the official meaning. Any other query is tried tier by tier, and the first tier that matches anything **in the whole dropdown** is the only one shown, across all groups: (1) the whole query is a contiguous substring; (2) every space-separated word appears, in any order; (3) every Chinese character and every ASCII word appears, in any order; (4) only for an all-ASCII query, pinyin or Zhuyin keys on the Dàqiān layout match a run of consecutive characters. In pinyin each character may be typed as the full syllable or its initial (`zh` / `ch` / `sh` as one or two letters), mixed freely within one query (`zdsm`, `zuidasm` and `zuidashengming` all match 最大生命), without tones, `ü` typed as `v`, and a polyphone matches through any of its readings. Because `filterOptions` runs per group, the tier is decided once per query over the full option list and reused for each group. Results keep the official order; highlighting follows the tier that matched, with the official HTML escaping.
3. **One matcher.** The matcher is a pure module shared by the main-world takeover and our own affix selector, so both behave the same.
4. **Setting.** The existing fuzzy search toggle becomes "智慧搜尋" and stays on by default. Where no compatible instance is found (the China realm today) it falls back to adding `~`, as before. Off means fully native behaviour.
5. **Phases.** Tiers 1–3 ship first. Tier 4 follows: poexd-data (ADR-0013) generates a character → pinyin table, all readings for polyphones, from an open-source library such as `pinyin-pro`, only for characters that appear in affix and item text; Zhuyin keys are derived from pinyin.

## Considered Options

- **Rewrite the query into `~` form** (for example "生命最大" → "~生 命 最 大"): works on all three realms without touching official internals, but shows the inserted spaces in the input, cannot rank or fall back between tiers, and cannot express pinyin or Zhuyin at all, since the official matcher only compares Chinese text. Rejected once pinyin was in scope.
- **Overwrite the dropdown's `options` with our results:** `options` is a prop owned by the parent and is reset on its next render, and the official matcher would still filter our results again.
- **Our own dropdown over the official input:** would have to rebuild keyboard navigation, selection, grouping and styling, and drift from official behaviour.
- **Patch the shared component definition:** has no effect on instances in production builds, because merged options are cached.

## Consequences

- The China realm gets Smart Search only after it moves to the Taiwan/international dropdown; until then its users keep auto-`~`, and pinyin, whose main audience is Simplified users, reaches them first through the international site with Market Translation set to `zh-CN` and through the affix selector.
- Smart Search depends on official internals (`filterOptions` on the instance `ctx`, the owner's `underline`). An e2e coupling check covers them; when detection fails the dropdown silently falls back to auto-`~` or native behaviour.
- A stricter tier hides looser matches: once any option matches contiguously, reordered or character-level matches are not shown. Users who want them add spaces or use `~`.
