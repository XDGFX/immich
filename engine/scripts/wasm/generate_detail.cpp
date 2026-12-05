// Immich fork: not part of Fotufilm. The scene pass (fotufilm/Sources/FotufilmHalide/Immich/Detail.h)
// compiled ahead of time for the browser, for the target Fotufilm's SIMD kernels use, with Halide's
// runtime: one static library, `immich_detail`, linked into its own small module
// (engine/web/wasm/detail_wasm.cpp), so changing it never touches Fotufilm's kernels or their link.
//
//   generate_detail OUTPUT_DIRECTORY
#include "Immich/Detail.h"

#include <filesystem>
#include <iostream>

int main(int argc, char **argv) {
    if (argc != 2) {
        std::cerr << "usage: generate_detail OUTPUT_DIRECTORY\n";
        return 2;
    }
    const std::filesystem::path output(argv[1]);
    std::filesystem::create_directories(output);
    Halide::Target target;
    target.os = Halide::Target::WebAssemblyRuntime;
    target.arch = Halide::Target::WebAssembly;
    target.bits = 32;
    target.set_feature(Halide::Target::WasmSimd128);
    target.set_feature(Halide::Target::WasmBulkMemory);
    target.set_feature(Halide::Target::StrictFloat);
    fotufilm::immich::DetailGraph graph;
    graph.output.compile_to_static_library((output / "immich_detail").string(), graph.arguments(),
                                           "immich_detail", target);
    return 0;
}
