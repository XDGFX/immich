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

Deploy a new `immich-render` image beside the server image whenever `engine/request/` or the host
changes: the server asks it to describe originals (lens data, camera profiles) and to render saves,
so an old one keeps describing originals as the old code did (`render.sh save` writes the image as a
tarball for `docker load` on the server's host).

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
| The private `profiles/` folder | `/profiles` (`IMMICH_RENDER_PROFILES`) | read only | Adobe's camera profiles (lens profiles from #36): Camera Raw's own folder, or a selection `engine/scripts/select-profiles.mjs` made from it. Optional: without it no camera profile is offered and everything else works. Only immich-render reads it (`camera-profiles.mjs`), scanning it on first use and again after five minutes. |
| A volume | `/var/lib/immich-render` (`IMMICH_RENDER_STATE`) | read-write | The films rendered so far, compiled again at each start. |

Environment: `IMMICH_RENDER_PORT` (3010), `IMMICH_RENDER_FILMS` (films to compile at start-up as
well as the remembered ones, comma separated, such as `portra400,trix400`). The container runs as
an unprivileged user, has a health check on `/health` (which answers 503 until the start-up
compile is done, so allow it a few minutes), and listens only for the Immich server on its Docker
network: there is no authentication. That matters more with a profiles folder: `GET /profile`
hands out data derived from Adobe's camera profiles, which may not be redistributed, to anyone who
can reach the port. Publish no port; only the Immich server may reach it, and Immich's own proxy
puts authentication in front of it for the browser. The responses say `Cache-Control: no-store`.
The compose file, mounts and memory settings belong to the hailey repo.

## What the image ships

The toolchain's Swift base image (its Swift runtime and image libraries are the library's
dependencies), LibRaw 0.22.2, libultrahdr 2.0.2, Halide's shared library (the JIT), Node 24.22.1,
`libFotufilmHost.so` with Fotufilm's film profiles, and the JavaScript of `engine/request`,
`engine/render` and `engine/fotufilm/web/src`. No browser packs, no Adobe profiles, nothing of
Cal's. Building it needs the `linux` toolchain stages (`engine/README.md`), whose LLVM stage is the
large one: `engine/README.md`, "Building, sizes and where to build", has the sizes measured and how
to move the built image to another host (`render.sh save`).

## Memory, limits and time

Measured in the container under `--memory 2g` on this Mac:

| What | Figure |
|---|---|
| The engine loaded, no film compiled | 0.14 GB |
| Five films compiled (Portra 400, Tri-X 400, CineStill 800T, Velvia 50, Gold 200) and Film off | 0.95 GB; each further film 0–0.18 GB (films share compiled variants) |
| Decoding the largest fixture, a 24.2-megapixel D3200 raw | 0.74 GB more at its peak (30.6 bytes a pixel) |
| Rendering it at full size, five films compiled | 1.75 GB peak, steady over six renders of three films |
| Two such renders sent at once (the second waits its turn; the first's pixels freed when sent) | 1.78 GB peak (cgroup `memory.peak`); 1.01 GB after, against 0.95 GB before |
| Its render time | 3.8–7.4 s; a 20-megapixel GH5 raw 3.2–5.2 s, a 12-megapixel DJI DNG 2.1 s |
| A film's first compile | 18–37 s (0.3 s for a film sharing a compiled variant; Film off 1.3 s) |

So a render costs about 33 bytes a pixel over the compiled films, and with five films compiled
2 GB holds 31 megapixels. The server refuses originals over **30 megapixels** with
`original-too-large` before decoding them (`IMMICH_RENDER_MAX_MEGAPIXELS`; read from a raw's header
by LibRaw, or from a JPEG's, PNG's, TIFF's, HEIF's, AVIF's or OpenEXR's by `image-size.mjs`), and
refuses as `undecodable-original` a file whose size neither can read. Larger originals need a
larger cap: about 33 MB more per megapixel.

A render keeps its turn in the queue until its PNG has been sent (or the caller has gone), as its
pixels are held until then: so two large renders never overlap, however slowly a caller reads.

The start-up warm-up renders a 4000 × 3000 synthetic frame through each film in use and Film off,
so a request does not wait for a compile.
