// Immich/Masks.h against the edit model's definition (engine/test/masks/cases.mjs): every frame
// pixel's weight within 1e-6 of masks.ts maskWeight, and the same bits whole, in small tiles and in
// an odd rectangle. Run by engine/scripts/test-masks.sh.
//
//   masks_test CASES_DIRECTORY
#include "Immich/Masks.h"

#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

using fotufilm::immich::MaskRaster;
using fotufilm::immich::read_masks;

static std::vector<double> read_doubles(const std::string &path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    std::vector<double> values(size_t(file.tellg()) / sizeof(double));
    file.seekg(0);
    file.read(reinterpret_cast<char *>(values.data()), std::streamsize(values.size() * sizeof(double)));
    return values;
}

int main(int argc, char **argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: masks_test CASES_DIRECTORY\n");
        return 2;
    }
    const std::string directory = argv[1];
    std::ifstream list(directory + "/cases.txt");
    std::string line;
    int failed = 0, cases = 0;
    while (std::getline(list, line)) {
        std::istringstream fields(line);
        std::string name;
        int width = 0, height = 0;
        size_t count = 0;
        if (!(fields >> name >> width >> height >> count)) continue;
        ++cases;
        const std::vector<double> blob = read_doubles(directory + "/" + name + ".blob");
        const std::vector<double> expected = read_doubles(directory + "/" + name + ".expected");
        std::string problem;
        try {
            const MaskRaster raster(read_masks(blob.data(), int64_t(blob.size())), width, height);
            const size_t pixels = size_t(width) * height;
            if (raster.count() != count || expected.size() != count * pixels) throw std::runtime_error("mask count");
            std::vector<float> whole(count * pixels);
            raster.rasterise(0, 0, width, height, whole.data());
            double worst = 0;
            size_t worst_at = 0;
            for (size_t i = 0; i < whole.size(); ++i)
                if (std::fabs(double(whole[i]) - expected[i]) > worst) worst = std::fabs(double(whole[i]) - expected[i]), worst_at = i;
            if (worst > 1.0e-6) {
                std::ostringstream message;
                message << "weight off by " << worst << " at mask " << worst_at / pixels << " pixel ("
                        << worst_at % pixels % width << ", " << worst_at % pixels / width << "): "
                        << whole[worst_at] << " for " << expected[worst_at];
                problem = message.str();
            }
            // Tiles of 17 × 13 and one odd rectangle give the whole frame's bits.
            auto rectangle = [&](int x, int y, int w, int h) {
                std::vector<float> part(count * size_t(w) * h);
                raster.rasterise(x, y, w, h, part.data());
                for (size_t m = 0; m < count; ++m)
                    for (int j = 0; j < h; ++j)
                        for (int i = 0; i < w; ++i)
                            if (part[(m * h + j) * w + i] != whole[m * pixels + size_t(y + j) * width + x + i]) return false;
                return true;
            };
            for (int y = 0; y < height && problem.empty(); y += 13)
                for (int x = 0; x < width && problem.empty(); x += 17)
                    if (!rectangle(x, y, std::min(17, width - x), std::min(13, height - y)))
                        problem = "a tile at (" + std::to_string(x) + ", " + std::to_string(y) + ") differs from the whole";
            if (problem.empty() && !rectangle(width / 3, height / 5, width / 2, height / 2))
                problem = "a rectangle differs from the whole";
        } catch (const std::exception &failure) {
            problem = failure.what();
        }
        if (problem.empty()) {
            std::printf("pass %s\n", name.c_str());
        } else {
            std::printf("FAIL %s: %s\n", name.c_str(), problem.c_str());
            ++failed;
        }
    }
    // A malformed blob is refused, never read past its end.
    const double truncated[] = {1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1};
    try {
        read_masks(truncated, 12);
        std::printf("FAIL a truncated blob was read\n");
        ++failed;
    } catch (const std::invalid_argument &) {
        std::printf("pass truncated blob refused\n");
    }
    std::printf("%d of %d mask cases failed\n", failed, cases);
    return failed == 0 && cases > 0 ? 0 : 1;
}
