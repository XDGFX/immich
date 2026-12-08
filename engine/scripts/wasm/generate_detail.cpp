// Immich fork: not part of Fotufilm. The scene pass (fotufilm/Sources/FotufilmHalide/Immich/Detail.h)
// and the geometry stage (Immich/Geometry.h) compiled ahead of time for the browser, for the target Fotufilm's SIMD kernels use, with Halide's
// runtime: one static library, `immich_detail`, linked into its own small module
// (engine/web/wasm/detail_wasm.cpp), so changing it never touches Fotufilm's kernels or their link.
//
//   generate_detail OUTPUT_DIRECTORY
#include "Immich/Detail.h"
#include "Immich/Geometry.h"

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
    // Its halves, so a pass that leaves noise reduction alone starts from the denoised scene it kept;
    // without a second copy of Halide's runtime.
    const Halide::Target bare = target.with_feature(Halide::Target::NoRuntime);
    fotufilm::immich::DetailGraph denoise(fotufilm::immich::DetailSplit::denoise);
    denoise.output.compile_to_static_library((output / "immich_detail_denoise").string(), denoise.arguments(),
                                             "immich_detail_denoise", bare);
    fotufilm::immich::DetailGraph from(fotufilm::immich::DetailSplit::from_denoised);
    from.output.compile_to_static_library((output / "immich_detail_from").string(), from.arguments(),
                                          "immich_detail_from", bare);
    // The geometry stage, without a second copy of Halide's runtime.
    fotufilm::immich::GeometryGraph geometry;
    geometry.output.compile_to_static_library((output / "immich_geometry").string(), geometry.arguments(),
                                              "immich_geometry", target.with_feature(Halide::Target::NoRuntime));
    return 0;
}
