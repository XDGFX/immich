// The scene pass (Immich/DetailHost.cpp and Detail.h, compiled here from source) against the cases
// engine/test/stages/cases.mjs writes from its second implementation, and against itself in tiles:
//
//   detail_test DIR
//
// Each line of DIR/detail.txt: NAME WIDTH HEIGHT SCALE TOLERANCE, with the values, the frame and the
// expected frame beside it. Each case is run three ways, which must agree with the expected frame
// (largest difference relative to its size, at least 1; tolerance 0 is bit for bit):
//   - the whole frame as one tile;
//   - in tiles of 17 × 13 pixels, in place, which must equal the whole frame bit for bit;
//   - as rectangles at several places, each grown by the reach the plan reports, whose interiors
//     must equal the whole frame bit for bit;
//   - in the browser's two halves (Detail.h DetailSplit), which must equal the whole frame bit for bit.
// First, the plan (DetailPlan.h) alone: no grid of a 30-megapixel frame is at full resolution.
#include "FotufilmImmichDetail.h"
#include "Immich/DetailPlan.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

namespace {

std::vector<float> floats(const std::string &path) {
    std::ifstream file(path, std::ios::binary);
    std::vector<char> bytes{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    std::vector<float> out(bytes.size() / 4);
    std::memcpy(out.data(), bytes.data(), out.size() * 4);
    return out;
}

/// A case's masks (engine/request/masks.mjs), empty where it has none.
std::vector<double> doubles(const std::string &path) {
    std::ifstream file(path, std::ios::binary);
    std::vector<char> bytes{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
    std::vector<double> out(bytes.size() / 8);
    std::memcpy(out.data(), bytes.data(), out.size() * 8);
    return out;
}

} // namespace

int main(int argc, char **argv) {
    if (argc != 2) {
        std::fprintf(stderr, "usage: detail_test DIR\n");
        return 2;
    }
    const std::string dir = argv[1];
    std::ifstream list(dir + "/detail.txt");
    std::string line;
    int failed = 0, cases = 0;
    // A 30-megapixel frame never gets a full-resolution grid, whatever the halation radius.
    {
        ++cases;
        int least = 1 << 30;
        for (int radius = 0; radius <= 1000; ++radius) {
            float values[fotufilm::immich::kDetailFieldCount] = {};
            values[fotufilm::immich::kHalationAmount] = 0.5f;
            values[fotufilm::immich::kHalationRadius] = float(radius);
            const auto plan = fotufilm::immich::plan_detail(values, fotufilm::immich::kDetailFieldCount, 1.0f, 6708, 4472);
            least = std::min({least, plan.halation.stride, plan.clarity.stride, plan.dehaze.stride});
        }
        failed += least < 2;
        std::printf("%s grids at 30 MP: every stride %d or more\n", least < 2 ? "FAIL" : "ok", least);
    }
    char error[256] = {};
    while (std::getline(list, line)) {
        if (line.empty()) continue;
        std::istringstream fields(line);
        std::string name;
        int width = 0, height = 0;
        float scale = 1;
        double tolerance = 0;
        fields >> name >> width >> height >> scale >> tolerance;
        ++cases;
        const auto values = floats(dir + "/" + name + ".values");
        const auto input = floats(dir + "/" + name + ".in");
        const auto expected = floats(dir + "/" + name + ".expected");
        const size_t n = size_t(width) * height * 4;
        if (input.size() != n || expected.size() != n) {
            std::printf("FAIL %s: unreadable case\n", name.c_str());
            ++failed;
            continue;
        }
        const int count = int(values.size());
        const auto masks = doubles(dir + "/" + name + ".masks");
        const double *mask_data = masks.empty() ? nullptr : masks.data();
        const int64_t mask_length = int64_t(masks.size());
        std::vector<float> whole = input;
        if (fotufilm_immich_detail_frame_tiles(whole.data(), width, height, scale, values.data(), count, mask_data,
                                               mask_length, 1 << 20, 1 << 20, error, sizeof error) != 0) {
            std::printf("FAIL %s: %s\n", name.c_str(), error);
            ++failed;
            continue;
        }
        double worst = 0;
        bool exact = true;
        for (size_t k = 0; k < n; ++k) {
            exact = exact && std::memcmp(&whole[k], &expected[k], 4) == 0;
            worst = std::max(worst, std::fabs(double(whole[k]) - expected[k]) / std::max(1.0, std::fabs(double(expected[k]))));
        }
        bool ok = tolerance == 0 ? exact : worst <= tolerance;
        // In small tiles, in place.
        std::vector<float> tiled = input;
        if (fotufilm_immich_detail_frame_tiles(tiled.data(), width, height, scale, values.data(), count, mask_data,
                                               mask_length, 17, 13, error, sizeof error) != 0)
            std::printf("  in tiles: %s\n", error);
        const bool tiles_agree = std::memcmp(tiled.data(), whole.data(), n * 4) == 0;
        if (!tiles_agree)
            for (size_t k = 0; k < n; ++k)
                if (std::memcmp(&tiled[k], &whole[k], 4) != 0) {
                    std::printf("  tiles first differ at x %zu y %zu channel %zu: %.9g against %.9g\n", (k / 4) % width,
                                (k / 4) / width, k % 4, tiled[k], whole[k]);
                    break;
                }
        // Rectangles, each grown by the reach.
        const int reach = fotufilm_immich_detail_reach(values.data(), count, scale, width, height, mask_data, mask_length);
        bool rectangles_agree = true;
        const int places[][4] = {{0, 0, 20, 15}, {width / 2 - 7, height / 2 - 5, 21, 17}, {width - 19, height - 11, 19, 11},
                                 {width / 3, 1, 9, height - 2}};
        for (const auto &place : places) {
            const int ix = place[0], iy = place[1], iw = place[2], ih = place[3];
            const int r = std::max(reach, 0);
            const int rx = std::max(0, ix - r), ry = std::max(0, iy - r);
            const int rw = std::min(width, ix + iw + r) - rx, rh = std::min(height, iy + ih + r) - ry;
            std::vector<float> region(size_t(rw) * rh * 4), developed(region.size());
            for (int row = 0; row < rh; ++row)
                std::memcpy(&region[size_t(row) * rw * 4], &input[(size_t(ry + row) * width + rx) * 4], size_t(rw) * 16);
            fotufilm_immich_detail_rectangle(input.data(), region.data(), developed.data(), rw, rh, rx, ry, width, height,
                                             scale, values.data(), count, mask_data, mask_length, error, sizeof error);
            for (int row = 0; row < ih; ++row)
                rectangles_agree = rectangles_agree
                    && std::memcmp(&developed[(size_t(iy - ry + row) * rw + (ix - rx)) * 4],
                                   &whole[(size_t(iy + row) * width + ix) * 4], size_t(iw) * 16) == 0;
        }
        // In the browser's two halves: the denoised scene, then the rest from it.
        std::vector<float> split = input;
        if (fotufilm_immich_detail_frame_split(split.data(), width, height, scale, values.data(), count, mask_data,
                                               mask_length, error, sizeof error) != 0)
            std::printf("  in halves: %s\n", error);
        const bool halves_agree = std::memcmp(split.data(), whole.data(), n * 4) == 0;
        ok = ok && tiles_agree && rectangles_agree && halves_agree;
        failed += !ok;
        std::printf("%s %s: %s %.3g, reach %d, tiles %s, rectangles %s, halves %s\n", ok ? "ok" : "FAIL",
                    name.c_str(), tolerance == 0 ? (exact ? "bit for bit," : "not bit for bit,") : "largest", worst,
                    reach, tiles_agree ? "agree" : "DIFFER", rectangles_agree ? "agree" : "DIFFER",
                    halves_agree ? "agree" : "DIFFER");
    }
    std::printf("%d of %d scene pass cases pass\n", cases - failed, cases);
    return failed || !cases ? 1 : 0;
}
