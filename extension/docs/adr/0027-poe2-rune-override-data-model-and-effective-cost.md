---
status: accepted
---

# PoE 2 Rune Override data model, Auto Optimal boundaries, and Effective Cost

PoE 2 1.0 introduces **Runic Ward (符文保護)** across more than half of all armour bases (707 of 1,284 in patch `1.0.0.3.3`), over 70 Socket-Bound augments (`Aldur's Legacy`, `Atziri's Soul Core`, `Warping Runes`), Sanctified and Mirrored crafting locks, local flat physical/chaos/defence/ward/block/spirit augments, maximum-quality overrides (`Maximum Quality is 40%`), and three distinct local augment-effect modifiers (`local_socketed_items_effect_+%`, `local_rune_effect_+%`, `local_soul_core_effect_+%`). The original PoE 2 item normalizer hardcoded a small weapon/armour rune list inside the extension, ignored Runic Ward and non-attack local stats, missed several clean-base subtractions, and ranked value (`cp_ratio`) by raw listed price alone.

We upgrade **Rune Override (符文覆寫)** across `poexd-data` and `PoeXD-Extension` with a data-driven augment catalog, explicit Auto Optimal boundaries, and Effective Cost valuation.

## Decision

1. **poexd-data produces the augment catalog and SoulCore exchange IDs.**
   - `poexd-data` generates `poe2/socketables.json` in the `poe2/game` consistency batch (the same pattern as `poe1/base-stats.json`, ADR-0013), exporting tradeable local-stat augments (filtered against the official PoE 2 Trade items API to exclude unobtainable GGPK-only entries such as `Tempered Rune`) with metadata (`id`, `name`, `augmentType` of `rune`/`soul_core`/`idol`, `tier`, `limit`, `isSocketBound`, `canSocketInCorruptedSanctified`, `targetCategories`, and structured local stat effects). Localized names continue to come from `poe2/locales/<locale>/items.json`. Because this adds a new file rather than changing existing file shapes, `poe2/game` keeps `schemaVersion: 1` and updates automatically via Data Update (ADR-0022); the extension keeps a compact built-in fallback for tests and degraded states.
   - `poexd-data` extends `poe2/currency-exchange-ids.json` to include `SoulCores` (`Metadata/Items/SoulCores/...` and `Metadata/Items/Currency/...` runes/soul cores/idols) so both International (`web.poecdn.com`) and Taiwan (`webtw.poecdn.com`) official Currency Exchange CDN snapshots can price target augments without adding extra `poe.ninja` endpoints.

2. **Runic Ward stays independent from traditional total defence; `defenseFocus` narrows traditional defence scoring.**
   - `totalDefense` remains `Armour + Evasion + Energy Shield`, while **Runic Ward (符文保護)** is modeled and sorted as an independent defence dimension (`potential_ward`).
   - Armour `cp_ratio` uses Ward as its numerator only when the item is a pure-Ward base (`AR = EV = ES = 0`) or when the user selects a Ward override mode; otherwise it uses focused traditional defence (`defenseFocus` when active on `auto_def` / `def_percent`, or `totalDefense` when unfocused).

3. **Single-layer grouped menus (`Auto` + `Specific`), three rune budget tiers, and orthogonal 1-socket mix checkboxes.**
   - Both Weapon and Armour dropdowns default to **Auto** (`auto_dps` / `auto_def`) and present **Auto** directional goals above **Specific** full-socket stackable augments in a single grouped list (no tab switching), paired with a three-tier budget selector (**Perfect** / **Greater** / **Normal**) and a structured header `?` tooltip whose rune values are formatted dynamically from `poe2/socketables.json`. Limit-1 augments (`Rune of Foundations`, Soul Cores) never appear as standalone full-socket items.
   - Weapon Auto Optimal offers **Total Damage (`auto_dps`)**, which compares the active tier's `Iron (+% Phys)` against all three elemental flat runes (`Storm`, `Desert`, `Glacial`; in 1.0 `Storm` wins raw DPS via highest average while future balance shifts apply automatically via `socketables.json`). Pure-physical (`Iron`) and element-specific (`Desert`, `Glacial`, `Storm`) fills sit directly below in the **Specific Rune** group; legacy persisted keys (`auto_phys`, `auto_elem`, `phys_flat`, `auto_block`) migrate smoothly on load (resetting `allowChaosCore` when migrating from `auto_phys`).
   - Substituting up to one unlocked socket with `Soul Core of Quipolatl` (`+5% local Attack Speed`, Limit 1) or `Citaqualotl's Soul Core of Foulness` (`19–29 flat Chaos`, Limit 1) are orthogonal checkboxes inside the Weapon dropdown, **both off by default** (both disabled on `none`). Sorting uses a two-column matrix with **Hit Damage (`potential_dph`)**, **Physical Hit Damage (`potential_pdph`)**, and **Elemental Hit Damage (`potential_edph`)** paired alongside DPS modes.
   - Armour Auto Optimal offers **Max Total Defence (`auto_def`)** (comparing `Iron` vs `1× Rune of Foundations + Iron` on body armour, scoring strictly on the item's native `clean.* > 0` defence dimensions by default or the user's selected `defenseFocus` subset so pure bases never sacrifice their native defence for phantom off-stats, and automatically falling back to optimal Runic Ward on pure-Ward bases) and **Max Runic Ward (`auto_ward`)** (exact enumeration of `k × Ward` + `(n - k) × Warding Rune of Reinforcement`, hidden when no Ward items exist). Specific full-socket augments (`Iron`, `Ward`, `Warding Rune of Reinforcement`, and shield-only `Ox Idol` `+15% Block Chance`) sit directly below in the **Specific Augment** group. On batches with ≥ 2 traditional defence types (or an active persisted focus), the Armour dropdown shows a contextual multi-select `defenseFocus` row (`Armour | Evasion | ES`, applicable to `auto_def` and `def_percent`) that focuses `auto_def` scoring, `potential_def`, `cp_ratio`, and summaries.

