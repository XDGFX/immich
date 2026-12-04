// Engine input fixes 1, 2, 4, 5 and 6 (docs/research/raw-and-jpeg-input-processing.md), tested at
// the portable codecs' C boundary that both the Linux host and the browser's raw decoder call.
// Synthetic files carry the exact expected answer; the real originals are read from the fixtures
// directory (engine/fixtures/manifest.json) and only checked against what their own tags say.
//   input_fixes_test SCRATCH_DIR FIXTURES_DIR UHDR_FIXTURE_TOOL
#include "fotufilm_codecs.h"
#include "../../fotufilm/Sources/CFotufilmCodecs/ImmichRawFixes.hpp"
#include "synthetic_dng.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iterator>
#include <string>
#include <vector>

namespace {

int failures = 0, passes = 0;
std::string scratch, fixtures, uhdrTool;

struct Failed {
    std::string message;
};

void expect(bool ok, const std::string &message) {
    if (!ok) throw Failed{message};
}

void near(double got, double want, double tolerance, const std::string &label) {
    char text[256];
    std::snprintf(text, sizeof text, "%s: got %.5f, want %.5f ± %.5f", label.c_str(), got, want, tolerance);
    expect(std::fabs(got - want) <= tolerance, text);
}

void test(const char *name, const std::function<void()> &body) {
    try {
        body();
        ++passes;
        std::printf("ok   %s\n", name);
    } catch (const Failed &failure) {
        ++failures;
        std::printf("FAIL %s\n     %s\n", name, failure.message.c_str());
    }
}

struct Decoded {
    ffc_image image{};
    ~Decoded() { ffc_image_free(&image); }
    const float *at(uint32_t x, uint32_t y) const { return image.rgba + (size_t(y) * image.width + x) * 4; }
    // Mean of a block, so demosaic edges do not matter.
    std::vector<double> mean(uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1) const {
        std::vector<double> sum(3, 0);
        for (uint32_t y = y0; y < y1; ++y)
            for (uint32_t x = x0; x < x1; ++x)
                for (int c = 0; c < 3; ++c) sum[c] += at(x, y)[c];
        for (auto &v : sum) v /= double(x1 - x0) * (y1 - y0);
        return sum;
    }
};

void decodeRaw(const std::string &path, Decoded &out) {
    ffc_raw_limits limits{1ull << 30, 200000000, 8ull << 30};
    uint32_t width = 0, height = 0;
    char error[512] = {};
    const int status = ffc_decode_raw(path.c_str(), FFC_DECODE_SCENE, 0, &limits, &out.image,
                                      &width, &height, error, sizeof error);
    expect(status == FFC_RAW_OK, path + ": " + error);
}

void decodeAny(const std::string &path, Decoded &out) {
    char error[512] = {};
    expect(ffc_decode(path.c_str(), FFC_DECODE_SCENE, 0, &out.image, error, sizeof error) == 0,
           path + ": " + error);
}

std::string written(const synthetic::DNG &dng, const std::string &name) {
    const std::string path = scratch + "/" + name + ".dng";
    dng.write(path);
    return path;
}

std::string original(const std::string &id) {
    const std::string path = fixtures + "/originals/" + id;
    std::ifstream probe(path);
    expect(probe.good(), "missing fixture " + path +
           ". Run engine/scripts/fetch-fixtures.sh --photos <photos share> first.");
    return path;
}

std::vector<uint8_t> readAll(const std::string &path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), {}};
}

using Vec = std::vector<double>;
Vec multiply(const synthetic::Matrix &m, const Vec &v) {
    return {m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]};
}
// ITU-R BT.2087: linear BT.709 to linear BT.2020.
const synthetic::Matrix rec709ToRec2020 = {0.6274, 0.3293, 0.0433, 0.0691, 0.9195, 0.0114,
                                           0.0164, 0.0880, 0.8956};
// Linear sRGB to XYZ, Bradford-adapted to D50 (ICC sRGB profile colorants).
const synthetic::Matrix srgbToXYZD50 = {0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786,
                                        0.0606169, 0.0139322, 0.0971045, 0.7141733};

} // namespace

