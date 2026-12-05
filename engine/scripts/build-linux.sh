#!/bin/bash
# Builds Fotufilm's C host library for arm64 Linux (libFotufilmHost.so, Halide JIT, LibRaw 0.22.2
# linked dynamically) and the drivers that call it, in the linux image. Output in engine/build/linux.
set -euo pipefail
ENGINE="$(cd "$(dirname "$0")/.." && pwd -P)"
exec "$ENGINE/scripts/docker.sh" linux bash -euo pipefail -c '
  OUT=/engine/build/linux
  mkdir -p "$OUT"
  cd fotufilm
  swift build -c release --product FotufilmHost --scratch-path /engine/build/swift-linux \
    -Xlinker --exclude-libs=libjpeg.a
  check-jpeg.sh /engine/build/swift-linux/release/libFotufilmHost.so
  cp /engine/build/swift-linux/release/libFotufilmHost.so "$OUT/"
  cd /engine
  for tool in render host_test camera_profile_test; do
    clang++ -std=c++17 -O2 -Ifotufilm/Sources/CFotufilmHost/include \
      -Ifotufilm/Sources/CFotufilmCodecs/include test/host/$tool.cpp \
      -L"$OUT" -lFotufilmHost -lpng -ltiff -Wl,-rpath,"$OUT":/opt/halide/lib -o "$OUT/$tool"
  done
  ldd "$OUT/libFotufilmHost.so" | grep -E "libraw|Halide|uhdr"
'
