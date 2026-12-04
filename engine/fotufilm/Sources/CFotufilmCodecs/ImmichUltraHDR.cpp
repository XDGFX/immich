// Immich fork: not part of Fotufilm. Engine input fix 4: an Ultra HDR JPEG decodes with its
// gain map applied, as the Mac (expandToHDR) and the browser (web/src/hdr-worker.js) read it.
#if !defined(__APPLE__)
#include "ImmichUltraHDR.hpp"
#include "Codecs.hpp"

#include <ultrahdr_api.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <memory>

namespace immich_fixes {
namespace {

float halfToFloat(uint16_t h) {
    const uint32_t sign = uint32_t(h & 0x8000) << 16, exponent = (h >> 10) & 0x1f, mantissa = h & 0x3ff;
    uint32_t bits;
    if (exponent == 0) {
        if (!mantissa) bits = sign;
        else {
            float value = std::ldexp(float(mantissa), -24);
            return sign ? -value : value;
        }
    } else if (exponent == 31) bits = sign | 0x7f800000 | (mantissa << 13);
    else bits = sign | ((exponent + 112) << 23) | (mantissa << 13);
    float value;
    std::memcpy(&value, &bits, 4);
    return value;
}

// Rec. 2020 luminance, the weights web/src/engine-constants.js (INGEST_COLOR) gives the browser.
float luminance(const float *rgb) {
    return 0.2627002f * rgb[0] + 0.6779981f * rgb[1] + 0.0593017f * rgb[2];
}

/// The SDR base as libultrahdr itself decodes it, linear Rec. 2020: what the HDR rendition is
/// metered against, here and in the browser's HDR worker alike (hdr_wasm.cpp `hdr_sdr`), with the
/// browser's own matrices. Empty if it cannot be decoded at this size.
std::vector<float> sdrBase(const std::vector<uint8_t> &file, uint32_t width, uint32_t height) {
    std::unique_ptr<uhdr_codec_private_t, void (*)(uhdr_codec_private_t *)> decoder(
        uhdr_create_decoder(), uhdr_release_decoder);
    if (!decoder) return {};
    auto *bytes = const_cast<uint8_t *>(file.data());
    uhdr_compressed_image_t image{bytes, file.size(), file.size(), UHDR_CG_UNSPECIFIED,
                                  UHDR_CT_UNSPECIFIED, UHDR_CR_UNSPECIFIED};
    auto ok = [](uhdr_error_info_t result) { return result.error_code == UHDR_CODEC_OK; };
    if (!ok(uhdr_dec_set_image(decoder.get(), &image))
        || !ok(uhdr_dec_set_out_img_format(decoder.get(), UHDR_IMG_FMT_32bppRGBA8888))
        || !ok(uhdr_dec_set_out_color_transfer(decoder.get(), UHDR_CT_SRGB))
        || !ok(uhdr_dec_probe(decoder.get())) || !ok(uhdr_decode(decoder.get())))
        return {};
    const uhdr_raw_image_t *decoded = uhdr_get_decoded_image(decoder.get());
    if (!decoded || decoded->w != width || decoded->h != height) return {};
    static const double fromSRGB[9] = {0.627403896, 0.329283038, 0.043313066, 0.069097289, 0.919540395,
                                       0.011362316, 0.016391439, 0.088013308, 0.895595253};
    static const double fromP3[9] = {0.753833034, 0.198597369, 0.047569597, 0.045743849, 0.94177722,
                                     0.012478931, -0.00121034, 0.017601717, 0.983608623};
    const double *m = decoded->cg == UHDR_CG_DISPLAY_P3 ? fromP3 : fromSRGB;
    double linear[256];
    for (int code = 0; code < 256; ++code) {
        const double v = code / 255.0;
        linear[code] = v <= 0.04045 ? v / 12.92 : std::pow((v + 0.055) / 1.055, 2.4);
    }
    std::vector<float> sdr(size_t(width) * height * 4);
    const auto *codes = static_cast<const uint8_t *>(decoded->planes[UHDR_PLANE_PACKED]);
    const size_t stride = decoded->stride[UHDR_PLANE_PACKED];
    for (uint32_t y = 0; y < height; ++y)
        for (uint32_t x = 0; x < width; ++x) {
            const uint8_t *in = codes + (size_t(y) * stride + x) * 4;
            const double r = linear[in[0]], g = linear[in[1]], b = linear[in[2]];
            float *out = &sdr[(size_t(y) * width + x) * 4];
            for (int row = 0; row < 3; ++row)
                out[row] = float(m[row * 3] * r + m[row * 3 + 1] * g + m[row * 3 + 2] * b);
            out[3] = 1;
        }
    return sdr;
}

/// The scale that puts the HDR rendition's mid-tones where the SDR base has them: the median
/// log ratio over pixels the SDR base shows between 1% and 65%, as web/src/hdr-color.js does.
float referenceGain(const std::vector<float> &hdr, const std::vector<float> &sdr) {
    const size_t count = sdr.size() / 4;
    const size_t stride = std::max<size_t>(1, count / 65536);
    std::vector<float> offsets;
    for (size_t p = 0; p < count; p += stride) {
        const float reference = luminance(&sdr[p * 4]), scene = luminance(&hdr[p * 4]);
        if (reference >= 0.01f && reference <= 0.65f && std::isfinite(scene) && scene > 0)
            offsets.push_back(std::log2(scene / reference));
    }
    if (offsets.size() < std::min<size_t>(64, std::max<size_t>(8, count / 16))) return 1;
    // The median as hdr-color.js takes it (the mean of the middle two of an even count), and the
    // gain held to a quarter to one, applied only where the HDR rendition is the brighter.
    std::sort(offsets.begin(), offsets.end());
    const size_t middle = offsets.size() / 2;
    const double median = offsets.size() % 2 ? offsets[middle]
        : (double(offsets[middle - 1]) + double(offsets[middle])) * 0.5;
    return std::isfinite(median) && median > 0
        ? float(std::min(1.0, std::max(0.25, std::exp2(-median)))) : 1.0f;
}

} // namespace

bool applyUltraHDR(const std::vector<uint8_t> &file, std::vector<float> &rgba, uint32_t width,
                   uint32_t height, float &headroom) {
    auto *bytes = const_cast<uint8_t *>(file.data());
    if (file.empty() || !is_uhdr_image(bytes, int(file.size()))) return false;
    std::unique_ptr<uhdr_codec_private_t, void (*)(uhdr_codec_private_t *)> decoder(
        uhdr_create_decoder(), uhdr_release_decoder);
    if (!decoder) return false;
    uhdr_compressed_image_t image{bytes, file.size(), file.size(), UHDR_CG_UNSPECIFIED,
                                  UHDR_CT_UNSPECIFIED, UHDR_CR_UNSPECIFIED};
    auto ok = [](uhdr_error_info_t result) { return result.error_code == UHDR_CODEC_OK; };
    if (!ok(uhdr_dec_set_image(decoder.get(), &image))
        || !ok(uhdr_dec_set_out_img_format(decoder.get(), UHDR_IMG_FMT_64bppRGBAHalfFloat))
        || !ok(uhdr_dec_set_out_color_transfer(decoder.get(), UHDR_CT_LINEAR))
        || !ok(uhdr_dec_probe(decoder.get())) || !ok(uhdr_decode(decoder.get())))
        return false;
    const uhdr_raw_image_t *decoded = uhdr_get_decoded_image(decoder.get());
    // The HDR rendition is the base image's size; anything else is not a file this reads.
    if (!decoded || decoded->w != width || decoded->h != height) return false;
    std::array<float, 9> toWide{1, 0, 0, 0, 1, 0, 0, 0, 1};
    if (decoded->cg == UHDR_CG_BT_709)
        toWide = ffc::toRec2020({0.64f, 0.33f, 0.30f, 0.60f, 0.15f, 0.06f, 0.3127f, 0.3290f});
    else if (decoded->cg == UHDR_CG_DISPLAY_P3)
        toWide = ffc::toRec2020({0.680f, 0.320f, 0.265f, 0.690f, 0.150f, 0.060f, 0.3127f, 0.3290f});
    else if (decoded->cg != UHDR_CG_BT_2100)
        return false;

    std::vector<float> hdr(size_t(width) * height * 4);
    const auto *half = static_cast<const uint16_t *>(decoded->planes[UHDR_PLANE_PACKED]);
    const size_t stride = decoded->stride[UHDR_PLANE_PACKED];
    for (uint32_t y = 0; y < height; ++y)
        for (uint32_t x = 0; x < width; ++x) {
            const uint16_t *in = half + (size_t(y) * stride + x) * 4;
            const float rgb[3] = {halfToFloat(in[0]), halfToFloat(in[1]), halfToFloat(in[2])};
            float *out = &hdr[(size_t(y) * width + x) * 4];
            for (int r = 0; r < 3; ++r)
                out[r] = toWide[r * 3] * rgb[0] + toWide[r * 3 + 1] * rgb[1] + toWide[r * 3 + 2] * rgb[2];
            out[3] = 1;
        }
    const std::vector<float> base = sdrBase(file, width, height);
    const float gain = referenceGain(hdr, base.empty() ? rgba : base);
    for (size_t i = 0; i < hdr.size(); ++i)
        if (i % 4 != 3) hdr[i] *= gain;
    rgba.swap(hdr);
    const uhdr_gainmap_metadata_t *metadata = uhdr_dec_get_gainmap_metadata(decoder.get());
    headroom = metadata && metadata->hdr_capacity_max > 1 ? metadata->hdr_capacity_max : 1;
    return true;
}

} // namespace immich_fixes
#endif
