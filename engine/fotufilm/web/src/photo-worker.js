// Immich fork: not part of Fotufilm. Decodes a JPEG (and an Ultra HDR JPEG's gain map) through
// the native portable codecs compiled into the raw decoder (engine/scripts/wasm/build-raw.sh,
// `photo_decode`): the same libjpeg-turbo, colour profile handling and gain-map code the Linux
// host runs, so a JPEG reaches both engines as the same light. Posts linear Rec. 2020 RGBA,
// upright, and the headroom the file declares.
import { relatedAssetUrl } from "./runtime-assets.js";

self.onmessage = async ({ data: { bytes, decoderURL } }) => {
  let module, input;
  try {
    const factory = (await import(/* @vite-ignore */ decoderURL)).default;
    module = await factory({ locateFile: (name) => relatedAssetUrl(name, decoderURL) });
    input = module._malloc(bytes.byteLength);
    if (!input) throw new Error("Not enough memory to read this photo.");
    module.HEAPU8.set(new Uint8Array(bytes), input);
    self.postMessage({ status: "Decoding JPEG" });
    if (module._photo_decode(input, bytes.byteLength) !== 0)
      throw new Error(module.UTF8ToString(module._raw_error()));
    const width = module._photo_width(),
      height = module._photo_height(),
      start = module._photo_pixels() / 4;
    const pixels = module.HEAPF32.slice(start, start + width * height * 4);
    self.postMessage(
      // Immich fork: with the EXIF orientation the decode applied.
      { result: { width, height, pixels, headroom: module._photo_headroom(), orientation: module._photo_orientation?.() || 1 } },
      [pixels.buffer],
    );
  } catch (error) {
    self.postMessage({ error: error.message || "The JPEG decoder could not run." });
  } finally {
    module?._photo_close?.();
    if (input) module._free(input);
  }
};
