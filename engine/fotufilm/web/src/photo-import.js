import { isDeepPNG, importDeepPNG } from "./png-import.js";
import { isTIFF, importTIFF } from "./tiff-import.js";
import { isHEIF } from "./heif.js";
import { importHEIC } from "./heic-import.js";
import { assetUrl, decodeRGBA } from "./engine.js";
import { readPhotoMetadata } from "./photo-metadata.js";
import { decodeImageWorker } from "./image-worker.js";
import { LinearImage } from "./linear-image.js";

export async function importPhoto(
  file,
  { signal, onProgress = () => {}, negative = false } = {},
) {
  if (signal?.aborted)
    throw new DOMException("Import cancelled.", "AbortError");
  const header = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  // A scanner's TIFF with no colour profile holds linear light.
  if (isTIFF(header))
    return importTIFF(file, { signal, onProgress, linearSamples: negative });
  if (isDeepPNG(header)) return importDeepPNG(file, { signal, onProgress });
  if (isHEIF(header)) return importHEIC(file, { signal, onProgress });
  const url = URL.createObjectURL(file);
  try {
    const standard = new Image();
    standard.src = url;
    await standard.decode();
    if (signal?.aborted)
      throw new DOMException("Import cancelled.", "AbortError");
    if (standard.naturalWidth * standard.naturalHeight > 120000000)
      throw new Error("Images above 120 megapixels are not supported.");
    const metadata = await readPhotoMetadata(file, { signal });
    standard.lensMetadata = metadata;
    // Immich fork (Apache-2.0 §4(b) change notice): the EXIF orientation the decode applied: the
    // browser's own decode turns by the file's tag (HEIF by its own rotation, read as 1).
    standard.orientation = metadata?.orientation ?? 1;
    let image = standard;
    const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (signature[0] === 0xff && signature[1] === 0xd8) {
      // Immich fork (Apache-2.0 §4(b) change notice): a JPEG is decoded by the native portable
      // codecs in WebAssembly (photo-worker.js), the libjpeg-turbo, colour profile handling and
      // gain-map code the Linux host runs, not by the browser's own decoder: the two decoders
      // differed by up to 11 levels at a 4:2:0 JPEG's colour edges.
      const decoded = await decodeImageWorker(
        file,
        () =>
          new Worker(new URL("./photo-worker.js", import.meta.url), {
            type: "module",
          }),
        {
          signal,
          onProgress,
          label: "JPEG",
          message: { decoderURL: assetUrl("raw/decoder.mjs") },
        },
      );
      image = new LinearImage(decoded);
      if (decoded.headroom > 1)
        image.hdr = { format: "JPEG gain map", headroom: decoded.headroom };
      image.src = url;
      image.lensMetadata = metadata;
      image.orientation = decoded.orientation ?? 1;
    }
    if (signal?.aborted)
      throw new DOMException("Import cancelled.", "AbortError");
    return { image, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
