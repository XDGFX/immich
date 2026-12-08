#!/bin/zsh
# Builds latency-probe with swiftc alone. This machine's Command Line Tools ship a SwiftPM that
# fails to load, so `swift build` can't be relied on; Package.swift still works where it does.
#
#   ./build.sh test   build and run the unit tests
#   ./build.sh app    build build/LatencyProbe.app, ad hoc signed
set -euo pipefail
cd ${0:A:h}

out=.build/swiftc
mkdir -p $out
# xcrun can pick a newer SDK than the compiler supports; MacOSX.sdk is the one the tools pair.
if [[ -z ${SDKROOT:-} ]]; then
  export SDKROOT=${$(xcrun --show-sdk-path):h}/MacOSX.sdk
fi

core() {
  swiftc $@ -parse-as-library -module-name LatencyCore \
    -emit-module -emit-module-path $out/LatencyCore.swiftmodule \
    -emit-library -static -o $out/libLatencyCore.a Sources/LatencyCore/*.swift
}

case ${1:-} in
  test)
    core -Onone
    swiftc -Onone -module-name latency_probe_tests -I $out -L $out -lLatencyCore \
      Tests/LatencyCoreTests/*.swift -o $out/tests
    $out/tests
    ;;
  app)
    core -O
    swiftc -O -module-name latency_probe -I $out -L $out -lLatencyCore \
      Sources/latency-probe/*.swift -o $out/latency-probe
    app=build/LatencyProbe.app
    rm -rf $app
    mkdir -p $app/Contents/MacOS
    cp $out/latency-probe $app/Contents/MacOS/latency-probe
    cp app/Info.plist $app/Contents/Info.plist
    codesign --force --sign - --identifier dev.xdgfx.latency-probe $app
    echo "Built ${app:A}"
    ;;
  *)
    echo "usage: $0 test|app" >&2
    exit 2
    ;;
esac
