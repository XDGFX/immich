# syntax=docker/dockerfile:1
# Toolchains for the engine, all arm64 Linux, built from the repo alone:
#   linux  builds and tests Fotufilm's C host library (libFotufilmHost.so) and the codec tests.
#   wasm   adds the WebGPU Halide, Emscripten and Node, and builds the browser engine.
# Build context is engine/. engine/scripts/docker.sh builds and runs these; see engine/README.md.
#
# Pinned here: the base image by digest, and LLVM, Halide, LibRaw and Emscripten by version,
# commit or checksum. Ubuntu's packages are not: snapshot.ubuntu.com has no arm64 (ports)
# archive, so they follow noble's security updates. None of them decodes raws.

ARG SWIFT_IMAGE=swift:6.3.3-noble@sha256:e8632d8862bd2a9d81c71a1a64f573debfafd2648054ff2c5eceb42a938ab10e

FROM ${SWIFT_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git xz-utils python3 make cmake ninja-build pkg-config file \
      liblcms2-dev libjpeg-turbo8-dev libpng-dev libtiff-dev libheif-dev libopenexr-dev \
      zlib1g-dev libxml2-dev libzstd-dev libedit-dev \
      libavformat-dev libavcodec-dev libavutil-dev libswscale-dev libswresample-dev \
 && rm -rf /var/lib/apt/lists/*

# libjpeg-turbo 3.0.4 from source: the one JPEG decoder both sides use (spec #27), static, with
# its C code paths only (no SIMD, no fused multiply-adds) so its WebAssembly build in the wasm
# stage decodes alike. LibRaw, libultrahdr and the codecs link it rather than Ubuntu's.
FROM base AS jpeg
ARG JPEG_VERSION=3.0.4
ARG JPEG_SHA256=99130559e7d62e8d695f2c0eaeef912c5828d5b84a0537dcb24c9678c9d5b76b
RUN curl -fsSL -o /tmp/jpeg.tar.gz \
      "https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/${JPEG_VERSION}/libjpeg-turbo-${JPEG_VERSION}.tar.gz" \
 && echo "${JPEG_SHA256}  /tmp/jpeg.tar.gz" | sha256sum -c - \
 && mkdir -p /opt/jpeg-src && tar -xzf /tmp/jpeg.tar.gz -C /opt/jpeg-src --strip-components=1 \
 && cmake -G Ninja -S /opt/jpeg-src -B /tmp/jpeg-build -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/opt/jpeg -DCMAKE_INSTALL_LIBDIR=lib -DENABLE_SHARED=OFF \
      -DENABLE_STATIC=ON -DWITH_SIMD=OFF -DWITH_TURBOJPEG=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
      -DCMAKE_C_FLAGS=-ffp-contract=off \
 && cmake --build /tmp/jpeg-build && cmake --install /tmp/jpeg-build \
 && cp /opt/jpeg-src/LICENSE.md /opt/jpeg/ \
 && rm -rf /tmp/jpeg.tar.gz /tmp/jpeg-build

# LibRaw 0.22.2 from source, LGPL-2.1, as a shared library the host links dynamically. Built with
# the same switches as the browser build (no OpenMP, no LCMS) so both sides decode alike, and with
# no fused multiply-adds, which WebAssembly does not have: fused, AHD demosaicing chose differently
# at scattered pixels and the browser and Linux renders differed there.
FROM base AS libraw
COPY --from=jpeg /opt/jpeg /opt/jpeg
COPY scripts/check-jpeg.sh /usr/local/bin/
ARG LIBRAW_VERSION=0.22.2
ARG LIBRAW_SHA256=de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa
RUN curl -fsSL -o /tmp/libraw.tar.gz "https://www.libraw.org/data/LibRaw-${LIBRAW_VERSION}.tar.gz" \
 && echo "${LIBRAW_SHA256}  /tmp/libraw.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/libraw.tar.gz -C /tmp \
 && cd "/tmp/LibRaw-${LIBRAW_VERSION}" \
 && ./configure --prefix=/opt/libraw --enable-shared --disable-static --disable-examples \
      --disable-openmp --disable-lcms --enable-jpeg --enable-zlib \
      CPPFLAGS='-I/opt/jpeg/include -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB' \
      LDFLAGS='-L/opt/jpeg/lib -Wl,--exclude-libs,libjpeg.a' \
      CFLAGS='-O2 -ffp-contract=off' CXXFLAGS='-O2 -ffp-contract=off' \
 && make -j"$(nproc)" && make install \
 && check-jpeg.sh /opt/libraw/lib/libraw_r.so \
 && cp COPYRIGHT LICENSE.LGPL /opt/libraw/ \
 && rm -rf /tmp/libraw.tar.gz "/tmp/LibRaw-${LIBRAW_VERSION}"

# LLVM, Clang and LLD from the official release, for building Halide.
FROM base AS llvm
ARG LLVM_VERSION=22.1.8
ARG LLVM_SHA256=805efad2bb91cb4967fa569e0881d10c0f69c04461cf671cccbae19f547acc34
# A mirror may stand in for GitHub (the checksum still decides); the default is the release.
ARG LLVM_URL=https://github.com/llvm/llvm-project/releases/download/llvmorg-${LLVM_VERSION}/LLVM-${LLVM_VERSION}-Linux-ARM64.tar.xz
RUN curl -fsSL --retry 10 --retry-all-errors -C - -o /tmp/llvm.tar.xz "${LLVM_URL}" \
 && echo "${LLVM_SHA256}  /tmp/llvm.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/llvm && tar -xJf /tmp/llvm.tar.xz -C /opt/llvm --strip-components=1 \
 && rm /tmp/llvm.tar.xz

# The engine's reference Halide: Fotufilm's submodule pin (third_party/Halide at 98f36ef8).
# It builds the Linux host's JIT and the browser's SIMD CPU kernels.
# One patch of ours: this commit does not compile on arm64 Linux without it (getauxval).
FROM llvm AS halide
ARG HALIDE_COMMIT=58868f0c7106f8e1214c8ae14f55e3157659b8e0
COPY scripts/build-halide.sh /usr/local/bin/build-halide.sh
COPY docker/patches/halide-aarch64-linux-getauxval.patch /patches/
RUN HALIDE_PATCHES=halide-aarch64-linux-getauxval build-halide.sh "${HALIDE_COMMIT}" /opt/halide

# The WebGPU Halide: Halide PR #8955 at a fixed head, with Fotufilm's WebGPU and Vulkan patches in
# the order tools/build-halide.sh --webgpu applies them, less halide-vulkan-bool-uniforms: it was
# written against an earlier head of the PR, does not apply to this one, and changes only Vulkan
# kernels, which the browser build never generates.
FROM llvm AS halide-webgpu
ARG HALIDE_WEBGPU_COMMIT=453209a8c1d8ec80e149f2e5441a398b42921bdd
COPY scripts/build-halide.sh /usr/local/bin/build-halide.sh
COPY fotufilm/tools/halide-webgpu-*.patch fotufilm/tools/halide-vulkan-*.patch /patches/
COPY fotufilm/tools/webgpu-parity/reference-math.wgsl fotufilm/tools/webgpu-parity/HALIDE-LICENSE.txt /patches/
RUN HALIDE_PATCHES="halide-webgpu-storage-limit halide-webgpu-pipeline-cache halide-webgpu-release-handles halide-webgpu-strict-float halide-webgpu-pow-zero halide-webgpu-error-waits halide-webgpu-buffer-cache halide-webgpu-frame-throughput halide-webgpu-kernel-modules halide-vulkan-strict-float halide-vulkan-allocation-padding" \
    HALIDE_EXACT_WGSL=1 build-halide.sh "${HALIDE_WEBGPU_COMMIT}" /opt/halide-webgpu

# libultrahdr 2.0.2 (Apache-2.0), the same release the browser build decodes Ultra HDR JPEGs with,
# with no fused multiply-adds, as LibRaw.
FROM base AS ultrahdr
COPY --from=jpeg /opt/jpeg /opt/jpeg
COPY scripts/check-jpeg.sh /usr/local/bin/
ARG ULTRAHDR_VERSION=2.0.2
ARG ULTRAHDR_SHA256=aa8d193bb887c348c419780511dd03b374f4e07af8812b6d3f80c8537cf1ef2c
RUN curl -fsSL -o /tmp/uhdr.tar.gz \
      "https://codeload.github.com/google/libultrahdr/tar.gz/refs/tags/v${ULTRAHDR_VERSION}" \
 && echo "${ULTRAHDR_SHA256}  /tmp/uhdr.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/uhdr.tar.gz -C /tmp \
 && cmake -G Ninja -S "/tmp/libultrahdr-${ULTRAHDR_VERSION}" -B /tmp/uhdr-build \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/ultrahdr -DCMAKE_INSTALL_LIBDIR=lib \
      -DUHDR_BUILD_EXAMPLES=OFF -DUHDR_BUILD_TESTS=OFF -DUHDR_BUILD_BENCHMARK=OFF \
      -DUHDR_BUILD_FUZZERS=OFF -DUHDR_BUILD_JAVA=OFF -DUHDR_BUILD_DEPS=OFF \
      -DCMAKE_C_FLAGS=-ffp-contract=off -DCMAKE_CXX_FLAGS=-ffp-contract=off \
      -DJPEG_INCLUDE_DIR=/opt/jpeg/include -DJPEG_LIBRARY=/opt/jpeg/lib/libjpeg.a \
      -DCMAKE_SHARED_LINKER_FLAGS=-Wl,--exclude-libs,libjpeg.a \
 && cmake --build /tmp/uhdr-build && cmake --install /tmp/uhdr-build \
 && check-jpeg.sh /opt/ultrahdr/lib/libuhdr.so \
 && cp "/tmp/libultrahdr-${ULTRAHDR_VERSION}/LICENSE" /opt/ultrahdr/ \
 && rm -rf /tmp/uhdr.tar.gz /tmp/uhdr-build "/tmp/libultrahdr-${ULTRAHDR_VERSION}"

# The portable codecs and their tests: no Halide or Swift needed.
FROM base AS codecs
COPY --from=jpeg /opt/jpeg /opt/jpeg
COPY --from=libraw /opt/libraw /opt/libraw
COPY --from=ultrahdr /opt/ultrahdr /opt/ultrahdr
COPY scripts/check-jpeg.sh /usr/local/bin/
# -ljpeg must find only the pinned archive: the compiler driver searches the system's library
# directories before LIBRARY_PATH, so Ubuntu's link-time libjpeg (libjpeg-turbo8-dev, which
# libtiff-dev needs) is taken out. Its runtime libjpeg.so.8 stays, for the system's libtiff.
RUN rm -f /usr/lib/aarch64-linux-gnu/libjpeg.so /usr/lib/aarch64-linux-gnu/libjpeg.a \
 && printf '/opt/libraw/lib\n/opt/ultrahdr/lib\n' > /etc/ld.so.conf.d/engine.conf && ldconfig
ENV CPATH=/opt/jpeg/include:/opt/libraw/include:/opt/ultrahdr/include \
    LIBRARY_PATH=/opt/jpeg/lib:/opt/libraw/lib:/opt/ultrahdr/lib \
    PKG_CONFIG_PATH=/opt/libraw/lib/pkgconfig:/opt/ultrahdr/lib/pkgconfig

FROM codecs AS linux
COPY --from=halide /opt/halide /opt/halide
ENV HALIDE_ROOT=/opt/halide

# Lensfun's lens database (data/db, CC BY-SA 3.0) at a pinned commit, converted by
# tools/lensfun/convert.mjs into /opt/lensfun: index.json, cameras.json, lenses/*.json and
# LENSFUN-DATA-LICENSE.txt, which goes wherever the data goes. Lensfun's library (LGPL) is never
# built. Node is render-build's release and checksum; keep the two in step. Defined before the
# stages that copy from it (wasm, render).
FROM base AS lensfun
ARG NODE_VERSION=24.22.1
ARG NODE_SHA256=dbabf7a1cbf947e6059ffad2c27b80041db97dea1e553b62afdee7f13fca336e
ARG LENSFUN_COMMIT=43f9e001ab66c4fcdd4f400463f13b72f94b2288
ARG LENSFUN_SHA256=3b99da7dd74815462f4f2cc5eb0c4756c4ecff25e6cff2bbc56f4c74f727612d
COPY tools/lensfun/convert.mjs /opt/lensfun-tools/convert.mjs
RUN curl -fsSL -o /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-arm64.tar.xz" \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && mkdir -p /tmp/node && tar -xJf /tmp/node.tar.xz -C /tmp/node --strip-components=1 \
 && curl -fsSL -o /tmp/lensfun.tar.gz "https://codeload.github.com/lensfun/lensfun/tar.gz/${LENSFUN_COMMIT}" \
 && echo "${LENSFUN_SHA256}  /tmp/lensfun.tar.gz" | sha256sum -c - \
 && mkdir -p /tmp/lensfun && tar -xzf /tmp/lensfun.tar.gz -C /tmp/lensfun --strip-components=1 \
      "lensfun-${LENSFUN_COMMIT}/data/db" "lensfun-${LENSFUN_COMMIT}/docs/cc-by-sa-3.0.txt" \
 && /tmp/node/bin/node /opt/lensfun-tools/convert.mjs --db /tmp/lensfun/data/db \
      --commit "${LENSFUN_COMMIT}" --licence /tmp/lensfun/docs/cc-by-sa-3.0.txt --out /opt/lensfun \
 && rm -rf /tmp/node /tmp/node.tar.xz /tmp/lensfun /tmp/lensfun.tar.gz

FROM linux AS wasm
ARG EMSDK_VERSION=7.0.1
ARG EMSDK_COMMIT=a7c808831a666cc903fedb906c171a718cd97341
RUN git clone --quiet https://github.com/emscripten-core/emsdk.git /opt/emsdk \
 && git -C /opt/emsdk checkout --quiet "${EMSDK_COMMIT}" \
 && /opt/emsdk/emsdk install "${EMSDK_VERSION}" \
 && /opt/emsdk/emsdk activate "${EMSDK_VERSION}" \
 && rm -rf /opt/emsdk/downloads
COPY --from=halide-webgpu /opt/halide-webgpu /opt/halide-webgpu
# The browser's raw decoder links the native portable codecs (RawDecode.cpp, Colour.cpp), so it
# needs LibRaw and lcms2 as wasm: the same LibRaw release and switches as the Linux host's.
ARG LIBRAW_VERSION=0.22.2
ARG LIBRAW_SHA256=de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa
ARG LCMS2_VERSION=2.16
ARG LCMS2_SHA256=d873d34ad8b9b4cea010631f1a6228d2087475e4dc5e763eb81acc23d9d45a51
# emsdk_env.sh needs bash.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
COPY --from=jpeg /opt/jpeg-src /opt/jpeg-src
RUN . /opt/emsdk/emsdk_env.sh >/dev/null 2>&1 \
 && emcmake cmake -S /opt/jpeg-src -B /tmp/jpeg-wasm -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_INSTALL_PREFIX=/opt/wasm/jpeg -DCMAKE_INSTALL_LIBDIR=lib -DENABLE_SHARED=OFF \
      -DENABLE_STATIC=ON -DWITH_SIMD=OFF -DWITH_TURBOJPEG=OFF \
 && cmake --build /tmp/jpeg-wasm -j"$(nproc)" && cmake --install /tmp/jpeg-wasm \
 && cp /opt/jpeg-src/LICENSE.md /opt/wasm/jpeg/ && rm -rf /tmp/jpeg-wasm \
 && curl -fsSL -o /tmp/libraw.tar.gz "https://www.libraw.org/data/LibRaw-${LIBRAW_VERSION}.tar.gz" \
 && echo "${LIBRAW_SHA256}  /tmp/libraw.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/libraw.tar.gz -C /tmp && cd "/tmp/LibRaw-${LIBRAW_VERSION}" \
 && emconfigure ./configure --host=wasm32-unknown-none --disable-shared --disable-examples \
      --disable-openmp --disable-lcms --enable-jpeg --enable-zlib \
      CPPFLAGS='-I/opt/wasm/jpeg/include' \
      CFLAGS='-O3 -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB -sUSE_ZLIB=1' \
      CXXFLAGS='-O3 -fexceptions -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB -sUSE_ZLIB=1' \
      LDFLAGS='-L/opt/wasm/jpeg/lib -sUSE_ZLIB=1' ZLIB_CFLAGS='-sUSE_ZLIB=1' ZLIB_LIBS='-sUSE_ZLIB=1' \
 && emmake make -j"$(nproc)" lib/libraw.la \
 && mkdir -p /opt/wasm/libraw/lib /opt/wasm/libraw/include \
 && cp lib/.libs/libraw.a /opt/wasm/libraw/lib/ && cp -r libraw /opt/wasm/libraw/include/ \
 && cp COPYRIGHT LICENSE.LGPL /opt/wasm/libraw/ \
 && curl -fsSL -o /tmp/lcms2.tar.gz "https://github.com/mm2/Little-CMS/releases/download/lcms${LCMS2_VERSION}/lcms2-${LCMS2_VERSION}.tar.gz" \
 && echo "${LCMS2_SHA256}  /tmp/lcms2.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/lcms2.tar.gz -C /tmp && cd "/tmp/lcms2-${LCMS2_VERSION}" \
 && mkdir -p /opt/wasm/lcms2/lib /opt/wasm/lcms2/include obj \
 && for c in src/*.c; do emcc -O3 -Iinclude -c "$c" -o "obj/$(basename "$c" .c).o"; done \
 && emar rcs /opt/wasm/lcms2/lib/liblcms2.a obj/*.o && cp include/*.h /opt/wasm/lcms2/include/ \
 && cp LICENSE /opt/wasm/lcms2/ \
 && embuilder build zlib >/dev/null \
 && rm -rf /tmp/libraw.tar.gz /tmp/lcms2.tar.gz "/tmp/LibRaw-${LIBRAW_VERSION}" "/tmp/lcms2-${LCMS2_VERSION}"
ENV EMSDK_ROOT=/opt/emsdk \
    FOTUFILM_WEBGPU_HALIDE=/opt/halide-webgpu
# The Swift SDK for WebAssembly, the release of the image's own Swift, for Fotufilm's film profile
# builder (web/public/profile/builder.wasm: film settings such as halation, solved in the browser
# by the same Swift code as on Linux). Checked by its checksum.
ARG SWIFT_WASM_SDK_URL=https://download.swift.org/swift-6.3.3-release/wasm-sdk/swift-6.3.3-RELEASE/swift-6.3.3-RELEASE_wasm.artifactbundle.tar.gz
ARG SWIFT_WASM_SDK_SHA256=cabfa08b73bb8ac783927ecd15fa386e99d0c139c5f232445067bcf58379cae7
RUN swift sdk install "${SWIFT_WASM_SDK_URL}" --checksum "${SWIFT_WASM_SDK_SHA256}" \
 && swift sdk list | grep -q swift-6.3.3-RELEASE_wasm
# Last, so a change to the data never rebuilds the toolchains above.
COPY --from=lensfun /opt/lensfun /opt/lensfun

# immich-render (engine/render/README.md): Fotufilm's C host library, built here from the repo,
# behind a Node server that shares the browser's request translator (engine/request). Node is the
# release the repo pins (.nvmrc), checked by its published checksum.
FROM linux AS render-build
ARG NODE_VERSION=24.22.1
ARG NODE_SHA256=dbabf7a1cbf947e6059ffad2c27b80041db97dea1e553b62afdee7f13fca336e
RUN curl -fsSL -o /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-arm64.tar.xz" \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/node && tar -xJf /tmp/node.tar.xz -C /opt/node --strip-components=1 \
 && rm /tmp/node.tar.xz
COPY fotufilm /opt/immich-render/fotufilm
# The library finds its resource bundle at the path it was built at, so the runtime image keeps
# this scratch path.
RUN swift build -c release --product FotufilmHost --package-path /opt/immich-render/fotufilm \
      --scratch-path /opt/immich-render/swift -Xlinker --exclude-libs=libjpeg.a \
 && check-jpeg.sh /opt/immich-render/swift/release/libFotufilmHost.so \
 && mkdir -p /opt/immich-render/lib \
 && cp /opt/immich-render/swift/release/libFotufilmHost.so /opt/immich-render/lib/
COPY render /opt/immich-render/render
RUN clang++ -std=c++17 -O2 -shared -fPIC -I/opt/node/include/node \
      -I/opt/immich-render/fotufilm/Sources/CFotufilmHost/include -I/opt/libraw/include \
      /opt/immich-render/render/addon.cpp -L/opt/immich-render/lib -lFotufilmHost -L/opt/libraw/lib -lraw_r \
      -Wl,-rpath,/opt/immich-render/lib:/opt/halide/lib:/opt/libraw/lib:/opt/ultrahdr/lib \
      -o /opt/immich-render/render/immich_render.node

# The runtime: the toolchain's own base (its Swift runtime and image libraries are the library's
# dependencies), without the compilers' build trees. Run as an unprivileged user; the state
# directory remembers the films in use between starts.
FROM base AS render
COPY --from=libraw /opt/libraw/lib /opt/libraw/lib
COPY --from=libraw /opt/libraw/COPYRIGHT /opt/libraw/LICENSE.LGPL /opt/libraw/
COPY --from=ultrahdr /opt/ultrahdr/lib /opt/ultrahdr/lib
COPY --from=halide /opt/halide/lib /opt/halide/lib
COPY --from=render-build /opt/node /opt/node
COPY --from=render-build /opt/immich-render/lib /opt/immich-render/lib
COPY --from=render-build /opt/immich-render/swift/aarch64-unknown-linux-gnu/release/Fotufilm_FotufilmCore.resources \
     /opt/immich-render/swift/aarch64-unknown-linux-gnu/release/Fotufilm_FotufilmCore.resources
COPY --from=render-build /opt/immich-render/render /opt/immich-render/render
COPY --from=lensfun /opt/lensfun /opt/immich-render/lensfun
COPY request /opt/immich-render/request
COPY fotufilm/web/src /opt/immich-render/fotufilm/web/src
COPY fotufilm/web/package.json /opt/immich-render/fotufilm/web/package.json
COPY fotufilm/LICENSE fotufilm/NOTICE fotufilm/THIRD_PARTY_NOTICES.md /opt/immich-render/fotufilm/
COPY fotufilm/licenses /opt/immich-render/fotufilm/licenses
RUN printf '/opt/libraw/lib\n/opt/ultrahdr/lib\n/opt/halide/lib\n/opt/immich-render/lib\n' \
      > /etc/ld.so.conf.d/immich-render.conf && ldconfig \
 && useradd --system --no-create-home --uid 10001 render \
 && mkdir -p /var/lib/immich-render && chown render /var/lib/immich-render
USER render
# glibc's malloc tuned for one large render at a time under a 2 GB cap: two arenas rather than one
# per thread, and every allocation of a megabyte or more mapped and returned on free rather than
# kept in the heap (measured: a 24-megapixel raw with five films compiled peaks at 1.75 GB with
# these, engine/render/README.md).
ENV IMMICH_RENDER_PORT=3010 IMMICH_RENDER_ORIGINALS=/photos IMMICH_RENDER_PROFILES=/profiles \
    IMMICH_RENDER_LENSFUN=/opt/immich-render/lensfun \
    IMMICH_RENDER_STATE=/var/lib/immich-render \
    MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=1048576 MALLOC_TRIM_THRESHOLD_=1048576
EXPOSE 3010
VOLUME /var/lib/immich-render
HEALTHCHECK --interval=30s --timeout=5s --start-period=10m --retries=3 \
  CMD ["/opt/node/bin/node", "-e", "fetch('http://127.0.0.1:3010/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["/opt/node/bin/node", "/opt/immich-render/render/server.mjs"]
