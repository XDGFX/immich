#!/bin/bash
# Builds Halide at one commit into a prefix, against the LLVM in /opt/llvm. Runs inside the
# toolchain image (engine/docker/Dockerfile); not meant for a host.
#   build-halide.sh COMMIT PREFIX
# HALIDE_PATCHES names patches in /patches (without .patch), applied in order.
# HALIDE_EXACT_WGSL=1 writes src/FotufilmExactWGSL.h, as Fotufilm's tools/build-halide.sh --webgpu does.
set -euo pipefail
COMMIT="$1"
PREFIX="$2"
SOURCE=/tmp/halide-src
BUILD=/tmp/halide-build

git init --quiet "$SOURCE"
git -C "$SOURCE" remote add origin https://github.com/halide/Halide.git
git -C "$SOURCE" fetch --quiet --depth 1 origin "$COMMIT"
git -C "$SOURCE" checkout --quiet FETCH_HEAD
[[ "$(git -C "$SOURCE" rev-parse HEAD)" == "$COMMIT" ]]

for patch in ${HALIDE_PATCHES:-}; do
  git -C "$SOURCE" apply "/patches/$patch.patch"
done
if [[ "${HALIDE_EXACT_WGSL:-}" == 1 ]]; then
  python3 - "$SOURCE/src/FotufilmExactWGSL.h" <<'PY'
from pathlib import Path
import sys
shader = Path('/patches/reference-math.wgsl').read_text()
license = Path('/patches/HALIDE-LICENSE.txt').read_text()
Path(sys.argv[1]).write_text('/*\n' + license + '\n*/\n'
    + 'static const char *fotufilm_exact_wgsl = R"WGSLSOURCE(\n'
    + shader + '\n)WGSLSOURCE";\n')
PY
fi

cmake -G Ninja -S "$SOURCE" -B "$BUILD" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_LIBDIR=lib \
  -DCMAKE_C_COMPILER=/opt/llvm/bin/clang -DCMAKE_CXX_COMPILER=/opt/llvm/bin/clang++ \
  -DHalide_LLVM_ROOT=/opt/llvm \
  -DLLVM_DIR=/opt/llvm/lib/cmake/llvm -DClang_DIR=/opt/llvm/lib/cmake/clang \
  -DLLD_DIR=/opt/llvm/lib/cmake/lld \
  -DHalide_WASM_BACKEND=OFF \
  -DWITH_TESTS=OFF -DWITH_TUTORIALS=OFF -DWITH_DOCS=OFF \
  -DWITH_UTILS=OFF -DWITH_PYTHON_BINDINGS=OFF -DWITH_SERIALIZATION=OFF

# Halide drops a target quietly when LLVM lacks it; the browser kernels need WebAssembly.
grep -q 'found components:.*WebAssembly' "$BUILD/CMakeCache.txt" || {
  echo "This LLVM has no WebAssembly component." >&2
  exit 1
}

cmake --build "$BUILD" --parallel "$(nproc)"
cmake --install "$BUILD" --prefix "$PREFIX" >/dev/null
git -C "$SOURCE" rev-parse HEAD > "$PREFIX/HALIDE_COMMIT"
cp "$SOURCE/LICENSE.txt" "$PREFIX/"
rm -rf "$SOURCE" "$BUILD"
