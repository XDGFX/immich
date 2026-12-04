# Cal's Immich fork

A private copy of Immich v3.4.2 with a Fotufilm-based photo editor. Nothing goes upstream:
never open issues or PRs against immich-app/immich.

## Gates

- `pnpm --dir server run check:code` (format, lint, typecheck)
- `pnpm --dir server test --run`
- `pnpm --dir web run check:code` (format, lint, svelte-check, typecheck)
- `pnpm --dir web test --run`

## Agent skills

### Issue tracker

GitHub Issues on XDGFX/immich (private, not a GitHub fork). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles plus `parked`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.
