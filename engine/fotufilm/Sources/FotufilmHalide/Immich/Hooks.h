// Immich fork: not part of Fotufilm. The two places our own Halide stages join Fotufilm's graph
// (ADR 0001). Every backend (Linux JIT, wasm SIMD, WebGPU) builds from this header, so a stage
// added here reaches all of them. The stages themselves are in Stages.h.
//
// Both hooks are per-pixel: they take and return expressions for one pixel's three channels. A
// stage that needs neighbouring pixels (clarity, sharpening, noise reduction) needs a Func-level
// hook in Graph/Frame.h instead; that is for the ticket that adds the first such stage.
#pragma once

#include <Halide.h>

#include "Stages.h"

namespace fotufilm::immich {

/// Scene-linear Rec.2020, after Fotufilm's creative controls (white balance, highlights and
/// shadows, saturation, vibrance) and before the film exposes it. Film off takes the same path.
inline RGB pre_film(Halide::ImageParam &configuration, RGB scene,
                    Halide::Expr frame_x, Halide::Expr frame_y, bool approximate) {
    (void)frame_x, (void)frame_y;
    return light_tone(configuration, scene, approximate);
}

/// Linear Display P3 after the print (or after the film-free print), before Fotufilm's colour
/// grade and the output encode. `x` and `y` are the pixel in the buffer being developed.
inline RGB post_film(Halide::ImageParam &configuration, RGB display, Halide::Expr x,
                     Halide::Expr y, bool approximate) {
    (void)approximate;
    return grain(configuration, display, x, y);
}

/// False once a post-film stage exists. While it is true the film path's graph is exactly
/// Fotufilm's: no Func is added, so no kernel or golden changes.
inline constexpr bool kPostFilmIsIdentity = false;

/// The film path's form of `post_film`, over the print's display Func. Graph/Frame.h stores
/// `display` before calling it, or each output channel would recompute all three through the
/// paper cube.
inline Halide::Func post_film(Halide::ImageParam &configuration, Halide::Func display,
                              Halide::Var x, Halide::Var y, Halide::Var c, bool approximate) {
    if (kPostFilmIsIdentity) return display;
    RGB out = post_film(configuration, {display(x, y, 0), display(x, y, 1), display(x, y, 2)},
                        x, y, approximate);
    Halide::Func hooked("immich_post_film");
    hooked(x, y, c) = Halide::mux(c, {out.r, out.g, out.b});
    return hooked;
}

} // namespace fotufilm::immich
