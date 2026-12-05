// The camera profile pipeline (ffc_camera_profile_apply, as libFotufilmHost.so ships it) against
// the closed forms engine/test/camera-profile/cases.mjs writes, one case a line of CASES.txt:
//
//   camera_profile_test DIR
//
// Each case: NAME.blob (the profile, through the real reader and blob writer), NAME.in (scene
// colours, float RGB), NAME.expected; the line gives its colour count, tolerance, the decode's
// camera matrix and the neutral. Prints the largest difference per case; fails above tolerance,
// on a refused blob, or when a blob cut short is not refused.
#include "fotufilm_codecs.h"

#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

namespace {

std::vector<char> read(const std::string &path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

std::vector<float> floats(const std::string &path) {
    const auto bytes = read(path);
    std::vector<float> out(bytes.size() / 4);
    std::memcpy(out.data(), bytes.data(), out.size() * 4);
    return out;
}

} // namespace

int main(int argc, char **argv) {
    if (argc != 2) {
        std::fprintf(stderr, "usage: camera_profile_test DIR\n");
        return 2;
    }
    const std::string dir = argv[1];
    std::ifstream list(dir + "/cases.txt");
    std::string line;
    int failed = 0, cases = 0;
    while (std::getline(list, line)) {
        if (line.empty()) continue;
        std::istringstream in(line);
        std::string name;
        size_t count = 0;
        double tolerance = 0;
        float matrix[9], neutral[3];
        in >> name >> count >> tolerance;
        for (float &v : matrix) in >> v;
        for (float &v : neutral) in >> v;
        const auto blob = read(dir + "/" + name + ".blob");
        auto pixels = floats(dir + "/" + name + ".in");
        const auto expected = floats(dir + "/" + name + ".expected");
        ++cases;
        if (!in || pixels.size() != count * 3 || expected.size() != count * 3 || blob.empty()) {
            std::printf("FAIL %s: unreadable case\n", name.c_str());
            ++failed;
            continue;
        }
        char error[256] = {};
        const auto *bytes = reinterpret_cast<const uint8_t *>(blob.data());
        if (tolerance < 0) {
            // A blob that must be refused, leaving the pixels as they were.
            const auto before = pixels;
            const bool refused = ffc_camera_profile_apply(bytes, blob.size(), pixels.data(), count, 3, matrix,
                                                          neutral, error, sizeof error) != 0;
            const bool ok = refused && pixels == before;
            failed += !ok;
            std::printf("%s %s: %s\n", ok ? "ok" : "FAIL", name.c_str(), refused ? error : "accepted");
            continue;
        }
        if (ffc_camera_profile_apply(bytes, blob.size(), pixels.data(), count, 3, matrix, neutral, error,
                                     sizeof error) != 0) {
            std::printf("FAIL %s: refused: %s\n", name.c_str(), error);
            ++failed;
            continue;
        }
        double largest = 0;
        size_t worst = 0;
        for (size_t i = 0; i < pixels.size(); ++i) {
            const double scale = std::fmax(1.0, std::fabs(expected[i]));
            const double d = std::fabs(double(pixels[i]) - expected[i]) / scale;
            if (!(d <= largest)) largest = std::isnan(d) ? INFINITY : d, worst = i / 3;
        }
        if (largest > tolerance) {
            const auto input = floats(dir + "/" + name + ".in");
            std::printf("  worst colour %zu: in %.6f %.6f %.6f, out %.6f %.6f %.6f, expected %.6f %.6f %.6f\n", worst,
                        input[worst * 3], input[worst * 3 + 1], input[worst * 3 + 2], pixels[worst * 3],
                        pixels[worst * 3 + 1], pixels[worst * 3 + 2], expected[worst * 3], expected[worst * 3 + 1],
                        expected[worst * 3 + 2]);
        }
        // The same blob cut short anywhere is refused, and leaves the pixels alone.
        bool refusedShort = true;
        std::vector<float> probe(3, 0.25f);
        for (size_t length = 0; length < blob.size(); length += 1 + length / 7)
            if (ffc_camera_profile_apply(bytes, length, probe.data(), 1, 3, matrix, neutral, error, sizeof error) == 0
                || probe[0] != 0.25f)
                refusedShort = false;
        const bool ok = largest <= tolerance && refusedShort;
        failed += !ok;
        std::printf("%s %s: %zu colours, largest difference %.3g (tolerance %.3g)%s\n", ok ? "ok" : "FAIL",
                    name.c_str(), count, largest, tolerance, refusedShort ? "" : ", a truncated blob was accepted");
    }
    if (!cases) {
        std::printf("FAIL no cases in %s\n", dir.c_str());
        return 1;
    }
    std::printf("%d of %d camera profile cases pass\n", cases - failed, cases);
    return failed ? 1 : 0;
}
