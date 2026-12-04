# immich-render

The long-lived container that renders an edit at full size on Cal's server (spec #27, ticket #31).
Its API, and the engine request it takes, are in `engine/request/README.md`.

It is Fotufilm's C host library (`fotufilm.h`, built from `engine/fotufilm` with the Halide JIT)
behind a small Node server (`server.mjs`) through a Node-API addon (`addon.cpp`). The server turns
the engine request into Fotufilm's edit with `engine/request/engine-request.mjs`, the same module
the browser bundle uses, so a request means one thing on both. It renders one image at a time,
returns a 16-bit Display P3 PNG (`png16.mjs`), and compiles the films in use at start-up.

## Build and run

From the repo root, with Docker:

```sh
engine/scripts/render.sh build        # the image `immich-render` (Dockerfile target `render`)
engine/scripts/render.sh run immich-render 3010 /path/to/photos [/path/to/profiles]
curl -s localhost:3010/health
```

`render.sh run` is what a deployment does, as one `docker run`:

```sh
docker run -d --name immich-render --memory 2g --memory-swap 2g \
  -v /photos:/photos:ro -v /profiles:/profiles:ro \
  -v immich-render-state:/var/lib/immich-render \
  immich-render
```

| Mount | In the container | Mode | What |
|---|---|---|---|
| The photos share | `/photos` (`IMMICH_RENDER_ORIGINALS`) | read only | Originals. Paths in requests are under it; Immich's server maps its own path to this one (`IMMICH_RENDER_ORIGINALS_MAP`, server side). |
| The private `profiles/` folder | `/profiles` (`IMMICH_RENDER_PROFILES`) | read only | Adobe camera and lens profiles. Optional; nothing reads it yet (#30, #36). |
| A volume | `/var/lib/immich-render` (`IMMICH_RENDER_STATE`) | read-write | The films rendered so far, compiled again at each start. |

Environment: `IMMICH_RENDER_PORT` (3010), `IMMICH_RENDER_FILMS` (films to compile at start-up as
well as the remembered ones, comma separated, such as `portra400,trix400`). The container runs as
an unprivileged user, has a health check on `/health` (which answers 503 until the start-up
compile is done, so allow it a few minutes), and listens only for the Immich server on its Docker
network: there is no authentication. The compose file, mounts and memory settings belong to the
hailey repo.

## What the image ships

The toolchain's Swift base image (its Swift runtime and image libraries are the library's
dependencies), LibRaw 0.22.2, libultrahdr 2.0.2, Halide's shared library (the JIT), Node 24.22.1,
`libFotufilmHost.so` with Fotufilm's film profiles, and the JavaScript of `engine/request`,
`engine/render` and `engine/fotufilm/web/src`. No browser packs, no Adobe profiles, nothing of
Cal's. Building it needs the `linux` toolchain stages (`engine/README.md`), whose LLVM stage is the
large one; see the hand-off notes for the sizes measured.

## Memory and time

A film's first render after start-up compiles it, 13–25 s; the start-up warm-up renders a 4000 ×
3000 synthetic frame through each film in use and Film off so a request does not wait for that.
Measured figures for full-size renders are in the hand-off notes.
