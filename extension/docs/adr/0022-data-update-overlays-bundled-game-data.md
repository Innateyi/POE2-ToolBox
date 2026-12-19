---
status: proposed
---

# Data Update overlays Bundled Data between releases

Bundled Data reaches users only with an extension release (ADR-0013), so after a game patch the game-client layer lags until we sync, release and pass store review. That layer covers item names, Game Wording, result-row labels and tiers, and it has no official runtime source (ADR-0014). Live Trade Data and the Market Translation cache already keep the Trade layer current, so the gap is specifically the game-client layer. Example: v1.14.0 shows "Originator's Exalted Orb" in English on the Taiwan realm, while the next sync already has 開創者的崇高石. We add **Data Update (遊戲資料更新)**. The extension fetches newer poexd-data publishes on its own and uses them in place of Bundled Data, a whole batch at a time. It is on by default and can be turned off in settings.

## Decision

- **Scope.** The mechanism works for any consistency batch, but only the batches we enable get updated. Phase 1 enables `poe1/game` and `poe2/game` as they are. The batches are not split, because each locale's `stats.json` is index-aligned to `mods-tiers.json` (ADR-0019), so affix wording cannot update without tiers. Mercenary, Trade filters, Market Translation and folder icons follow later. Data only, never logic. Chrome Web Store MV3 policy allows that as long as the extension's full behaviour is in the package.
- **Size.** With all locales, a full Phase 1 batch is about 3.1 MB (`poe1/game`) and 2.3 MB (`poe2/game`) gzip-compressed. For the Display Locale plus `en` alone it would be about 1.9 MB and 1.5 MB, 9.2 MB and 6.1 MB uncompressed. The largest single file is under 4 MB. Because files are content-addressed, a later update downloads only the files whose hash changed.
- **Hosting.**
  - Primary source: a Cloudflare Worker named `poexd-data` that serves only static assets (Workers Static Assets, no script) on `*.workers.dev`. Cloudflare has folded Pages into Workers: `wrangler pages project create` now delegates to Workers, so we deploy with `wrangler deploy` and an `assets` directory. Static asset requests are not billed and do not run a script. The free plan allows 20,000 files per version and 25 MiB per file. The current output is about 3,300 files including art; game-data blobs add about 130 files per publish, so 30 days of retained blobs stay below the limit.
  - The primary URL is `https://poexd-data.poexd.workers.dev`. The `workers.dev` hostname includes the account's subdomain (`poexd`), which is part of the URL shipped in the extension. It must not change after the first release that uses Data Update, because changing it breaks the URL for installed versions.
  - Fallback: GitHub Pages (`poexd-data-dist`), which we already publish. It has a soft bandwidth limit of about 100 GB a month and fixed cache headers, so it cannot carry all traffic on its own, but it is enough when the primary fails.
  - Both mirrors use the same layout. Files are content-addressed (`blobs/<sha256>.json`), so unchanged files are shared between publishes.
  - On Cloudflare a `_headers` file sets the cache rules. It gives blobs `immutable` and the manifest a short cache lifetime. Rules for the same path stack, so a specific rule must first remove the inherited `Cache-Control` with `! Cache-Control`. Otherwise the response carries two conflicting values.
  - We keep every blob that a manifest from the last 30 days references. Each file is also kept at its path, which `scripts/sync-data.mjs` keeps reading.
  - All responses send `Access-Control-Allow-Origin: *`. GitHub Pages does so by default; on Cloudflare the `_headers` file sets it for every path.
  - No custom domain for now: the fallback to Bundled Data covers mainland China, where neither host is reliable.
- **Trust.**
  - The manifest is not signed. Integrity rests on HTTPS, each file's sha256 in the manifest, and the validation below.
  - This is enough because the extension renders all game data as plain text and never inserts it as HTML. Tampered data can at worst show wrong text; it cannot run code on the Trade page. That rule must hold: game data is never rendered as HTML.
  - The remaining risk is a compromised Cloudflare or GitHub account publishing wrong data. It is handled by securing those accounts (two-factor authentication, a CI token limited to Workers) and by redeploying correct data.
  - A response that is not the expected JSON, such as an HTML challenge or error page from a host or network in between, is rejected before hashing.
  - Every file is checked against its sha256 in the manifest, then each batch is checked for consistency with the same rules as `sync-data.mjs`: one patch, aligned indexes.
