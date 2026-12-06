// Changed in the Immich fork (Apache-2.0 §4(b)): a photograph (not a negative or a scan exposure)
// develops through the native portable decoder, ffc_decode_raw in RawDecode.cpp, so the browser
// and the Linux host share one raw development and engine input fixes 1, 2, 5 and 6, and fix 7's
// flag (raw_dng_colour).
#include <libraw/libraw.h>
#include <algorithm>
#include <cstdint>
#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>
#include <emscripten.h>
#include "fotufilm_codecs.h"
#include "ImmichRawFixes.hpp"

EM_JS(void, report_raw_progress, (const char *stage, int iteration, int expected), {
    if (globalThis.onRawProgress)
        globalThis.onRawProgress(UTF8ToString(stage), iteration, expected);
});

namespace {
std::unique_ptr<LibRaw> decoder;
libraw_processed_image_t *image = nullptr;
int status = 0;
float sceneScale = 1;
// Immich fork: the as-shot white the native development found (CIE 1931 xy), 0 when unknown.
float asShotX = 0, asShotY = 0;
// Immich fork: the EXIF orientation the native development applied (ffc_image.orientation).
int32_t rawOrientation = 1;
bool negativeCapture = false;
constexpr uint64_t maxPixels = 120000000;
// Immich fork: the photograph's file, its native development as 16-bit samples, and whether that
// went through the DNG's own colour.
std::vector<uint8_t> source;
// Immich fork: the native development's scene light as it decoded, 32-bit floats (raw_float).
std::vector<float> developed;
unsigned developedWidth = 0, developedHeight = 0;
bool dngColour = false;
// Immich fork: the development's camera matrix and neutral, which a camera profile reads
// (ffc_camera_profile_apply).
float cameraMatrix[9] = {}, cameraNeutral[3] = {};
const char *nativeError = nullptr; // the native decoder's own message, when it fails

int progress(void *, LibRaw_progress stage, int iteration, int expected) {
    const char *label = nullptr;
    switch (stage) {
        case LIBRAW_PROGRESS_OPEN: label = "Reading camera metadata"; break;
        case LIBRAW_PROGRESS_IDENTIFY: label = "Identifying camera and sensor"; break;
        case LIBRAW_PROGRESS_SIZE_ADJUST: label = "Reading sensor dimensions"; break;
        case LIBRAW_PROGRESS_LOAD_RAW: label = "Unpacking RAW sensor data"; break;
        case LIBRAW_PROGRESS_RAW2_IMAGE: label = "Preparing sensor pixels"; break;
        case LIBRAW_PROGRESS_REMOVE_ZEROES:
        case LIBRAW_PROGRESS_BAD_PIXELS: label = "Correcting sensor pixels"; break;
        case LIBRAW_PROGRESS_DARK_FRAME: label = "Subtracting dark frame"; break;
        case LIBRAW_PROGRESS_SCALE_COLORS: label = "Applying camera white balance"; break;
        case LIBRAW_PROGRESS_PRE_INTERPOLATE: label = "Preparing demosaic"; break;
        case LIBRAW_PROGRESS_FOVEON_INTERPOLATE:
        case LIBRAW_PROGRESS_INTERPOLATE: label = "Demosaicing sensor colors"; break;
        case LIBRAW_PROGRESS_MIX_GREEN: label = "Combining green channels"; break;
        case LIBRAW_PROGRESS_MEDIAN_FILTER: label = "Reducing color artifacts"; break;
        case LIBRAW_PROGRESS_HIGHLIGHTS: label = "Blending clipped highlights"; break;
        case LIBRAW_PROGRESS_FUJI_ROTATE:
        case LIBRAW_PROGRESS_FLIP: label = "Applying camera orientation"; break;
        case LIBRAW_PROGRESS_APPLY_PROFILE: label = "Applying camera color profile"; break;
        case LIBRAW_PROGRESS_CONVERT_RGB: label = "Converting to linear working color"; break;
        case LIBRAW_PROGRESS_STRETCH: label = "Correcting pixel aspect ratio"; break;
        default: break;
    }
    if (label) report_raw_progress(label, iteration, expected);
    return 0;
}
}

