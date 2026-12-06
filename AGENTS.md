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
The exception: Cal chose the photos in the engine fixture manifest (`engine/fixtures/manifest.json`)
to be public, so renders of them and data derived from their pixels may be committed. Their
originals and their metadata still may not.

## Gates

- `pnpm --dir server run check:code` (format, lint, typecheck)
- `pnpm --dir server test --run`
- `pnpm --dir web run check:code` (format, lint, svelte-check, typecheck)
- `pnpm --dir web test --run`
- `pnpm --filter @immich/edit-model test --run` (the edit model, shared by both; build it with
  `pnpm --filter @immich/edit-model build` before the server and web gates, as with `@immich/sdk`)

### Opt-in checks

Not gates, because what they need is not in git. Run them when the engine, the render seam or the
editor's preview changes.

- The darkroom against the real browser engine: put a bundle of the current API version
  (`ENGINE_API_VERSION` in `web/src/lib/engine/engine.ts`) in `web/static/engine`
  (`engine/scripts/build-wasm.sh`, or a copy), then `pnpm --dir web run test:engine`. It fails
  without a bundle.
- An original with only a Lightroom edit, opened with Adobe Standard from the real profile and again
  with no profiles folder (`web/test/engine/darkroom-camera-profile.spec.ts`, part of
  `test:engine`). It needs that bundle, `originals/d3200.nef` in the fixtures directory
  (`$IMMICH_ENGINE_FIXTURES`), and for the first case an `immich-render` at `IMMICH_RENDER_TEST_URL`
  that mounts the fixtures directory at `IMMICH_RENDER_TEST_ORIGINALS` (default `/photos`) and this
  Mac's Camera Raw folder as its profiles folder. It fails when any of these is missing.
- A save rendered by the real `immich-render` into Immich's edited files, with a folder the
  container mounts at `/photos`, and a camera raw rendered with Adobe Standard from this Mac's Camera
  Raw folder (`$ORIGINALS/originals/d3200.nef`, or `IMMICH_RENDER_TEST_RAW`; a copy-on-write clone
  of the fixture keeps the spec's temporary files out of the fixtures directory). The spec runs only
  with `IMMICH_RENDER_TEST_URL` set, and fails if nothing answers there or no profile is offered:

  ```sh
  engine/scripts/render.sh run immich-render-test 3011 "$ORIGINALS" "/Library/Application Support/Adobe/CameraRaw"
  IMMICH_RENDER_TEST_URL=http://127.0.0.1:3011 IMMICH_RENDER_TEST_ORIGINALS="$ORIGINALS" \
    pnpm --dir server run test:medium --run test/medium/specs/services/fotufilm-render-real.spec.ts
  docker stop immich-render-test
  ```

## Agent skills

### Issue tracker

GitHub Issues on XDGFX/immich (private, not a GitHub fork). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles plus `parked`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.
