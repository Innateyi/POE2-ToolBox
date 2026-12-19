---
status: accepted
---

# Price Watch samples frozen queries serially with exact-currency splits instead of official Equivalent pricing

Aggregate economy sites (`poe.ninja`, `poe2scout`) track standardized currencies and uniques on the International realm, but cannot track custom rare mod combinations, specific corruption implicits, cluster jewels, or Taiwan/Tencent niche items. Phase 2 of **Market Analytics** (ADR-0025) adds **Price Watch (價格追蹤)** and **Price Sample (價格取樣)** inside the same standalone workspace so players can build personal price histories from Trade queries.

Two domain realities shape sampling:

- Every sample consumes Trade `/search` + `/fetch` requests from the same account/IP rate-limit buckets used by normal browsing, Similar Item Search (ADR-0020), and the LiveSearch Primary Page.
- Official Trade "Equivalent" price sorting mixes currencies using GGG's coarse internal ratio; on active items, the top 10 results are frequently filled by a single currency, hiding the true floor of the other currency tier.

## Decision

1. **Frozen immutable query per Price Watch.** A Price Watch is created from an existing **Bookmark** or the active Trade search and freezes its own immutable `(gameVersion, realm, league, searchId)` snapshot. Subsequent edits or deletion of the source Bookmark never alter or invalidate the accumulated time series; tracking a revised query creates a new Price Watch while the old one can be paused to keep its history.
2. **No artificial active-count cap; strictly serial, lowest-priority pacing.** Rather than hard-capping active watches (e.g. at 10), the Background scheduler runs watches strictly one at a time through an open same-origin Trade tab with a mandatory minimum inter-watch spacing and default 60-minute interval (configurable). Price Watch has the lowest priority in the extension: it only executes when Trade requests are idle, yields immediately to manual searches, Similar Item Search, LiveSearch Primary Page fetches, low rate-limit headroom, or HTTP 429, and displays the estimated full-cycle duration transparently whenever active watches stretch the effective interval.
3. **Default instant buyout with exact-currency splits.** New Price Watches default to instant buyout (showing a price-fixer warning only if the user explicitly disables it) and query ascending price separately per exact currency instead of using official Equivalent pricing:
   - **PoE 1 default:** separate `chaos` and `divine` queries (2 exact-currency series per sample).
   - **PoE 2 default:** separate `exalted` and `divine` queries (2 exact-currency series per sample), with `chaos` toggleable per watch.
   - Users may customize any watch to a single currency, additional currencies, or the original query's pricing filter.
4. **Configurable fetch depth with lightweight summary storage.** Each exact-currency query fetches the top 10 listings by default (configurable per watch, batched when above 10) and stores only compact per-currency summary statistics (`total`, `sampleCount`, `min`, `p25`, `median`) in `IndexedDB` — never raw listing item JSON — keeping full-league time series to a few megabytes while exposing both price movement (`p25` / `median`) and market supply (`total`).

## Considered Options

- **Use official Equivalent price sorting (1 query per watch):** Halves request count per tick, but GGG's coarse internal ratio distorts mixed-currency charts and causes one currency to crowd out the top 10 sample window.
- **Hard-cap simultaneously active Price Watches (e.g. 10):** Simpler to explain, but arbitrarily blocks power traders even though serial inter-watch spacing and rate-limit yielding already prevent burst 429s.
- **Link Price Watch dynamically to its source Bookmark:** Avoids copying `searchId`, but editing a Bookmark silently changes what the chart measures midway through a league.
- **Archive raw fetched listings for every Price Sample:** Enables retroactive inspection of sampled listings, but balloons local storage from megabytes to gigabytes over a league.

## Consequences

- Default two-currency splits consume twice as many `/search` + `/fetch` requests per watch as a single Equivalent query; serial pacing and visible cycle-time estimates make this cost explicit and allow users to narrow any watch to a single currency when desired.
- Price Samples are purely statistical snapshots; opening current listings for a watch jumps directly to the Trade site using its frozen `searchId`.
- Realms without automated currency conversion (such as Tencent) work natively for exact-currency watches without needing external exchange rates.
