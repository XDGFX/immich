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

// Rec. 2020 luminance.
float luminance(const float *rgb) { return 0.2627f * rgb[0] + 0.6780f * rgb[1] + 0.0593f * rgb[2]; }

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
    const float gain = referenceGain(hdr, rgba);
    for (size_t i = 0; i < hdr.size(); ++i)
        if (i % 4 != 3) hdr[i] *= gain;
    rgba.swap(hdr);
    const uhdr_gainmap_metadata_t *metadata = uhdr_dec_get_gainmap_metadata(decoder.get());
    headroom = metadata && metadata->hdr_capacity_max > 1 ? metadata->hdr_capacity_max : 1;
    return true;
}

} // namespace immich_fixes
#endif
