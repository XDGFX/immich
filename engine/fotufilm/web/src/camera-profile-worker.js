// Immich fork: not part of Fotufilm. Applies a camera profile blob to a decoded RAW's samples
// through ffc_camera_profile_apply, compiled into the raw decoder
// (engine/fotufilm/Sources/CFotufilmCodecs/ImmichCameraProfile.cpp): the code the Linux host runs
// after its decode, so a profile reaches both engines as the same light. Posts the profiled
// samples, or the decoder's reason for refusing the blob.
import { relatedAssetUrl } from "./runtime-assets.js";

self.onmessage = async ({ data: { pixels, colors, blob, matrix, neutral, decoderURL } }) => {
  let module;
  const allocated = [];
  try {
    const factory = (await import(/* @vite-ignore */ decoderURL)).default;
    module = await factory({ locateFile: (name) => relatedAssetUrl(name, decoderURL) });
    const allocate = (bytes) => {
      const at = module._malloc(Math.max(1, bytes));
      if (!at) throw new Error("Not enough memory to apply the camera profile.");
      allocated.push(at);
      return at;
    };
    // The native development hands over float scene light; anything else is not what the profile reads.
    if (!(pixels instanceof Float32Array)) throw new Error("A camera profile applies only to a float decode.");
    const blobAt = allocate(blob.byteLength);
    module.HEAPU8.set(new Uint8Array(blob), blobAt);
    const pixelsAt = allocate(pixels.byteLength);
    module.HEAPF32.set(pixels, pixelsAt / 4);
    const matrixAt = allocate(36), neutralAt = allocate(12), errorAt = allocate(256);
    module.HEAPF32.set(matrix, matrixAt / 4);
    module.HEAPF32.set(neutral, neutralAt / 4);
    const count = pixels.length / colors;
    if (
      module._ffc_camera_profile_apply(
        blobAt, blob.byteLength, pixelsAt, count, colors, matrixAt, neutralAt, errorAt, 256,
      ) !== 0
    ) {
      self.postMessage({ refused: module.UTF8ToString(errorAt) });
      return;
    }
    const profiled = module.HEAPF32.slice(pixelsAt / 4, pixelsAt / 4 + pixels.length);
    self.postMessage({ pixels: profiled }, [profiled.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || "The camera profile could not be applied." });
  } finally {
    for (const at of allocated) module?._free(at);
  }
};
