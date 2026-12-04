# Cal's Immich fork

A private copy of Immich v3.4.2 with a Fotufilm-based photo editor. Nothing goes upstream:
never open issues or PRs against immich-app/immich.

## Nothing private in git

The repo may go public. No commit, on any branch, holds:

- pixels from Cal's photos: originals, renders, crops, thumbnails, screenshots, or image data
  inlined in tests, docs or snapshots;
- personal metadata: GPS, serial numbers, names, keywords, captions. Scrub sidecar fixtures to the
  fields the test needs;
- Adobe DCP and `.lcp` files, VSCO profiles, or maker logos.

Fixtures from the library live outside git, and the repo holds a manifest of paths and hashes.

## Gates

- `pnpm --dir server run check:code` (format, lint, typecheck)
- `pnpm --dir server test --run`
- `pnpm --dir web run check:code` (format, lint, svelte-check, typecheck)
- `pnpm --dir web test --run`
- `pnpm --filter @immich/edit-model test --run` (the edit model, shared by both; build it with
  `pnpm --filter @immich/edit-model build` before the server and web gates, as with `@immich/sdk`)

## Agent skills

### Issue tracker

GitHub Issues on XDGFX/immich (private, not a GitHub fork). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles plus `parked`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.
