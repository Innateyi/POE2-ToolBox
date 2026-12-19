---
status: proposed
amends: ADR-0020
---

# Bundle WebPoB calculation engine and data via poexd-data for optional Build Context evaluation

Players who already import their Path of Building builds into PoeXD (`StoredPobBuild.code` retains the full raw export code) want Similar Item Search to go beyond stat similarity: ignoring already-overcapped resistances or attributes, weighting mods by real build impact, and simulating DPS/EHP changes (including after a candidate's PoE 1 Craft Plan is applied). We will integrate the MIT-licensed pure-TypeScript calculation engine from [zhnpeng/WebPoB](https://github.com/zhnpeng/WebPoB) (`@webpob/calc` + `@webpob/codec`), executed lazily inside a dedicated Extension Web Worker, and source its latest single-version PoE 1 and PoE 2 calculation datasets through `poexd-data` (ADR-0013), shipped initially inside the extension bundle.

Measured on 2026-11-28 against `.output/chrome-mv3` (34.83 MB raw / 7.94 MB `.zip`): the latest single-version PoE 1 + PoE 2 WebPoB calculation JSONs (gems, latest passive tree per game, uniques, bases, clusters, PoE 2 runes — excluding historical trees and the 5.79 MB pre-compressed timeless jewel seed LUTs) total 12.31 MB raw but compress to **1.60 MB** in `.zip` (~1.9 MB including minified worker JS), bringing the package to ~9.8 MB `.zip` with zero additional host permissions, zero RAM overhead until invoked, and full offline availability.

## Decision

1. **Architecture seams in `utils/similar-item-search`.** Similar Item Search separates four stages so PoB integration plugs in without rewriting core search or crafting logic:
   - `CraftPlanner` produces each candidate's post-craft virtual item, Craft Plan, and Effective Cost (PoE 1 only).
   - `WeightProvider` supplies stat weights for official `weight` queries (default: Tier × dynamic market × slot soft-cap normalization; with Build Context: marginal perturbation ΔDPS / ΔEHP weights from WebPoB, down-weighting overcapped resistances and surplus attributes).
   - `CandidateEvaluator` scores the post-craft virtual item (default: `scoreSimilarity`; with Build Context: converts via existing `buildPobItemText` into WebPoB `parseItemText` and runs `calculateBuild` in the Web Worker to produce `ΔDPS%` and `ΔEHP%`).
   - Ordering and the Pareto chart plot `(Effective Cost, active metric)`, letting users switch the Y-axis between Similarity, ΔDPS, and ΔEHP when a Build Context is active.
2. **Opt-in Build Context UX.** Build Context defaults to **off** in Similar Item Search so guide builds saved in the PoB sidebar are never applied unintentionally. Only when at least one same-version PoB build is stored does the panel offer a compact Build selector (auto-matching slot from item category, with manual slot override for dual rings/weapons).
3. **Bundled first via `poexd-data`, remote-download ready later.** Calculation datasets are produced by `poexd-data` as versioned batches (ADR-0013) and initially synced into `public/json/` via `pnpm data:sync` so users face no new permission prompt and zero network latency. The 5.79 MB timeless jewel seed tables are excluded initially. Because `poexd-data`'s manifest and batch verification are already designed for runtime remote loading (ADR-0013), these PoB datasets can migrate to remote on-demand downloads later alongside translations and other data batches in a single unified mechanism.

## Considered Options

- **Download PoB calculation datasets remotely at runtime from day one (using `optional_host_permissions` + IndexedDB)**: deferred, not rejected. Adding `optional_host_permissions` and a remote cache pipeline just for ~1.9 MB compressed `.zip` is premature complexity today; keeping the data in `poexd-data` batches preserves a clean future migration path when translations and other shards move to runtime remote downloads together.
- **Include the 5.79 MB timeless jewel seed lookup tables in the initial bundle**: rejected for now. Those binary tables are already compressed and would nearly double the incremental `.zip` cost for a niche subset of builds; core build calculations remain accurate without them.
- **Build a separate "PoB Upgrade Finder" panel instead of attaching Build Context to Similar Item Search**: rejected. It would duplicate draft editing, rate-limited search orchestration, Craft Plan simulation, synthetic official result rendering, and the Pareto chart.

## Consequences

- `poexd-data` gains new PoE 1/2 calculation batches (including a lightweight PoE 1 base-item stats table and official `CraftingBenchOptions` currency costs needed earlier by ADR-0020's Craft Planner, which WebPoB's local item math reuses directly).
- The extension `.zip` grows by roughly 1.9 MB when Stage 3 ships, while idle memory and startup time stay unchanged because the Web Worker and JSON datasets load lazily on demand.
- WebPoB calculations are presented as approximate comparative estimates within the same build (relative ranking across candidates), not guaranteed 100% parity with niche desktop PoB mechanics.
