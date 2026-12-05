// Immich fork: not part of Fotufilm. The scene pass (Immich/Detail.h) for the Linux host: our
// stages that read neighbouring pixels, run on the scene before Fotufilm's kernels.
#ifndef FOTUFILM_IMMICH_DETAIL_H
#define FOTUFILM_IMMICH_DETAIL_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// How far the pass reads around a pixel, in pixels, for a frame of `frame_width` × `frame_height`
/// rendered at `scale` pixels per pixel of the original, with `values` as
/// engine/request/immich-controls.mjs gives them (`count` of them); -1 when the pass has nothing to do.
int32_t fotufilm_immich_detail_reach(const float *values, int32_t count, float scale,
                                     int32_t frame_width, int32_t frame_height);

/// Runs the pass over a whole frame in place: `rgba` is `width` × `height` scene-linear Rec. 2020
/// RGBA. Works in tiles, holding back only the rows a later tile still reads. Returns 0, or -1 with
/// `error` set.
int32_t fotufilm_immich_detail_frame(float *rgba, int32_t width, int32_t height, float scale,
                                     const float *values, int32_t count, char *error,
                                     size_t error_size);

/// `fotufilm_immich_detail_frame` with tiles of `tile_width` × `tile_height`, for tests.
int32_t fotufilm_immich_detail_frame_tiles(float *rgba, int32_t width, int32_t height, float scale,
                                           const float *values, int32_t count, int32_t tile_width,
                                           int32_t tile_height, char *error, size_t error_size);

/// Runs the pass over one rectangle for tests: `input` is `width` × `height` RGBA at
/// (`origin_x`, `origin_y`) of a `frame_width` × `frame_height` frame whose every row is in
/// `frame` (for the grids); `output` gets the same rectangle.
int32_t fotufilm_immich_detail_rectangle(const float *frame, const float *input, float *output,
                                         int32_t width, int32_t height, int32_t origin_x,
                                         int32_t origin_y, int32_t frame_width, int32_t frame_height,
                                         float scale, const float *values, int32_t count, char *error,
                                         size_t error_size);

#ifdef __cplusplus
}
#endif

#endif
