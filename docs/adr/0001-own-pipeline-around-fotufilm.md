# One pipeline of our own around Fotufilm, not immich-edit or immich-raw

The editor is written into Immich's own editor around the Fotufilm engine. It is not built on either of the two AGPL editors that already work beside Immich. Every stage runs in Fotufilm's Halide graph, so the film model, the browser preview and a CPU render on uluru all come from one source. Controls that Fotufilm lacks (curves, HSL, noise reduction, brushes and gradients) are written as Halide stages in files of our own. They plug in through two small hooks added to Fotufilm: one on the scene-linear Rec.2020 buffer before the film, one on the linear P3 buffer after it.

## Considered options

- **Build on [immich-edit](https://github.com/haavardnk/immich-edit).** It is mature and tested, and runs one wgpu/WGSL engine in the browser and natively. But it is a whole separate app that rebuilds Immich's pages. Its ~33 steps run in a fixed order in linear sRGB, and a film stage would have to be rewritten in its engine, or the frame read back from the GPU partway through, which its design doesn't allow. It also has no Lightroom support.
- **Build on [immich-raw](https://github.com/LorinMuehlebach/immich-raw).** It renders only in the browser (WebGL2), so it has no server render. Most of its processing is one shader that switches to display-encoded values partway through, so it would have to be split to fit a film stage.
- **Chain a donor's engine with Fotufilm.** Rejected: it copies a full float frame from GPU to CPU and back on every preview frame, and two engines would have to match each other's pixels in the browser and on the server.

## Consequences

- Code from either donor is **copied once**, never followed as a second upstream next to Immich's monthly rebase. From immich-raw we take only its Lightroom `crs:` parser (`packages/xmp`) as the start of Lightroom import, not its `Recipe` edit model; we copy its idea of a versioned edit format with migrations and render goldens. immich-edit is a reference for noise reduction, dehaze and mask maths, and for Svelte 5 / `@immich/ui` editor parts.
- Fotufilm's own files stay close to the original: the hooks are the only change to them. This keeps the Apache "files changed" notices small and later fixes easy to copy by hand.
- Adding a control means writing Halide C++ and rebuilding the kernels. The browser build needs a patched Halide and Emscripten, and the server needs either the Halide JIT (158 MB, 16–40 s the first time each film is used) or kernels built ahead of time.
