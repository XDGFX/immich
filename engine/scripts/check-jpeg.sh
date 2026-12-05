#!/bin/sh
# Fails unless each shared library carries the pinned libjpeg-turbo (engine/docker/Dockerfile,
# stage jpeg) inside it, hidden: no dependency on a system libjpeg, no jpeg_ symbol exported. The
# system's libtiff links Ubuntu's libjpeg 8 and must keep it; an exported copy of ours (the 6.2
# interface) would capture its calls and a JPEG-compressed TIFF would fail to decode.
#   check-jpeg.sh LIBRARY...
set -eu
# libjpeg-turbo's copyright line: 3.0's years. Ubuntu's 2.1.5 says 1991-2023; the release itself is
# pinned by its checksum in the Dockerfile. (Its version string is not linked into every library.)
want="Copyright (C) 1991-2024 The libjpeg-turbo Project"
for library in "$@"; do
  if readelf -d "$library" | grep -q 'NEEDED.*libjpeg'; then
    echo "check-jpeg: $library links a shared libjpeg; it must link the pinned static one" >&2
    exit 1
  fi
  if nm -D --defined-only "$library" | grep -q ' jpeg_'; then
    echo "check-jpeg: $library exports libjpeg's symbols; link it with -Wl,--exclude-libs,libjpeg.a" >&2
    exit 1
  fi
  if ! strings "$library" | grep -q "$want"; then
    echo "check-jpeg: $library does not carry libjpeg-turbo 3.0 ($want)" >&2
    exit 1
  fi
  echo "check-jpeg: $library carries libjpeg-turbo 3.0, hidden"
done
