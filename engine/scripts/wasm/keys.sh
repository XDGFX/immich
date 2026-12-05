#!/bin/bash
# Every input of each artefact the browser build keeps between runs, in one place: the build keeps
# an artefact only while the hash of everything listed for it is unchanged. Sourced by build.sh and
# kernels.sh, from /engine/fotufilm, inside the wasm image. Each function prints the lines its key
# is the SHA-256 of; `key` turns them into the key.
#
# What each artefact is made from:
#   packs   the CLI and engine-packs as built, with SwiftPM's resource bundles beside them (the
#           stocks), the CLI shim, the media exporter, the pack size, and the pack step of build.sh;
#   kernels every file the two generators include (as clang++ -MM lists them, so our scene pass,
#           Immich/Detail*, which they do not include, is not among them), both generators' sources
#           and how they are compiled, kernels.sh, Halide's library and header, the compilers'
#           versions (clang, Emscripten), and the output path (the headers name it); per job, its
#           variant and the mask it is made from (in the kept folder's name);
#   link    every kernel and header in OUTPUT/cpu, every file the module's C++ source includes (as
#           em++ -MM lists them), Emscripten's version and the link command;
#   detail  the scene pass module: every file its generator and its adapter include, both sources,
#           Halide's library, the compilers' versions and the build commands (build.sh's phase).

key() { sha256sum | cut -c1-32; }
# A script's code without its comment lines, so a comment edit keeps what it made.
code_of() { grep -v '^[[:space:]]*#' "$1"; }
hash_tree() { find "$@" -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum; }

pack_inputs() {  # needs FOTUFILM_CLI, ENGINE_PACKS, CLI, PACK_SIZE
  sha256sum "$FOTUFILM_CLI" "$ENGINE_PACKS" "$CLI" tools/export-web-media.py
  hash_tree "$(dirname "$FOTUFILM_CLI")"/*.resources "$(dirname "$ENGINE_PACKS")"/*.resources
  echo "pack size $PACK_SIZE"
  sed -n '/^phase "Exporting stock packs/,/^phase "Scene light/p' /engine/scripts/wasm/build.sh | grep -v '^[[:space:]]*#'
}

# Every file a C++ source includes, as `clang++ -MM` lists them, hashed.
included() {  # included SOURCE FLAGS...
  local source="$1"
  shift
  clang++ -MM "$source" "$@" | sed -e 's/^[^:]*://' -e 's/\\$//' | tr ' ' '\n' | grep -v '^$' \
    | LC_ALL=C sort -u | xargs -r sha256sum
}

kernel_inputs() {  # needs HALIDE_PREFIX, CPU, GENERATOR_FLAGS
  included tools/generate_halide_wasm_cpu.cpp "${GENERATOR_FLAGS[@]}" | grep -v ' /usr/'
  included /engine/scripts/wasm/generate_develop.cpp "${GENERATOR_FLAGS[@]}" | grep -v ' /usr/'
  code_of /engine/scripts/wasm/kernels.sh | sha256sum
  sha256sum "$HALIDE_PREFIX"/lib/libHalide.so* "$HALIDE_PREFIX"/include/Halide.h
  clang++ --version
  em++ --version | head -1
  echo "flags ${GENERATOR_FLAGS[*]} output $CPU"
}

link_inputs() {  # needs CPU and LINK (the em++ command, without -o)
  (cd "$CPU" && sha256sum ./*.a ./*.h ./*.inc)
  em++ -std=c++17 -MM web/engine/fotufilm_wasm_cpu.cpp -I Sources/FotufilmHalide/include -I "$CPU" \
    | sed -e 's/^[^:]*://' -e 's/\\$//' | tr ' ' '\n' | grep -v '^$' | grep -v "^$CPU/" | LC_ALL=C sort -u \
    | xargs -r sha256sum
  em++ --version | head -1
  echo "${LINK[*]}"
}

detail_inputs() {  # needs HALIDE_PREFIX and DETAIL_FLAGS
  included /engine/scripts/wasm/generate_detail.cpp "${DETAIL_FLAGS[@]}" | grep -v ' /usr/'
  sha256sum /engine/web/wasm/detail_wasm.cpp "$HALIDE_PREFIX"/lib/libHalide.so*
  clang++ --version
  em++ --version | head -1
  sed -n '/^phase "Building the scene pass/,/^phase "Building the decoders/p' /engine/scripts/wasm/build.sh | grep -v '^[[:space:]]*#'
}