- **Compatibility.**
  - The manifest carries `manifestVersion: 1`, `generatedAt`, an optional `minExtensionVersion`, `batches[id] = { builtAt, patch, schemaVersion }` and `files[path] = { batch, sha256, bytes }`. Each file is served at `blobs/<sha256>.json`. The first Data Update `schemaVersion` is 1.
  - Bundled Data records each game batch's `builtAt` and `patch` in `data-source.json`, so the extension can compare a Data Update with what it ships.
  - An extension that cannot read a batch skips it silently. The settings page says newer data needs an update.
  - A Data Update is used only when it is newer than the batch's Bundled Data, compared by patch first and by `builtAt` when the patches are equal or missing. After an extension update ships newer Bundled Data, older Data Updates are dropped when the service worker starts.
  - Raising `minExtensionVersion` is the kill switch for an extension version that mishandles Data Updates.
- **Fetching.**
  - Only the background service worker fetches, and never while a Trade page is loading.
  - A check runs when a Trade page of a game version finishes its initial load, if the last successful check for that game version is more than 6 hours old. A check where no mirror answers does not count, so the next Trade page tries again. There is no periodic timer, so users who are not trading generate no requests. The service worker start does not check, because the worker is usually woken by a Trade page that is still loading; it only drops superseded Data Updates and expired files.
  - Each request times out after 30 seconds, so a hung connection cannot block the status shown in Settings or a reset queued behind it.
  - It downloads every locale of a batch, and only for game versions whose Trade page the user has opened. A file whose sha256 is already stored is not downloaded again.
  - Every locale, not just the Display Locale plus `en`, because the locales a page reads depend on the page: the `auto` Display Locale follows the realm, and Market Translation reads another locale's wording. With only some locales downloaded, a page could read new `mods-tiers.json` with old `stats.json` from Bundled Data, which breaks the index alignment. The cost is about 1.2 MB (`poe1/game`) and 0.8 MB (`poe2/game`) more per full update.
  - Downloaded files go to `chrome.storage.local`. The index that activates a batch is written last, so a failed update never activates a partial batch.
  - Any failure keeps the current state, and no data about the user is sent.
- **Reading.**
  - A Data Update takes Bundled Data's place in every existing fallback chain: Live Trade Data → Market Translation cache → Data Update → Bundled Data. Features and the Trade Label Resolver do not know it exists.
  - A batch is active only when every one of its files has arrived and passed validation. Otherwise the whole batch reads Bundled Data, so files from different publishes are never mixed, for example `en` from one publish and `zh-TW` from another.
  - A page reads the index once and keeps that snapshot until it reloads, so a Data Update activated while a page is open never mixes with files the page already read. For the same reason, files that the index no longer references are deleted only 24 hours after they were replaced or reset; a page that would otherwise lose a file mid-session has to fall back to Bundled Data for it, which can break index alignment. A new Data Update takes effect when the Trade page reloads.
- **Permissions and privacy.**
  - No new permission. `unlimitedStorage` is already declared. No `host_permissions` entry is needed, because the data is public and served with CORS, so Chrome does not disable the extension on update.
  - `PRIVACY.md` names Cloudflare (Workers) and GitHub Pages and says they see the user's IP address.
  - Turning the setting off returns to Bundled Data at once, and the downloaded files are deleted within a day (see Reading).
  - Settings shows each batch's source and patch, with a "立即檢查" button that reports the outcome (updated, up-to-date, failed, or needs extension update).

## Considered Options