extern "C" {
void raw_close() {
    if (image) LibRaw::dcraw_clear_mem(image);
    image = nullptr;
    decoder.reset();
    sceneScale = 1;
    asShotX = asShotY = 0;  // Immich fork
    rawOrientation = 1;     // Immich fork
    negativeCapture = false;
    source = {};
    developed = {};
    developedWidth = developedHeight = 0;
    dngColour = false;
    std::fill(cameraMatrix, cameraMatrix + 9, 0.0f);  // Immich fork
    std::fill(cameraNeutral, cameraNeutral + 3, 0.0f);
    nativeError = nullptr;
}
// A negative: no rendering of its own. An exposure of a trichromatic scan, also: the camera's
// daylight balance rather than the shot's, so its light keeps its colour, and each colour from its
// own photosites (half size).
static int open_capture(void *bytes, unsigned length, bool negative, bool exposure = false) {
    raw_close();
    negative = negative || exposure;
    negativeCapture = negative;
    decoder = std::make_unique<LibRaw>();
    decoder->set_progress_handler(progress, nullptr);
    decoder->imgdata.rawparams.max_raw_memory_mb = 768;
    auto &p = decoder->imgdata.params;
    p.output_color = 8; // Linear Rec.2020, the film engine's scene space.
    p.output_bps = 16;
    p.gamm[0] = p.gamm[1] = 1;
    p.no_auto_bright = 1;
    p.adjust_maximum_thr = 0; // Keep the camera's white level, not the frame's peak.
    p.use_camera_wb = exposure ? 0 : 1;
    p.use_camera_matrix = 1;
    p.half_size = exposure ? 1 : 0;
    // Repair chroma where sensor channels clip at different white-balance gains.
    // Unclip (1) leaves those unequal channels magenta after color conversion.
    p.highlight = negative ? 1 : 2; // Negative scans must not reconstruct film densities.
    if (negative) {
        p.exp_correc = 0;
        p.threshold = 0;
        p.med_passes = 0;
        p.fbdd_noiserd = 0;
        p.dcb_enhance_fl = 0;
    }
    p.user_qual = 3;
    p.user_flip = -1; // Apply the file's orientation exactly once.
    status = decoder->open_buffer(bytes, length);
    if (!status) {
        const auto &s = decoder->imgdata.sizes;
        if (!s.width || !s.height || uint64_t(s.width) * s.height > maxPixels
            || uint64_t(s.raw_width) * s.raw_height > maxPixels + 4000000)
            status = LIBRAW_TOO_BIG;
    }
    if (!status && !negative) {
        // Immich fork: keep the file for the native development, and report the white it
        // seeds (fix 1) through raw_camera_wb.
        const auto *first = static_cast<const uint8_t *>(bytes);
        source.assign(first, first + length);
        immich_fixes::seedAsShotWhite(*decoder, source);
    }
    return status;
}
// Immich fork: the native development of a photograph (ffc_decode_raw), handed to JavaScript as
// LibRaw's output was, 16-bit linear Rec. 2020 with a scene scale; the scale is the frame's
// brightest sample, so highlights above diffuse white keep their range.
static int develop_natively() {
    FILE *file = std::fopen("/photo.raw", "wb");
    if (!file) return LIBRAW_IO_ERROR;
    const bool written = std::fwrite(source.data(), 1, source.size(), file) == source.size();
    std::fclose(file);
    source = {};
    if (!written) return LIBRAW_IO_ERROR;
    // The working estimate is deliberately generous (RawDecode.cpp); the heap may grow to 4 GB.
    ffc_raw_limits limits{512ull << 20, maxPixels, 3584ull << 20};
    ffc_image image{};
    uint32_t sourceWidth = 0, sourceHeight = 0;
    static char error[256];
    const int decoded = ffc_decode_raw("/photo.raw", FFC_DECODE_SCENE, 0, &limits, &image,
                                       &sourceWidth, &sourceHeight, error, sizeof error);
    std::remove("/photo.raw");
    if (decoded != FFC_RAW_OK) {
        nativeError = error;
        return decoded == FFC_RAW_UNSUPPORTED ? LIBRAW_FILE_UNSUPPORTED : LIBRAW_DATA_ERROR;
    }
    // Immich fork: handed over as the floats it decoded, as the Linux host develops them; 16-bit
    // codes scaled by the frame's peak lost the shadows' precision and every negative component.
    const size_t count = size_t(image.width) * image.height;
    developed.resize(count * 3);
    for (size_t i = 0; i < count; ++i)
        for (int c = 0; c < 3; ++c) developed[i * 3 + c] = image.rgba[i * 4 + c];
    developedWidth = image.width;
    developedHeight = image.height;
    dngColour = image.dng_colour != 0;
    sceneScale = 65535;  // Immich fork: the samples are scene light already (scale 1)
    asShotX = image.as_shot_x;  // Immich fork
    asShotY = image.as_shot_y;
    rawOrientation = image.orientation;
    std::copy(image.camera_matrix, image.camera_matrix + 9, cameraMatrix);  // Immich fork
    std::copy(image.camera_neutral, image.camera_neutral + 3, cameraNeutral);
    ffc_image_free(&image);
    return LIBRAW_SUCCESS;
}
int raw_open(void *bytes, unsigned length) { return open_capture(bytes, length, false); }
int raw_open_negative(void *bytes, unsigned length) { return open_capture(bytes, length, true); }
int raw_open_exposure(void *bytes, unsigned length) { return open_capture(bytes, length, true, true); }
int raw_unpack() {
    if (decoder && !negativeCapture) return status = LIBRAW_SUCCESS; // Immich fork: native path unpacks
    return status = decoder ? decoder->unpack() : LIBRAW_OUT_OF_ORDER_CALL;
}
int raw_process() {
    if (!decoder) return status = LIBRAW_OUT_OF_ORDER_CALL;
    if (!negativeCapture) return status = develop_natively(); // Immich fork
    status = decoder->dcraw_process();
    if (!status) image = decoder->dcraw_make_mem_image(&status);
    // Immich fork: LibRaw's flip as its EXIF orientation, as the native development reports it.
    static constexpr int32_t kFlipOrientation[8] = {1, 2, 4, 3, 5, 8, 6, 7};
    if (!status) rawOrientation = kFlipOrientation[decoder->imgdata.sizes.flip & 7];
    if (!status && (!image || image->type != LIBRAW_IMAGE_BITMAP || image->bits != 16
        || (image->colors != 3 && image->colors != 1)
        || uint64_t(image->width) * image->height > maxPixels))
        status = LIBRAW_DATA_ERROR;
    if (!status) {
        const auto &color = decoder->imgdata.color;
        // LibRaw normalizes camera multipliers to their maximum to fit RGB16.
        // Restore the camera's green-channel exposure reference later, in float,
        // so daylight and tungsten white balance keep the same scene grey level.
        int reference = 1;
        for (int channel = 0; channel < 4; ++channel)
            if (decoder->imgdata.idata.cdesc[channel] == 'G') {
                reference = channel;
                break;
            }
        sceneScale = image->colors == 1 ? 1 : 1 / color.pre_mul[reference];
        const float baseline = color.dng_levels.baseline_exposure;
        // -999 is LibRaw's missing-value sentinel. Vendor RAWs need no guessed
        // baseline; honor the explicit DNG tag when the file supplies one.
        if (!negativeCapture && decoder->imgdata.idata.dng_version && baseline != -999.f)
            sceneScale *= std::exp2(baseline);
        if (!std::isfinite(sceneScale) || sceneScale <= 0)
            status = LIBRAW_DATA_ERROR;
    }
    return status;
}
unsigned raw_width() { return !developed.empty() ? developedWidth : image ? image->width : 0; }
unsigned raw_height() { return !developed.empty() ? developedHeight : image ? image->height : 0; }
unsigned raw_colors() { return !developed.empty() ? 3 : image ? image->colors : 0; }
int raw_dng_colour() { return dngColour ? 1 : 0; } // Immich fork, fix 7
const char *raw_make() { return decoder ? decoder->imgdata.idata.make : ""; }
const char *raw_model() { return decoder ? decoder->imgdata.idata.model : ""; }
const char *raw_lens_model() { return decoder ? decoder->imgdata.lens.Lens : ""; }
const char *raw_lens_make() { return decoder ? decoder->imgdata.lens.LensMake : ""; }
float raw_focal_length() { return decoder ? decoder->imgdata.other.focal_len : 0; }
float raw_aperture() { return decoder ? decoder->imgdata.other.aperture : 0; }
unsigned raw_camera_channels() { return decoder ? decoder->imgdata.idata.colors : 0; }
float raw_camera_wb(unsigned channel) {
    return decoder && channel < 3 ? decoder->imgdata.color.cam_mul[channel] : 0;
}
float raw_camera_to_xyz(unsigned index) {
    if (!decoder || index >= 9) return 0;
    // Read before dcraw_process normalizes pre_mul. rgb_cam incorporates the
    // active DNG matrix/calibration, unlike cam_xyz (which may hold a fallback).
    constexpr float xyzRGB[3][3] = {
        {0.412453f, 0.357580f, 0.180423f},
        {0.212671f, 0.715160f, 0.072169f},
        {0.019334f, 0.119193f, 0.950227f}
    };
    const auto &color = decoder->imgdata.color;
    unsigned row = index / 3, column = index % 3;
    float value = 0;
    for (unsigned k = 0; k < 3; ++k)
        value += xyzRGB[row][k] * color.rgb_cam[k][column];
    return value * color.pre_mul[column];
}
float raw_scene_scale() { return sceneScale; }
// Immich fork: 1 when raw_pixels are 32-bit floats (the native development), 0 for 16-bit codes.
int raw_float() { return developed.empty() ? 0 : 1; }
// Immich fork (Apache-2.0 §4(b) change notice): a photograph (JPEG, Ultra HDR JPEG) decoded by
// the native portable codecs' ffc_decode, as the Linux host decodes it: linear Rec. 2020 RGBA,
// upright, with its gain map applied. web/src/photo-worker.js reads it.
static std::vector<float> photo;
static uint32_t photoWidth = 0, photoHeight = 0;
static float photoHeadroom = 1;
static int32_t photoOrientation = 1;  // Immich fork: what the decode applied
int photo_decode(void *bytes, unsigned length) {
    photo = {};
    nativeError = nullptr;
    FILE *file = std::fopen("/photo.jpg", "wb");
    if (!file) return 1;
    const bool written = std::fwrite(bytes, 1, length, file) == length;
    std::fclose(file);
    if (!written) return 1;
    ffc_image image{};
    static char error[256];
    const int decoded = ffc_decode("/photo.jpg", FFC_DECODE_SCENE, 0, &image, error, sizeof error);
    std::remove("/photo.jpg");
    if (decoded != 0) {
        nativeError = error;
        return decoded;
    }
    photo.assign(image.rgba, image.rgba + size_t(image.width) * image.height * 4);
    photoWidth = image.width;
    photoHeight = image.height;
    photoHeadroom = image.content_headroom;
    photoOrientation = image.orientation;
    ffc_image_free(&image);
    return 0;
}
void *photo_pixels() { return photo.data(); }
unsigned photo_width() { return photoWidth; }
unsigned photo_height() { return photoHeight; }
float photo_headroom() { return photoHeadroom; }
void photo_close() { photo = {}; }
// Immich fork: the as-shot white, for engine/request (openOriginal's asShotWhite).
float raw_as_shot_x() { return asShotX; }
float raw_as_shot_y() { return asShotY; }
// Immich fork: the EXIF orientation (1 to 8) each decode applied to make its pixels upright.
int raw_orientation() { return rawOrientation; }
int photo_orientation() { return photoOrientation; }
// Immich fork: the camera matrix (nine, by rows) and neutral (three) a camera profile reads; zero
// when the development records none. ffc_camera_profile_apply is exported beside them.
float raw_camera_matrix(unsigned index) { return index < 9 ? cameraMatrix[index] : 0; }
float raw_camera_neutral(unsigned index) { return index < 3 ? cameraNeutral[index] : 0; }
void *raw_pixels() {
    if (!developed.empty()) return developed.data();
    return image ? image->data : nullptr;
}
const char *raw_error() { return nativeError ? nativeError : libraw_strerror(status); }
}
