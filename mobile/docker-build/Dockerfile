# Build environment for the Immich Android app; build.sh builds and runs it. Versions follow
# mobile/mise.toml, the root mise.toml and open-api/openapitools.json; change them together.
#
# The container is linux/arm64 so the JVM, Dart and rustc run natively on Apple Silicon. Google ships
# aapt2, the NDK and Flutter's gen_snapshot for Linux only as x86-64; those run through Rosetta, which
# OrbStack registers for every container, and need only the amd64 C library installed beside the arm64 one.
FROM debian:trixie-slim

ARG JAVA_VERSION=21.0.2
ARG JAVA_URL=https://download.java.net/java/GA/jdk21.0.2/f2283984656d49d69e91c558476027ac/13/GPL/openjdk-21.0.2_linux-aarch64_bin.tar.gz
ARG JAVA_SHA256=08db1392a48d4eb5ea5315cf8f18b89dbaf36cda663ba882cf03c704c9257ec2
ARG FLUTTER_VERSION=3.47.9
ARG RUST_VERSION=1.99.1
# Add armv7-linux-androideabi and x86_64-linux-android (and nasm) for a universal APK.
ARG RUST_ANDROID_TARGETS=aarch64-linux-android
ARG OPENAPI_GENERATOR_VERSION=7.28.0
ARG OPENAPI_GENERATOR_SHA1=a10cb96f3df8ce586151cb1dc8d6b00d566a0a8a
ARG CMDLINE_TOOLS_BUILD=13114758

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8

# gcc links cargo's build scripts; libclang is what ffigen parses the C header with; jq reads the test report.
RUN dpkg --add-architecture amd64 \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git unzip xz-utils zip patch file procps jq \
      gcc libc6-dev libclang1-19 libclang-common-19-dev \
      libc6:amd64 libstdc++6:amd64 zlib1g:amd64 \
 && ln -s /usr/lib/llvm-19/lib/libclang.so.1 /usr/lib/libclang.so \
 && rm -rf /var/lib/apt/lists/*

ENV JAVA_HOME=/opt/jdk
RUN curl -fsSL "$JAVA_URL" -o /tmp/jdk.tgz \
 && echo "$JAVA_SHA256  /tmp/jdk.tgz" | sha256sum -c - \
 && mkdir -p "$JAVA_HOME" && tar -xzf /tmp/jdk.tgz -C "$JAVA_HOME" --strip-components=1 \
 && rm /tmp/jdk.tgz "$JAVA_HOME/lib/src.zip"

# Only sdkmanager lives in the image. The SDK packages go in the immich-app-build-android-sdk volume.
RUN curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_BUILD}_latest.zip" -o /tmp/clt.zip \
 && mkdir -p /opt/android-cmdline-tools && unzip -q /tmp/clt.zip -d /opt/android-cmdline-tools && rm /tmp/clt.zip

RUN mkdir -p /opt/openapi-generator \
 && curl -fsSL "https://repo1.maven.org/maven2/org/openapitools/openapi-generator-cli/${OPENAPI_GENERATOR_VERSION}/openapi-generator-cli-${OPENAPI_GENERATOR_VERSION}.jar" \
      -o /opt/openapi-generator/openapi-generator-cli.jar \
 && echo "$OPENAPI_GENERATOR_SHA1  /opt/openapi-generator/openapi-generator-cli.jar" | sha1sum -c - \
 && printf '#!/bin/sh\nexec "$JAVA_HOME/bin/java" -jar /opt/openapi-generator/openapi-generator-cli.jar "$@"\n' > /usr/local/bin/openapi-generator-cli \
 && chmod +x /usr/local/bin/openapi-generator-cli

# RUSTUP_TOOLCHAIN, as mise sets it, stops rustup installing every target rust-toolchain.toml lists.
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/root/.cargo RUSTUP_TOOLCHAIN=${RUST_VERSION}
RUN curl -fsSL https://static.rust-lang.org/rustup/dist/aarch64-unknown-linux-gnu/rustup-init -o /tmp/rustup-init \
 && chmod +x /tmp/rustup-init \
 && /tmp/rustup-init -y --no-modify-path --profile minimal --default-toolchain "$RUST_VERSION" \
      $(for t in $RUST_ANDROID_TARGETS; do printf -- '-t %s ' "$t"; done) \
 && rm /tmp/rustup-init \
 && mkdir -p /cache/cargo/registry /cache/cargo/git \
 && ln -s /cache/cargo/registry "$CARGO_HOME/registry" && ln -s /cache/cargo/git "$CARGO_HOME/git"

# The tool's own packages stay in the image so the pub volume can be dropped without breaking Flutter.
# On an arm64 host Flutter looks for gen_snapshot under linux-arm64, but only the x86-64 one exists.
ENV FLUTTER_ROOT=/opt/flutter
RUN git clone --depth 1 --branch "$FLUTTER_VERSION" https://github.com/flutter/flutter.git "$FLUTTER_ROOT" \
 && git config --global --add safe.directory '*' \
 && export PUB_CACHE=/opt/flutter-pub-cache \
 && "$FLUTTER_ROOT/bin/flutter" config --no-analytics --no-cli-animations \
      --no-enable-web --no-enable-linux-desktop --no-enable-ios --no-enable-macos-desktop --no-enable-windows-desktop \
 && "$FLUTTER_ROOT/bin/dart" --disable-analytics \
 && "$FLUTTER_ROOT/bin/flutter" precache --android \
 && for d in "$FLUTTER_ROOT"/bin/cache/artifacts/engine/android-*/linux-x64; do ln -s linux-x64 "${d%-x64}-arm64"; done \
 && "$FLUTTER_ROOT/bin/flutter" --version

ENV ANDROID_HOME=/cache/android-sdk ANDROID_SDK_ROOT=/cache/android-sdk \
    GRADLE_USER_HOME=/cache/gradle PUB_CACHE=/cache/pub \
    PATH=/opt/flutter/bin:/root/.cargo/bin:/opt/jdk/bin:/opt/android-cmdline-tools/cmdline-tools/bin:/cache/android-sdk/platform-tools:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

COPY in-container.sh /usr/local/bin/immich-app-build
RUN chmod +x /usr/local/bin/immich-app-build

WORKDIR /work/immich/mobile
ENTRYPOINT ["/usr/local/bin/immich-app-build"]
