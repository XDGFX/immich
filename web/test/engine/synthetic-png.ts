// A synthetic test image, made here so the engine spec needs no photograph and no licence: a
// horizontal grey ramp over the top half and six flat colour patches along the bottom, as an 8-bit
// RGB PNG.
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

const crc32 = (bytes: Buffer) => {
  let c = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
};

const chunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

const PATCHES = [
  [194, 150, 130],
  [98, 122, 157],
  [87, 108, 67],
  [175, 54, 60],
  [231, 199, 31],
  [56, 61, 150],
];

/** An `eXIf` chunk holding one tag, the EXIF orientation (1–8), as a big-endian TIFF. */
const orientationChunk = (orientation: number) => {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'ascii');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x01_12, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return chunk('eXIf', tiff);
};

/** `orientation`, when given, is written as the file's own EXIF orientation: the pixels stay as they are. */
export const syntheticPng = (width = 600, height = 400, orientation?: number) => {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const rgb =
        y < height / 2
          ? Array.from({ length: 3 }, () => Math.round((x / (width - 1)) * 255))
          : PATCHES[Math.min(PATCHES.length - 1, Math.floor((x / width) * PATCHES.length))];
      row.set(rgb, 1 + x * 3);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(orientation === undefined ? [] : [orientationChunk(orientation)]),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
