# Cal's Immich fork

A public fork of Immich v4.0.0. `main` holds everything Cal runs: the Android app he uses as his
main photos app (application id `app.alextran.immich.personal`), and the server it talks to. Both
are Cal's to change: the fork exists so they can differ from upstream wherever that helps. Merging to
`main` deploys nothing: `docs/reference/server-release.md` says how to build and release the server, and how to
go back. The Fotufilm web editor lives on `spec-27-fotufilm-editor` with its glossary and ADRs; it
is not on `main` and not deployed. Nothing goes upstream: never open issues or PRs against
immich-app/immich.

Work branches from `main` and lands on `main` as a PR. Photo behaviour belongs in this fork, in the
app or the server. The nightly `immich-stack` job in the hailey repo is due to move here.

Behaviour that suits Cal but not every user, such as hearting or stacking Lightroom exports, sits
behind a personal setting in the app (`PersonalSetting`).

An edit, such as a Lightroom export, is recognised by what wrote the file (`software`, from EXIF
Software or XMP CreatorTool; `made_by.dart` lists the edit apps), never by its file name. Exports of shots from any
camera must work, not only the Pixel's `….RAW-02.ORIGINAL.jpg`. The server reads it from
every file it holds (`asset_metadata`, key `software`) and syncs it to the app; the phone's copy, matched by
checksum, fills in until then. Cal has corrected this several times: never add or reuse
a name pattern for edit status.

## Nothing private in git

The repo is public. No commit, on any branch, holds:

- pixels from Cal's photos: originals, renders, crops, thumbnails, screenshots, or image data
  inlined in tests, docs or snapshots;
- personal metadata: GPS, serial numbers, names, keywords, captions. Scrub sidecar fixtures to the
  fields the test needs;
- Adobe DCP and `.lcp` files, or VSCO profiles.

Fixtures from the library live outside git, and the repo holds a manifest of paths and hashes.

## Gates

- Mobile: `mobile/docker-build/build.sh check` (analyse, format, unit tests). Build and run the app
  through `build.sh` too; see `mobile/docker-build/README.md`. One Docker build at a time on the Mac.
- To try a change on Cal's phone, build `build.sh apk release` and `build.sh adb install -r` it over
  `app.alextran.immich.personal`, the app he uses, and say which branch it now runs. Never install the
  debug build (`app.alextran.immich.debug`) or use `build.sh run` on his phone: he doesn't use it, so
  checking a change there shows him nothing.
- Server: `pnpm --dir server run check:code` and `pnpm --dir server test --run`, when it changes.
- Web: `pnpm --dir web run check:code` and `pnpm --dir web test --run`, when it changes.

## Agent skills

- Issue tracker: GitHub Issues on XDGFX/immich, a GitHub fork of immich-app/immich. `gh` must
  target XDGFX/immich (`gh repo set-default XDGFX/immich`), never the parent. See
  `docs/agents/issue-tracker.md`.
- Triage labels: the five default roles plus `parked`. See `docs/agents/triage-labels.md`.

## Upstream's notes

The rest is upstream's. Where it disagrees with the sections above (PR text, LLM-written code,
code comments, `mise` on the Mac), the sections above win.

Immich monorepo: `server/` (NestJS API + job workers), `web/` (SvelteKit SPA), `mobile/` (Flutter), `native/` (Rust core for mobile), `machine-learning/` (FastAPI + ONNX), `e2e/` (API + Playwright tests), `packages/` (`@immich/sdk`, `@immich/cli`, plugin SDK/core, release scripts), `open-api/`, `i18n/`, `docs/`. Before changing code in `server/`, `web/`, `mobile/`, `native/`, `machine-learning/` or `e2e/`, read that folder's `AGENTS.md`.

## Rules

- No PRs of LLM-generated code; the human contributor must understand and be able to explain every change (see `CONTRIBUTING.md`).
- Do not generate PR titles, descriptions, issue text, review comments or discussion answers. Translating human-written text is fine.
- Never work on issues labelled `good first issue`; those PRs are closed automatically.
- Run every build, lint, test and codegen task through mise: `mise //<dir>:<task>`, root tasks as `mise //:<task>`. `mise tasks ls --all` lists them.
- Never hand-edit generated files: `open-api/immich-openapi-specs.json`, `packages/sdk/src/fetch-client.ts`, `mobile/generated/openapi/`, `server/src/queries/*.sql`, and Dart codegen (`*.g.dart`, `*.drift.dart`, `*.freezed.dart`, `router.gr.dart`, `lib/generated/`, `lib/platform/*.g.dart`).
- Only edit `i18n/en.json`; the other locale files come from Weblate.
- Do not add code comments. Make the code self-explanatory through naming and structure instead.
- PR titles are conventional commits. Keep a PR to one focused change.
- Sharing/asset ownership and external libraries are feature-frozen: bug fixes only.
- Renaming or removing a docs page requires an entry in `docs/static/_redirects`.

## Skills

- **Regenerate the API clients**: after any change to a server controller or DTO, run `mise //:open-api`. It rebuilds the server, rewrites the OpenAPI spec, regenerates the TypeScript SDK and the Dart client. The CI job "OpenAPI Clients" fails if this is stale. If a response field became required, the Dart client also needs a backward-compatibility patch in `open-api/patch`, checked by `flutter test test/openapi_patches_coverage.dart` (job "check-mobile-patches").
- **Add a translation string**: add the key to `i18n/en.json`, then run `mise //:i18n:format-fix` so the file stays key-sorted (CI job "Test i18n" fails otherwise). For the mobile app also run `mise //mobile:translation`. Web keys are typed against `en.json`, so the key must exist before `tsc` passes.
