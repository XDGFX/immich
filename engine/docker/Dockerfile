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

# LibRaw 0.22.2 from source, LGPL-2.1, as a shared library the host links dynamically. Built with
# the same switches as the browser build (no OpenMP, no LCMS) so both sides decode alike.
FROM base AS libraw
ARG LIBRAW_VERSION=0.22.2
ARG LIBRAW_SHA256=de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa
RUN curl -fsSL -o /tmp/libraw.tar.gz "https://www.libraw.org/data/LibRaw-${LIBRAW_VERSION}.tar.gz" \
 && echo "${LIBRAW_SHA256}  /tmp/libraw.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/libraw.tar.gz -C /tmp \
 && cd "/tmp/LibRaw-${LIBRAW_VERSION}" \
 && ./configure --prefix=/opt/libraw --enable-shared --disable-static --disable-examples \
      --disable-openmp --disable-lcms --enable-jpeg --enable-zlib \
      CPPFLAGS='-DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB' \
 && make -j"$(nproc)" && make install \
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

# libultrahdr 2.0.2 (Apache-2.0), the same release the browser build decodes Ultra HDR JPEGs with.
FROM base AS ultrahdr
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
 && cmake --build /tmp/uhdr-build && cmake --install /tmp/uhdr-build \
 && cp "/tmp/libultrahdr-${ULTRAHDR_VERSION}/LICENSE" /opt/ultrahdr/ \
 && rm -rf /tmp/uhdr.tar.gz /tmp/uhdr-build "/tmp/libultrahdr-${ULTRAHDR_VERSION}"

# The portable codecs and their tests: no Halide or Swift needed.
FROM base AS codecs
COPY --from=libraw /opt/libraw /opt/libraw
COPY --from=ultrahdr /opt/ultrahdr /opt/ultrahdr
RUN printf '/opt/libraw/lib\n/opt/ultrahdr/lib\n' > /etc/ld.so.conf.d/engine.conf && ldconfig
ENV CPATH=/opt/libraw/include:/opt/ultrahdr/include \
    LIBRARY_PATH=/opt/libraw/lib:/opt/ultrahdr/lib \
    PKG_CONFIG_PATH=/opt/libraw/lib/pkgconfig:/opt/ultrahdr/lib/pkgconfig

FROM codecs AS linux
COPY --from=halide /opt/halide /opt/halide
ENV HALIDE_ROOT=/opt/halide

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
RUN . /opt/emsdk/emsdk_env.sh >/dev/null 2>&1 \
 && curl -fsSL -o /tmp/libraw.tar.gz "https://www.libraw.org/data/LibRaw-${LIBRAW_VERSION}.tar.gz" \
 && echo "${LIBRAW_SHA256}  /tmp/libraw.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/libraw.tar.gz -C /tmp && cd "/tmp/LibRaw-${LIBRAW_VERSION}" \
 && emconfigure ./configure --host=wasm32-unknown-none --disable-shared --disable-examples \
      --disable-openmp --disable-lcms --enable-jpeg --enable-zlib \
      CFLAGS='-O3 -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB -sUSE_LIBJPEG=1 -sUSE_ZLIB=1' \
      CXXFLAGS='-O3 -fexceptions -DUSE_JPEG -DUSE_JPEG8 -DUSE_ZLIB -sUSE_LIBJPEG=1 -sUSE_ZLIB=1' \
      LDFLAGS='-sUSE_LIBJPEG=1 -sUSE_ZLIB=1' ZLIB_CFLAGS='-sUSE_ZLIB=1' ZLIB_LIBS='-sUSE_ZLIB=1' \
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
 && embuilder build libjpeg zlib >/dev/null \
 && rm -rf /tmp/libraw.tar.gz /tmp/lcms2.tar.gz "/tmp/LibRaw-${LIBRAW_VERSION}" "/tmp/lcms2-${LCMS2_VERSION}"
ENV EMSDK_ROOT=/opt/emsdk \
    FOTUFILM_WEBGPU_HALIDE=/opt/halide-webgpu