int main(int argc, char **argv) {
    if (argc != 4) {
        std::fprintf(stderr, "usage: input_fixes_test SCRATCH_DIR FIXTURES_DIR UHDR_FIXTURE_TOOL\n");
        return 2;
    }
    scratch = argv[1];
    fixtures = argv[2];
    uhdrTool = argv[3];

    // Fix 1. A DNG with AsShotWhiteXY and no AsShotNeutral (as Pixel phones write) under
    // tungsten: a grey card must come out grey, and the as-shot white must be the file's, not a
    // grey-world guess pulled towards the large green area beside the card.
    test("fix 1: AsShotWhiteXY sets the as-shot white of a DNG with no AsShotNeutral", [] {
        const double wx = 0.44757, wy = 0.40745; // CIE illuminant A
        const Vec white = multiply(synthetic::xyzToSRGB, {wx / wy, 1, (1 - wx - wy) / wy});
        synthetic::DNG dng;
        dng.asShotNeutral = {};
        dng.asShotWhiteXY = {wx, wy};
        dng.signal = [white](uint32_t x, uint32_t, int c) {
            if (x < 48) return std::vector<double>{0.02, 0.25, 0.03}[c];
            return 0.15 * white[c] / white[1];
        };
        Decoded out;
        decodeRaw(written(dng, "fix1"), out);
        near(out.image.as_shot_x, wx, 0.001, "as-shot x");
        near(out.image.as_shot_y, wy, 0.001, "as-shot y");
        const Vec card = out.mean(52, 8, 62, 40);
        near(card[0] / card[1], 1, 0.01, "grey card R/G");
        near(card[2] / card[1], 1, 0.01, "grey card B/G");
    });

    test("fix 1: the Pixel 10 DNG takes the white its AsShotWhiteXY records", [] {
        Decoded out;
        decodeRaw(original("pixel10.dng"), out);
        // exiftool: AsShotWhiteXY 0.392315 0.388134; the file has no AsShotNeutral.
        near(out.image.as_shot_x, 0.392315, 0.0005, "as-shot x");
        near(out.image.as_shot_y, 0.388134, 0.0005, "as-shot y");
    });

    // Fix 2. A flat grey field shot through a lens whose corners fall off to half: the gain map
    // restores it, so the corners decode as bright as the centre. OpcodeList2 is applied to the
    // mosaic; OpcodeList3 (DJI) to the developed image.
    const std::vector<std::vector<double>> falloff = {{2, 1.5, 2}, {1.5, 1, 1.5}, {2, 1.5, 2}};
    auto shaded = [falloff](uint32_t x, uint32_t y, uint32_t w, uint32_t h) {
        // Bilinear between the map points, as DNG 1.7.1 p. 115 defines a GainMap.
        const double v = 2.0 * y / h, u = 2.0 * x / w;
        const int i = std::min(1, int(v)), j = std::min(1, int(u));
        const double fv = v - i, fu = u - j;
        const double gain = (falloff[i][j] * (1 - fu) + falloff[i][j + 1] * fu) * (1 - fv)
            + (falloff[i + 1][j] * (1 - fu) + falloff[i + 1][j + 1] * fu) * fv;
        return 0.18 / gain;
    };
    for (int list : {2, 3}) {
        const std::string name = "fix 2: an OpcodeList" + std::to_string(list) + " GainMap is applied";
        test(name.c_str(), [&, list] {
            synthetic::DNG dng;
            dng.width = 96;
            dng.height = 64;
            const uint32_t w = dng.width, h = dng.height;
            dng.signal = [&shaded, w, h](uint32_t x, uint32_t y, int) { return shaded(x, y, w, h); };
            (list == 2 ? dng.opcodeList2 : dng.opcodeList3) = synthetic::gainMapOpcodes(w, h, falloff);
            Decoded out;
            decodeRaw(written(dng, "fix2-" + std::to_string(list)), out);
            const Vec centre = out.mean(40, 24, 56, 40), corner = out.mean(2, 2, 10, 10);
            near(corner[1] / centre[1], 1, 0.04, "corner/centre green");
        });
    }

    test("fix 2: the DJI DNG's OpcodeList3 GainMap and the Pixel's OpcodeList2 maps are read", [] {
        const auto dji = immich_fixes::readGainMaps(readAll(original("dji.dng")), 3);
        expect(dji.size() == 1, "DJI: want one OpcodeList3 GainMap, got " + std::to_string(dji.size()));
        expect(dji[0].maxGain() > 1.05, "DJI: the GainMap brightens its corners");
        const auto pixel = immich_fixes::readGainMaps(readAll(original("pixel10.dng")), 2);
        expect(pixel.size() == 4, "Pixel: want four OpcodeList2 GainMaps (one per CFA site), got " +
               std::to_string(pixel.size()));
    });

    // Fix 4. An Ultra HDR JPEG keeps the highlight its gain map records. The synthetic file's
    // highlight is 4.0 x colour where the rest of the frame is 2x its SDR base, so after matching
    // the SDR base the highlight sits at 2.0 x colour; the SDR base alone stops it at 0.9.
    test("fix 4: an Ultra HDR JPEG decodes with its gain map's highlights", [] {
        const std::string path = scratch + "/fix4.jpg";
        expect(std::system((uhdrTool + " " + path + " >/dev/null").c_str()) == 0, "fixture tool failed");
        Decoded out;
        decodeAny(path, out);
        const Vec highlight = out.mean(70, 4, 92, 28);
        const Vec want = multiply(rec709ToRec2020, {2.0, 1.6, 1.2});
        for (int c = 0; c < 3; ++c) near(highlight[c], want[c], 0.12 * want[c], "highlight channel " + std::to_string(c));
        expect(out.image.content_headroom >= 1.8f, "content headroom declared");
    });

    test("fix 4: the Pixel 10 Ultra HDR JPEG declares its headroom", [] {
        Decoded out;
        decodeAny(original("pixel10-ultrahdr.jpg"), out);
        // exiftool: hdrgm:HDRCapacityMax 1.65 (log2), so up to 2^1.65 = 3.14x SDR white.
        expect(out.image.content_headroom > 2.0f, "headroom " + std::to_string(out.image.content_headroom));
    });

    // Fix 5. A ramp of one colour (camera R:G:B = 1 : 0.6 : 0.3) brightening past the point
    // where red clips. Where green and blue still hold, the colour should hold too: red rebuilt
    // from its neighbours, not blended towards grey.
    test("fix 5: clipped highlights keep their colour where other channels hold", [] {
        synthetic::DNG dng;
        dng.mosaic = false;
        dng.width = 128;
        dng.height = 32;
        const Vec colour = {1, 0.6, 0.3};
        dng.signal = [colour](uint32_t x, uint32_t, int c) { return colour[c] * (0.2 + 1.3 * x / 127.0); };
        Decoded out;
        decodeRaw(written(dng, "fix5"), out);
        // At x = 120 the light is 1.43x red's clip; green (0.86) and blue (0.43) are unclipped.
        const Vec clipped = out.mean(118, 8, 123, 24), unclipped = out.mean(30, 8, 35, 24);
        near((clipped[0] / clipped[1]) / (unclipped[0] / unclipped[1]), 1, 0.08, "R/G kept");
    });

    // Fix 6. A DNG whose ColorMatrix is deliberately wrong (identity) but whose ForwardMatrix is
    // right: the ForwardMatrix is what the DNG specification says to use, so an sRGB red patch
    // must decode to BT.2020's coordinates for sRGB red.
    test("fix 6: ForwardMatrix is used when present", [] {
        synthetic::DNG dng;
        dng.mosaic = false;
        dng.colorMatrix = {1, 0, 0, 0, 1, 0, 0, 0, 1};
        dng.forwardMatrix = srgbToXYZD50;
        dng.signal = [](uint32_t x, uint32_t, int c) { return x < 32 ? std::vector<double>{0.3, 0, 0}[c] : 0.3; };
        Decoded out;
        decodeRaw(written(dng, "fix6"), out);
        const Vec red = out.mean(4, 8, 28, 40), grey = out.mean(36, 8, 60, 40);
        const Vec want = multiply(rec709ToRec2020, {1, 0, 0});
        for (int c = 0; c < 3; ++c)
            near(red[c] / grey[1], want[c], 0.01, "red channel " + std::to_string(c) + " / grey");
    });

    std::printf("\n%d passed, %d failed\n", passes, failures);
    return failures ? 1 : 0;
}
