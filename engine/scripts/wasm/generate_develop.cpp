// Immich fork: not part of Fotufilm. The develop kernels of Fotufilm's wasm SIMD generator
// (fotufilm/tools/generate_halide_wasm_cpu.cpp), one variant per feature mask, compiled exactly as
// it compiles them after its first (the same pipeline, target and arguments, without Halide's
// runtime), and nothing else: so build.sh can spread the variants over several processes and keep
// each one's output while what produces it is unchanged. Fotufilm's generator, given only the
// first mask, still writes the runtime-carrying variant and the other modules.
//
//   generate_develop OUTPUT_DIRECTORY MASK [MASK...]
//   generate_develop --variants MASK [MASK...]   # prints each mask's variant, compiles nothing
#define FOTUFILM_HALIDE_ENABLED 1
#define FOTUFILM_HALIDE_AOT_GENERATOR 1
#include "Pipeline/Cpu.h"
#include "include/FotufilmAotVariants.h"

#include <filesystem>
#include <iostream>
#include <string>

using namespace fotufilm;
using namespace fotufilm::pipelines;

int main(int argc, char **argv) {
    if (argc < 3) {
        std::cerr << "usage: generate_develop OUTPUT_DIRECTORY MASK [MASK...]\n";
        return 2;
    }
    if (std::string(argv[1]) == "--variants") {
        for (int i = 2; i < argc; ++i) {
            const int32_t features = fotufilm_develop_features(int32_t(strtol(argv[i], nullptr, 0)));
            std::cout << argv[i] << ' ' << fotufilm_develop_variant(features) << '\n';
        }
        return 0;
    }
    const std::filesystem::path output(argv[1]);
    std::filesystem::create_directories(output);
    // generate_halide_wasm_cpu.cpp wasm_target(), unchanged.
    Halide::Target target;
    target.os = Halide::Target::WebAssemblyRuntime;
    target.arch = Halide::Target::WebAssembly;
    target.bits = 32;
    target.set_feature(Halide::Target::WasmSimd128);
    target.set_feature(Halide::Target::WasmBulkMemory);
    target.set_feature(Halide::Target::StrictFloat);
    for (int i = 2; i < argc; ++i) {
        const int32_t features = fotufilm_develop_features(int32_t(strtol(argv[i], nullptr, 0)));
        const int variant = fotufilm_develop_variant(features);
        const std::string name = "develop_" + std::to_string(variant);
        std::cout << "  " << name << std::flush;
        DevelopPipeline pipeline(features, "_variant_" + std::to_string(variant));
        pipeline.compile_aot((output / name).string(), name, false, target, true);
        std::cout << " ok\n";
    }
    return 0;
}
