## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for `yehshune/PoeXD-Extension`. See `docs/agents/issue-tracker.md`.

### Triage labels

The repository uses the five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This repository uses a single-context domain documentation layout. See `docs/agents/domain.md`.

### Live verification on the official site

To inspect or verify extension behaviour on the real trade site, use `pnpm poe <command>` (run `pnpm poe help`) against the `pnpm dev` browser (CDP port 9222). Do not write one-off `connectOverCDP` scripts. See `.claude/skills/poe-live/SKILL.md` for the rules (close trade tabs before editing code, rate-limited commands, Cloudflare).

### File size limit

Source and test files may not exceed 800 lines. The pre-commit hook (`.githooks/pre-commit`, enabled by `pnpm install`) and CI run `pnpm check:size`. Run by hand, it also reports how many files sit between 501 and 800 lines; that number is for reference only, so do not split a file because it crossed 500. Files that were already over the limit are listed in `scripts/file-size/baseline.json` and may only shrink; after shrinking one, run `pnpm check:size --update-baseline`. Locale message files under `utils/i18n/messages/` are exempt.

When a file reaches the limit:

1. First delete duplicated or dead code and simplify.
2. Split only when the file really holds more than one responsibility: extract components, composables or pure modules along behaviour that changes together; split tests by the behaviour or scenario under test.
3. Never split mechanically: no `part1`/`part2` files, no modules that only forward calls or re-export, no single-use helpers extracted just to save lines.
4. If no sensible boundary exists, stop and explain instead of forcing a split. Never raise or add baseline entries to get a commit through.
