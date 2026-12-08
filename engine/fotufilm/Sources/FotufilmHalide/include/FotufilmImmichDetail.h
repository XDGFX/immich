// Immich fork: not part of Fotufilm. Our stages that run on the scene before Fotufilm's kernels,
// for the Linux host: the geometry stage (Immich/Geometry.h), then the scene pass (Immich/Detail.h).
#ifndef FOTUFILM_IMMICH_DETAIL_H
#define FOTUFILM_IMMICH_DETAIL_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// How far the pass reads around a pixel, in pixels, for a frame of `frame_width` × `frame_height`
/// rendered at `scale` pixels per pixel of the original, with `values` as
/// engine/request/immich-controls.mjs gives them (`count` of them) and `masks` as
/// engine/request/masks.mjs gives them (`mask_length` doubles; none when 0); -1 when the pass has
/// nothing to do, or the masks are malformed.
int32_t fotufilm_immich_detail_reach(const float *values, int32_t count, float scale,
                                     int32_t frame_width, int32_t frame_height, const double *masks,
                                     int64_t mask_length);

/// Runs the pass over a whole frame in place: `rgba` is `width` × `height` scene-linear Rec. 2020
/// RGBA. Works in tiles, holding back only the rows a later tile still reads. Returns 0, or -1 with
/// `error` set.
int32_t fotufilm_immich_detail_frame(float *rgba, int32_t width, int32_t height, float scale,
                                     const float *values, int32_t count, const double *masks,
                                     int64_t mask_length, char *error, size_t error_size);

/// `fotufilm_immich_detail_frame` with tiles of `tile_width` × `tile_height`, for tests.
int32_t fotufilm_immich_detail_frame_tiles(float *rgba, int32_t width, int32_t height, float scale,
                                           const float *values, int32_t count, const double *masks,
                                           int64_t mask_length, int32_t tile_width, int32_t tile_height,
                                           char *error, size_t error_size);

/// `fotufilm_immich_detail_frame` as the browser runs it while noise reduction is unchanged, in its
/// two halves (Detail.h DetailSplit): the denoised scene, then the rest from it. One tile, for tests.
int32_t fotufilm_immich_detail_frame_split(float *rgba, int32_t width, int32_t height, float scale,
                                           const float *values, int32_t count, const double *masks,
                                           int64_t mask_length, char *error, size_t error_size);

/// Runs the pass over one rectangle for tests: `input` is `width` × `height` RGBA at
/// (`origin_x`, `origin_y`) of a `frame_width` × `frame_height` frame whose every row is in
/// `frame` (for the grids); `output` gets the same rectangle.
int32_t fotufilm_immich_detail_rectangle(const float *frame, const float *input, float *output,
                                         int32_t width, int32_t height, int32_t origin_x,
                                         int32_t origin_y, int32_t frame_width, int32_t frame_height,
                                         float scale, const float *values, int32_t count,
                                         const double *masks, int64_t mask_length, char *error,
                                         size_t error_size);

/// The geometry stage (Immich/Geometry.h) for the Linux host: `output` (`output_width` ×
/// `output_height` RGBA, the frame at the render's scale) from `input` (the photograph at the
/// render's scale, `input_width` × `input_height` RGBA), with `values` and the radius `table`
/// (4 floats a sample, `samples` of them; `samples` 0 for none) as engine/request/geometry.mjs
/// `geometryPlan` gives them. Works in bands of rows. Returns 0, or -1 with `error` set.
int32_t fotufilm_immich_geometry(const float *input, int32_t input_width, int32_t input_height,
                                 float *output, int32_t output_width, int32_t output_height,
                                 const float *values, int32_t count, const float *table, int32_t samples,
                                 char *error, size_t error_size);

/// As `fotufilm_immich_geometry`, for tests: the output rectangle at (`origin_x`, `origin_y`) of the
/// frame, from the photograph's rectangle at (`input_x`, `input_y`).
int32_t fotufilm_immich_geometry_rectangle(const float *input, int32_t input_x, int32_t input_y,
                                           int32_t input_width, int32_t input_height, float *output,
                                           int32_t origin_x, int32_t origin_y, int32_t output_width,
                                           int32_t output_height, const float *values, int32_t count,
                                           const float *table, int32_t samples, char *error,
                                           size_t error_size);

#ifdef __cplusplus
}
#endif

#endif
