// Our per-pixel stages (Immich/Stages.h through Hooks.h, compiled here by Halide's JIT from source) against the
// cases engine/test/stages/cases.mjs writes from its second implementation:
//
//   stages_test DIR
//
// Each line of DIR/kernel.txt: NAME STAGE TOLERANCE [CHECK], STAGE `calibration` or `finish`; the
// slots, the samples (r, g, b, x, y) and the expected colours beside it. CHECK is what must hold:
//   expected (the default): each colour as expected, the largest difference relative to the
//     expected value's size (at least 1) within the tolerance; tolerance 0 is bit for bit;
//   luminance: each colour's Display P3 luminance the expected colour's, within the tolerance;
//   continuous: the samples are a path, and every colour is finite, no channel below the lower of
//     0 and its sample's lowest, and no step moves a channel more than TOLERANCE times as far as
//     the sample moved (the expected colours are unread).
#include "Immich/Hooks.h"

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
        std::fprintf(stderr, "usage: stages_test DIR\n");
        return 2;
    }
    const std::string dir = argv[1];
    float frame_width = 0, frame_height = 0, exposure_gain = 0;
    std::ifstream(dir + "/frame.txt") >> frame_width >> frame_height >> exposure_gain;

    using namespace Halide;
    ImageParam configuration(Float(32), 1, "configuration");
    ImageParam samples(Float(32), 2, "samples");
    Var i("i"), c("c");
    Expr x = cast<int32_t>(samples(i, 3)), y = cast<int32_t>(samples(i, 4));
    fotufilm::immich::RGB in{samples(i, 0), samples(i, 1), samples(i, 2)};
    auto pipeline = [&](bool finish) {
        fotufilm::immich::RGB out = finish ? fotufilm::immich::post_print(configuration, in, x, y, false)
                                           : fotufilm::immich::calibration(configuration, in);
        Func f(finish ? "finish" : "calibration");
        f(i, c) = mux(c, {out.r, out.g, out.b});
        f.compile_jit(get_jit_target_from_environment().with_feature(Target::StrictFloat));
        return f;
    };
    Func finish = pipeline(true), calibration = pipeline(false);

    std::ifstream list(dir + "/kernel.txt");
    std::string line;
    int failed = 0, cases = 0;
    while (std::getline(list, line)) {
        if (line.empty()) continue;
        std::istringstream fields(line);
        std::string name, stage, check = "expected";
        double tolerance = 0;
        fields >> name >> stage >> tolerance >> check;
        ++cases;
        const auto slots = floats(dir + "/" + name + ".slots");
        const auto input = floats(dir + "/" + name + ".in");
        const auto expected = floats(dir + "/" + name + ".expected");
        const int count = int(input.size() / 5);
        if (slots.size() != FOTUFILM_CONFIG_IMMICH_COUNT || expected.size() != size_t(count) * 3) {
            std::printf("FAIL %s: unreadable case\n", name.c_str());
            ++failed;
            continue;
        }
        Buffer<float> config(FOTUFILM_FRAME_CONFIGURATION_COUNT);
        config.fill(0.0f);
        config(FOTUFILM_CONFIG_EXPOSURE_GAIN) = exposure_gain;
        config(FOTUFILM_CONFIG_FRAME_WIDTH) = frame_width;
        config(FOTUFILM_CONFIG_FRAME_HEIGHT) = frame_height;
        for (size_t k = 0; k < slots.size(); ++k) config(FOTUFILM_CONFIG_IMMICH + int(k)) = slots[k];
        Buffer<float> in(count, 5);
        for (int n = 0; n < count; ++n)
            for (int k = 0; k < 5; ++k) in(n, k) = input[size_t(n) * 5 + k];
        configuration.set(config);
        samples.set(in);
        Buffer<float> out = (stage == "finish" ? finish : calibration).realize({count, 3});
        double worst = 0;
        bool exact = true, ok = true;
        auto luminance = [](double r, double g, double b) { return 0.2289746 * r + 0.6917385 * g + 0.0792869 * b; };
        if (check == "expected") {
            for (int n = 0; n < count; ++n)
                for (int k = 0; k < 3; ++k) {
                    const double want = expected[size_t(n) * 3 + k], got = out(n, k);
                    exact = exact && std::memcmp(&expected[size_t(n) * 3 + k], &out(n, k), 4) == 0;
                    worst = std::max(worst, std::fabs(got - want) / std::max(1.0, std::fabs(want)));
                }
            ok = tolerance == 0 ? exact : worst <= tolerance;
        } else if (check == "luminance") {
            for (int n = 0; n < count; ++n) {
                const float *want = &expected[size_t(n) * 3];
                const double y = luminance(want[0], want[1], want[2]);
                worst = std::max(worst, std::fabs(luminance(out(n, 0), out(n, 1), out(n, 2)) - y) / std::max(1.0, std::fabs(y)));
            }
            ok = worst <= tolerance;
        } else if (check == "continuous") {
            for (int n = 0; n < count; ++n) {
                const float *sample = &input[size_t(n) * 5];
                const double floor = std::min({0.0f, sample[0], sample[1], sample[2]});
                for (int k = 0; k < 3; ++k) {
                    if (!std::isfinite(out(n, k)) || out(n, k) < floor - 1e-6) {
                        if (ok) std::printf("  sample %d leaves the gamut: %g %g %g\n", n, out(n, 0), out(n, 1), out(n, 2));
                        ok = false;
                    }
                }
                if (n == 0) continue;
                const float *before = &input[size_t(n - 1) * 5];
                const double moved = std::hypot(sample[0] - before[0], sample[1] - before[1], sample[2] - before[2]);
                for (int k = 0; k < 3; ++k) {
                    const double step = std::fabs(double(out(n, k)) - out(n - 1, k));
                    ok = ok && step <= tolerance * moved + 1e-6;
                    worst = std::max(worst, step / std::max(moved, 1e-12));
                }
            }
        } else {
            std::printf("FAIL %s: unknown check %s\n", name.c_str(), check.c_str());
            ++failed;
            continue;
        }
        failed += !ok;
        std::printf("%s %s: %s %.3g\n", ok ? "ok" : "FAIL", name.c_str(),
                    check == "continuous" ? "continuous, steepest" : check == "luminance" ? "luminance, largest"
                        : tolerance == 0 ? (exact ? "bit for bit," : "not bit for bit,") : "largest", worst);
    }
    std::printf("%d of %d kernel cases pass\n", cases - failed, cases);
    return failed || !cases ? 1 : 0;
}
