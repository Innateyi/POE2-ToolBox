---
status: accepted
---

# Taiwan realm price conversion uses the official public Currency Exchange CDN

Price conversion previously supported only the International realm (`*.pathofexile.com`) because `poe.ninja` does not index Taiwan (`pathofexile.tw`) or Tencent (`poe.game.qq.com`) leagues.

Grinding Gear Games publishes hourly aggregated Currency Exchange snapshots on the official Taiwan CDN without authentication, cookies, OAuth, or Cloudflare challenges:

- PoE 1: `https://webtw.poecdn.com/api/currency-exchange/{hourTimestamp}`
- PoE 2: `https://webtw.poecdn.com/api/currency-exchange/poe2/{hourTimestamp}`

Because `https://webtw.poecdn.com/*` is already declared in `host_permissions` for Market Translation (ADR-0012), enabling Taiwan price conversion requires no new browser permission.

## Design

1. **Metadata-to-Trade-ID mapping (`poexd-data`)**: Official Currency Exchange pairs are keyed by internal `BaseItemTypes.Id` paths (such as `Metadata/Items/Currency/CurrencyRerollRare`), whereas Trade listings (`listing.price.currency`) use `/api/trade{,2}/data/static` IDs (`chaos`, `divine`, `exalted`). `poexd-data` generates `<version>/currency-exchange-ids.json` in the `<version>/game` batch (ADR-0013), so new league currencies flow automatically through Data Update (ADR-0022). The extension also ships a small fallback map for core currencies so conversions remain resilient if the asset is unavailable.
2. **Adaptive hourly lookback**: Completed hourly snapshots are written on the UTC hour (the in-progress hour returns HTTP 404). The Taiwan adapter fetches the latest completed hour first (1 request in active leagues). Only when core currencies are missing for the active league (off-peak hours, HC/Standard, or late-league PoE 2) does it step back up to 6 hours, merging `volume_traded` with a `0.5^offset` recency decay so newer trades dominate while older hours backfill gaps.
3. **Liquidity-weighted multi-hop rate solver**: PoE 2 economies shift from `exalted`-centric early in a league to `divine`/`chaos`-centric later. `solveTwCurrencyRates` resolves core hubs (`chaos`, `divine`, `exalted`) from the version's primary anchor (`chaos` for PoE 1, `divine` for PoE 2), then prices every other currency via liquidity-weighted edges to those hubs (plus a 2-hop pass for edge currencies). It produces the same `CurrencyRateSnapshot` consumed by result rows, Result Board, Pinned Items, and Similar Item Search.
4. **PoE 2 missing-`exalted` fallback**: In `compareListingPrice`, PoE 2 keeps converting to `exalted` whenever an `exalted` rate is present; if `exalted` is absent (e.g. late-league Taiwan), it falls back to `divine` / `chaos` using the same threshold rule as PoE 1.
5. **Realm-isolated economy caching**: `EconomyRateRequest`, `EconomyMetadataRequest`, and `EconomyChange` accept an optional `realm` (defaulting to `'international'`). International cache keys stay unchanged; Taiwan caches are namespaced under `garena-tw` with the same 60-minute TTL.

## Considered Options

- **Calling `pathofexile.tw/api/currency-exchange` directly**: rejected; returns `401 Unauthorized` and requires confidential OAuth (`service:cxapi`).
- **Scraping live bulk exchange listings (`/api/trade/exchange`)**: rejected; subject to strict Trade API rate limits and Cloudflare, whereas `webtw.poecdn.com` is an Akamai-cached public endpoint explicitly published for hourly aggregates.
- **Enabling Tencent (`poe.game.qq.com`) via the same mechanism**: deferred; verified `poecdn.game.qq.com/api/currency-exchange/{hourTimestamp}` returns `401 Authorization Required`.