4. **Shield Block and Sceptre Spirit integrate contextually without permanent toolbar bloat.**
   - The toolbar shows Weapon, Armour, and Sceptre override controls only when the current result batch actually contains items of that group (and hides irrelevant sort groups accordingly).
   - Shield/Buckler block (`Ox Idol`, `+15% local Block Chance`) lives in the Armour dropdown when shields are present. Sceptre spirit (`Rabbit Idol`, `+15% local Spirit`, Limit 1) gets its own compact toolbar control only when sceptres are present.

5. **1.0 lock rules and reachable quality caps.**
   - **Sanctified** items cannot add sockets or quality, but unlocked sockets remain overridable by augments whose `canSocketInCorruptedSanctified` is true (all combat runes/cores/idols). **Mirrored** items are completely frozen (`overridableSockets = 0`). Fixed-socket (`local_has_X_sockets`) and no-socket (`local_has_no_sockets`) modifiers override default slot limits.
   - Local augment effect amplification is tracked per augment type: `local_socketed_items_effect_+%` applies to all augments, `local_rune_effect_+%` applies only to Runes, and `local_soul_core_effect_+%` applies only to Soul Cores.
   - Uncorrupted, unsanctified, unmirrored **weapons and armours** project up to their reachable quality cap (20% by default, or the explicit cap such as 40% from `Maximum Quality is #%` / `+% to Maximum Quality`), with the breakdown popover showing the 0%-quality three-stage progression (`no runes / 0% quality` → `after runes` → `target quality`). **Sceptre** quality (`Arcanist's Etcher`) only scales the granted skill gem and does **not** scale local Spirit, so Sceptres do not project quality or charge quality currency in Completion Cost.

6. **Completion Cost feeds into Effective Cost for `cp_ratio`.**
   - **Completion Cost (補裝成本)** sums missing Artificer's Orbs, missing quality currency up to the reachable quality cap, and target augments needed for unlocked sockets (already-matching unlocked sockets cost nothing; unpriced augments are omitted and noted rather than guessed).
   - `cp_ratio` divides the override metric by **Effective Cost** (`listed price + Completion Cost`), falling back to listed price when exchange rates are unavailable. The hover breakdown card (replacing native `title`) shows listed price, Completion Cost, Effective Cost, recommended socket plan, and locked Socket-Bound augment names; rows with `lockedSockets > 0` keep a compact lock badge even when `diff === 0`.

7. **Live evaluation in Result Board and Pinned Items.**
   - Both **Result Board** (dynamic PoE 2 override min/max secondary filter + board sorting, keeping ADR-0018's CSS-only row hiding) and **Pinned Items** evaluate Rune Override live against the user's current Rune Override preference rather than freezing derived numbers at pin time (preserving ADR-0017). Pinned item whitelisting adds `socketedItems`, `sanctified`, and `category`, with older pins degrading gracefully.

## Considered Options

- **Sum Runic Ward into `totalDefense` (`AR + EV + ES + Ward`)**: rejected; Ward scales on a different magnitude and its runes compete directly with `Iron Rune`, so summing them lets high-armour hybrid rolls bury high-Ward rolls.
- **Include Chaos Soul Core in Weapon Auto Optimal**: rejected; average 24 Chaos beats `Perfect Storm` (20.5) on every elemental weapon and misleads elemental attack builds that do not scale Chaos.
- **Flatten Attack Speed combos (`1× APS + Fire/Cold/Lightning/Phys`) as separate dropdown rows**: rejected; duplicates every weapon option and still fails single-hit builds unless separated. An orthogonal checkbox serves all presets in one control.
- **Fetch `poe.ninja` `type=Runes` / `SoulCores` / `Idols` separately**: rejected; adds multiple third-party calls for International only and leaves Taiwan unpriced. Official Currency Exchange CDN already returns all tradeable augments in one payload on both realms.
- **Keep `cp_ratio` on listed price only**: rejected; ranks cheap 0-socket unfinished items ahead of ready-to-equip items whose total landed cost is lower.
- **Freeze override stats inside Pinned Item snapshots**: rejected; breaks cross-item comparison when the user changes target runes and contradicts ADR-0017's raw-snapshot model.

## Consequences

- `poexd-data` owns `poe2/socketables.json` and SoulCore entries in `poe2/currency-exchange-ids.json`; future patch balance changes to rune/core/idol values reach users automatically through Data Update without an extension release.
- International PoE 2 exchange-rate loading needs an official Currency Exchange CDN fallback/overlay (already implemented for Taiwan and Market Analytics, ADR-0023 / ADR-0025) to obtain augment prices alongside core currency rates.
- Previously saved Pinned Items lacking `socketedItems` still compute overrides from `runeMods` and `sockets`, but cannot detect Socket-Bound locks until re-pinned.
- Result rows gain a lightweight custom hover card (mounted on hover, non-blocking to official `.s[data-field]` sort clicks) and contextual toolbar visibility that reduces width pressure in two-column layouts.