- **Keep data bundled-only (ADR-0013)**: rejected for the game-client layer. Releases are frequent today, but the lag is worst at league launch, Edge review can take a week, and in maintenance mode data would stop reaching users entirely.
- **Split `poe*/game` into wording and tier batches and enable only wording**: rejected. Affix Game Wording (`stats.json`) has to stay with `mods-tiers.json`, the split needs catalog, validator and sync changes, and recent patch syncs needed no runtime code changes anyway. A brand-new item category still needs a release, and until then an older extension just doesn't show it.
- **Serve files from `raw.githubusercontent.com`**: rejected. GitHub tightened rate limits for unauthenticated raw downloads in 2025, and users have reported 429 responses that correlate with a Chinese `Accept-Language`, which is our audience. A branch URL is not an atomic snapshot of one publish, and the cache headers cannot be controlled.
- **GitHub Pages as the only host**: rejected. Its soft bandwidth limit would be exceeded as users grow, and it cannot mark content-addressed blobs `immutable`. It stays as the fallback.
- **Add the CDN to `host_permissions`**: rejected. A new host warning makes Chrome disable the extension until the user re-approves it, and CORS makes the permission unnecessary.
- **Periodic checks with `chrome.alarms`**: rejected. It adds a permission and wakes the extension for users who are not trading, while a check on service worker start or Trade page open, with a 6-hour minimum interval, reaches active users just as quickly.
- **Store Data Updates in IndexedDB**: rejected. Content scripts, the main readers through `loadExtensionJson`, run in the page's origin and cannot read the extension's IndexedDB. `chrome.storage.local` with `unlimitedStorage` is readable from both.
- **jsDelivr as the host**: rejected. Branch caching serves stale or mixed snapshots (ADR-0013), and it no longer has mainland China nodes.
- **Sign the manifest (ECDSA P-256, with a current and a standby key)**: rejected for now. A signature only adds protection against a compromised host account, and since game data is displayed as plain text, the worst case there is wrong text until we redeploy. Signing would cost key backups, a rotation procedure, public keys shipped in the extension, and a revocation path for a leaked key. If we later add a mirror we do not control, for example Hong Kong object storage for mainland China, we add a detached signature file then; the manifest format does not change. Web Crypto in the service worker was verified on 2026-12-03 to check P-256 signatures in IEEE P1363 encoding (`dsaEncoding: 'ieee-p1363'` in Node; Node's default DER encoding fails), so that step stays cheap.
- **Opt-in (off by default)**: rejected. Almost nobody would enable it, and it sends nothing beyond the request itself.

## Consequences

- Verified on 2026-12-03 in Chrome 158, using the dev build through `pnpm poe ext-eval`:
  - Background `fetch` works with CORS alone. Neither host is in `host_permissions`, yet `yehshune.github.io` and a `*.pages.dev` site both returned `type: "cors"` responses. A host without CORS failed with `Failed to fetch`, which shows that the CORS header, not a permission, allowed the requests.
  - `chrome.storage.local` is fast enough. Reading the 3.76 MB `poe1/mods-tiers.json` and calling `JSON.parse` took a median of 46 ms from storage versus 32 ms from the package in the background, and 51 ms versus 36 ms in a content script. `loadExtensionJson` already caches each file once per page, so no in-memory service from the background is needed.
- Verified on 2026-12-03 with a test deploy of the current output to the `poexd-data` Worker (wrangler 4.170):
  - The `_headers` rules apply: CORS `*` on every path, `max-age=60, must-revalidate` on the manifest, `max-age=31536000, immutable` on blobs, and `max-age=300` elsewhere. This holds only with `! Cache-Control` in the specific rules.
  - Responses are Brotli-compressed, and a missing path returns a real 404, not an HTML page.
  - The extension's service worker fetched the manifest and a blob with `type: "cors"`, and the blob's sha256 matched.
- Still to verify before release: the same CORS fetch in Edge and Firefox.
- poexd-data's deploy workflow gains:
  - a `wrangler deploy` of the static-assets Worker, with an API token that has Workers Scripts edit permission and the account ID as CI secrets;
  - content-addressed publishing with a `_headers` file;
  - blob retention.

  The files also stay at their paths, so `sync-data.mjs` and extensions released before Data Update keep reading them unchanged.

- Once Data Update ships, a change to a data file's shape must bump that batch's `schemaVersion`. Recent examples of such changes are the ModFamily groups and curated mod tags added to `mods-tiers.json` and the magic and rare name parts added to `result-labels.json`. Without the bump, extensions already installed would read data they do not understand.
