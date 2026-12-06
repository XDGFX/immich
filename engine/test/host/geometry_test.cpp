// The geometry stage (Immich/GeometryHost.cpp and Geometry.h, compiled here from source) against the
// cases engine/test/geometry/cases.mjs writes from its second implementation, and against itself in
// pieces:
//
//   geometry_test DIR
//
// Each case is run over the whole frame (largest difference relative to the expected value's size,
// at least 1; tolerance 0 is bit for bit), and over rectangles of it, each from only the part of
// the photograph geometry.mjs `sourceBounds` says it reads, which must equal the whole frame's
// pixels bit for bit.
#include "FotufilmImmichDetail.h"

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

} // namespace

int main(int argc, char **argv) {
    if (argc != 2) {
        std::fprintf(stderr, "usage: geometry_test DIR\n");
        return 2;
    }
    const std::string dir = argv[1];
    std::ifstream list(dir + "/geometry.txt");
    std::string line;
    int failed = 0, cases = 0;
    char error[256] = {};
    while (std::getline(list, line)) {
        if (line.empty()) continue;
        std::istringstream fields(line);
        std::string name;
        int iw = 0, ih = 0, ow = 0, oh = 0, samples = 0;
        double tolerance = 0;
        fields >> name >> iw >> ih >> ow >> oh >> samples >> tolerance;
        ++cases;
        const auto input = floats(dir + "/" + name + ".in"), values = floats(dir + "/" + name + ".values");
        const auto table = floats(dir + "/" + name + ".table"), expected = floats(dir + "/" + name + ".expected");
        std::vector<float> whole(size_t(ow) * oh * 4);
        if (fotufilm_immich_geometry(input.data(), iw, ih, whole.data(), ow, oh, values.data(), int(values.size()),
                                     table.data(), samples, error, sizeof error) != 0) {
            std::printf("FAIL %s: %s\n", name.c_str(), error);
            ++failed;
            continue;
        }
        double worst = 0;
        bool exact = expected.size() == whole.size();
        for (size_t k = 0; k < whole.size() && k < expected.size(); ++k) {
            exact = exact && std::memcmp(&whole[k], &expected[k], 4) == 0;
            worst = std::max(worst, std::fabs(double(whole[k]) - expected[k]) / std::max(1.0, std::fabs(double(expected[k]))));
        }
        bool ok = expected.size() == whole.size() && (tolerance == 0 ? exact : worst <= tolerance);
        bool pieces = true;
        int x, y, w, h, bx, by, bw, bh;
        while (fields >> x >> y >> w >> h >> bx >> by >> bw >> bh) {
            std::vector<float> part(size_t(bw) * bh * 4), developed(size_t(w) * h * 4);
            for (int row = 0; row < bh; ++row)
                std::memcpy(&part[size_t(row) * bw * 4], &input[(size_t(by + row) * iw + bx) * 4], size_t(bw) * 16);
            if (fotufilm_immich_geometry_rectangle(part.data(), bx, by, bw, bh, developed.data(), x, y, w, h, values.data(),
                                                   int(values.size()), table.data(), samples, error, sizeof error) != 0) {
                std::printf("  piece %d,%d: %s\n", x, y, error);
                pieces = false;
                continue;
            }
            for (int row = 0; row < h; ++row)
                pieces = pieces && std::memcmp(&developed[size_t(row) * w * 4], &whole[(size_t(y + row) * ow + x) * 4], size_t(w) * 16) == 0;
        }
        ok = ok && pieces;
        failed += !ok;
        std::printf("%s %s (%dx%d from %dx%d): %s %.3g, pieces %s\n", ok ? "ok" : "FAIL", name.c_str(), ow, oh, iw, ih,
                    tolerance == 0 ? (exact ? "bit for bit," : "not bit for bit,") : "largest", worst,
                    pieces ? "agree" : "DIFFER");
    }
    std::printf("%d of %d geometry cases pass\n", cases - failed, cases);
    return failed || !cases ? 1 : 0;
}
