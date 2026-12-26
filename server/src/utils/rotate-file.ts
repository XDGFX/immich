import { ExifOrientation } from 'src/enum.js';

/** Puts `bytes` where the file has `length` bytes from `position`. */
export type FilePatch = { position: number; length: number; bytes: Buffer };
export type RotationAngle = 90 | 180 | 270;
export type RotationPatches = {
  patches: FilePatch[];
  /** Whether the file is a motion photo whose clip turns with it. */
  hasClip: boolean;
};

type Read = (position: number, length: number) => Promise<Buffer>;
type Source = { read: Read; size: number };
type Box = { type: string; position: number; start: number; end: number };

const {
  Horizontal,
  MirrorHorizontal,
  Rotate180,
  MirrorVertical,
  MirrorHorizontalRotate270CW,
  Rotate90CW,
  MirrorHorizontalRotate90CW,
  Rotate270CW,
} = ExifOrientation;
const QUARTER_TURNS = [
  [Horizontal, Rotate90CW, Rotate180, Rotate270CW],
  [MirrorHorizontal, MirrorHorizontalRotate90CW, MirrorVertical, MirrorHorizontalRotate270CW],
];

const ORIENTATION_TAG = 0x01_12;
const XMP_TAG = 0x02_bc;
const SUB_IFDS_TAG = 0x01_4a;
const SHORT = 3;
const LONG = 4;
const IFD = 13;
const TIFF_MAGIC = new Set([0x2a, 0x55, 0x4f_52, 0x53_52]);
const MAX_IFDS = 32;
const MAX_MOOV_SIZE = 256 * 1024 * 1024;

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');
// eslint-disable-next-line unicorn/prefer-https
const XMP_HEADER = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');

const IMAGE_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis']);
const VIDEO_FIRST_BOXES = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip']);

const ONE = 0x1_00_00;
const UNIT = 0x40_00_00_00;
/** The a, b, c and d of the matrix that turns a track clockwise by each quarter turn. */
const TRACK_TURNS = [
  [ONE, 0, 0, ONE],
  [0, ONE, -ONE, 0],
  [-ONE, 0, 0, -ONE],
  [0, -ONE, ONE, 0],
];

class UnsupportedFileError extends Error {}
class NoOrientationError extends UnsupportedFileError {}

const rotateOrientation = (orientation: number, angle: RotationAngle) => {
  const turns = QUARTER_TURNS.find((group) => group.includes(orientation)) ?? QUARTER_TURNS[0];
  return turns[(Math.max(turns.indexOf(orientation), 0) + angle / 90) % 4];
};

/** The bytes that turn a photo or video clockwise, or null if its format has no orientation that can be changed. */
export const getRotationPatches = async (source: Source, angle: RotationAngle): Promise<RotationPatches | null> => {
  try {
    const header = await source.read(0, Math.min(source.size, 100));
    if (header.length < 16) {
      return null;
    }

    const magic = header.toString('latin1');
    if (magic.startsWith('\u{FF}\u{D8}\u{FF}')) {
      return await getJpegPatches(source, angle);
    }
    if (magic.startsWith('FUJIFILMCCD-RAW')) {
      const jpeg = await source.read(header.readUInt32BE(84), header.readUInt32BE(88));
      return { patches: await getJpegHeaderPatches(jpeg, angle, header.readUInt32BE(84), false), hasClip: false };
    }
    if (magic.startsWith('II') || magic.startsWith('MM')) {
      return { patches: await getTiffPatches(source, angle), hasClip: false };
    }

    const type = header.toString('latin1', 4, 8);
    if (!VIDEO_FIRST_BOXES.has(type)) {
      return null;
    }
    if (type === 'ftyp') {
      const brands = await getBrands(source);
      if (brands[0] === 'crx ') {
        return null;
      }
      if (brands.some((brand) => IMAGE_BRANDS.has(brand))) {
        return await getHeifPatches(source, angle);
      }
    }
    return { patches: await getVideoPatches(source, 0, angle), hasClip: false };
  } catch (error) {
    if (error instanceof UnsupportedFileError || error instanceof RangeError) {
      return null;
    }
    throw error;
  }
};

/** The bytes that turn the orientation an XMP file repeats, which is none if it does not mention one. */
export const getXmpPatches = (xmp: Buffer, angle: RotationAngle, offset = 0): FilePatch[] =>
  Array.from(xmp.toString('latin1').matchAll(/tiff:Orientation(?:\s*=\s*["']|>\s*)([1-8])/g), (match) => ({
    position: offset + match.index + match[0].length - 1,
    length: 1,
    bytes: Buffer.from(String(rotateOrientation(Number(match[1]), angle))),
  }));

export const applyPatches = (file: Buffer, patches: FilePatch[]) => {
  const parts: Buffer[] = [];
  let at = 0;
  for (const { position, length, bytes } of patches.toSorted((a, b) => a.position - b.position)) {
    parts.push(file.subarray(at, position), bytes);
    at = position + length;
  }
  return Buffer.concat([...parts, file.subarray(at)]);
};

const readExactly = async ({ read, size }: Source, position: number, length: number) => {
  if (position < 0 || length < 0 || position + length > size) {
    throw new UnsupportedFileError('Structure points outside the file');
  }
  const buffer = await read(position, length);
  if (buffer.length !== length) {
    throw new Error(`Expected ${length} bytes at ${position}, got ${buffer.length}`);
  }
  return buffer;
};

const fromBuffer = (buffer: Buffer): Source => ({
  size: buffer.length,
  read: (position, length) => Promise.resolve(buffer.subarray(position, position + length)),
});

const getTiffPatches = async (source: Source, angle: RotationAngle): Promise<FilePatch[]> => {
  const header = await readExactly(source, 0, 8);
  const isLittleEndian = header.toString('latin1', 0, 2) === 'II';
  const u16 = (buffer: Buffer, at: number) => (isLittleEndian ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at));
  const u32 = (buffer: Buffer, at: number) => (isLittleEndian ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at));
  if (!TIFF_MAGIC.has(u16(header, 2))) {
    throw new UnsupportedFileError('Not a TIFF');
  }

  const patches: FilePatch[] = [];
  const main = u32(header, 4);
  const pending = [main];
  const seen = new Set<number>();
  let mainOrientation: number | undefined;

  for (let offset = pending.shift(); offset !== undefined; offset = pending.shift()) {
    if (offset === 0 || seen.has(offset)) {
      continue;
    }
    if (seen.size >= MAX_IFDS) {
      throw new UnsupportedFileError('Too many directories');
    }
    seen.add(offset);

    const count = u16(await readExactly(source, offset, 2), 0);
    const entries = await readExactly(source, offset + 2, count * 12 + 4);
    for (let at = 0; at < count * 12; at += 12) {
      const tag = u16(entries, at);
      const type = u16(entries, at + 2);
      const length = u32(entries, at + 4);
      if (tag === ORIENTATION_TAG && type === SHORT && length === 1) {
        const orientation = u16(entries, at + 8);
        if (offset === main) {
          mainOrientation = orientation;
        } else if (orientation !== mainOrientation) {
          if (orientation > Horizontal) {
            throw new UnsupportedFileError('The images in the file are turned differently');
          }
          continue;
        }
        const rotated = rotateOrientation(orientation, angle);
        patches.push({
          position: offset + 2 + at + 8,
          length: 2,
          bytes: Buffer.from(isLittleEndian ? [rotated, 0] : [0, rotated]),
        });
      } else if (tag === XMP_TAG && offset === main && length > 4) {
        const position = u32(entries, at + 8);
        patches.push(...getXmpPatches(await readExactly(source, position, length), angle, position));
      } else if (tag === SUB_IFDS_TAG && (type === LONG || type === IFD) && length > 0 && length <= MAX_IFDS) {
        const position = u32(entries, at + 8);
        const offsets =
          length === 1 ? entries.subarray(at + 8, at + 12) : await readExactly(source, position, length * 4);
        for (let index = 0; index < length; index++) {
          pending.push(u32(offsets, index * 4));
        }
      }
    }
    if (mainOrientation === undefined) {
      throw new NoOrientationError();
    }
    pending.push(u32(entries, count * 12));
  }

  return patches;
};

const getJpegPatches = async (source: Source, angle: RotationAngle): Promise<RotationPatches> => {
  const jpeg = await readExactly(source, 0, source.size);
  const patches = await getJpegHeaderPatches(jpeg, angle);
  const clip = await getJpegClipPatches(jpeg, angle);
  return { patches: [...patches, ...clip], hasClip: clip.length > 0 };
};

const getJpegHeaderPatches = async (jpeg: Buffer, angle: RotationAngle, offset = 0, canInsert = true) => {
  const patches: FilePatch[] = [];
  const xmpPatches: FilePatch[] = [];
  let hasExif = false;
  let isAdded = false;
  let insertAt = 2;

  for (let position = 2; ;) {
    if (jpeg.readUInt8(position) !== 0xff) {
      throw new UnsupportedFileError('Broken JPEG segment');
    }
    const marker = jpeg.readUInt8(position + 1);
    if (marker === 0xff) {
      position++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) {
      break;
    }

    const end = position + 2 + jpeg.readUInt16BE(position + 2);
    const segment = jpeg.subarray(position + 4, end);
    if (marker === 0xe0 && position === 2) {
      insertAt = end;
    } else if (marker === 0xe1 && !hasExif && startsWith(segment, EXIF_HEADER)) {
      hasExif = true;
      const tiff = segment.subarray(EXIF_HEADER.length);
      const base = offset + position + 4 + EXIF_HEADER.length;
      try {
        const found = await getTiffPatches(fromBuffer(tiff), angle);
        patches.push(...found.map((patch) => ({ ...patch, position: base + patch.position })));
      } catch (error) {
        if (!(error instanceof NoOrientationError) || !canInsert) {
          throw error;
        }
        isAdded = true;
        const added = addOrientation(tiff, rotateOrientation(Horizontal, angle));
        const length = Buffer.alloc(2);
        length.writeUInt16BE(end - position - 2 + added.at(-1)!.bytes.length);
        patches.push(
          { position: offset + position + 2, length: 2, bytes: length },
          ...added.map((patch) => ({ ...patch, position: base + patch.position })),
        );
      }
    } else if (marker === 0xe1 && startsWith(segment, XMP_HEADER)) {
      xmpPatches.push(...getXmpPatches(segment, angle, offset + position + 4));
    }
    position = end;
  }

  if (!hasExif) {
    if (!canInsert) {
      throw new NoOrientationError();
    }
    isAdded = true;
    const bytes = createExifSegment(rotateOrientation(Horizontal, angle));
    patches.push({ position: offset + insertAt, length: 0, bytes });
  }
  const isXmpHorizontal = xmpPatches.every(({ bytes }) => Number(bytes) === rotateOrientation(Horizontal, angle));
  if (isAdded && !isXmpHorizontal) {
    throw new UnsupportedFileError('Only the XMP says the photo is turned');
  }
  return [...patches, ...xmpPatches];
};

/** Adds the tag to a TIFF block without moving anything in it: a longer copy of its first directory goes at the end. */
const addOrientation = (tiff: Buffer, orientation: number): FilePatch[] => {
  const isLittleEndian = tiff.toString('latin1', 0, 2) === 'II';
  const integer = (value: number, size: 2 | 4) => {
    const bytes = Buffer.alloc(size);
    if (isLittleEndian) {
      bytes.writeUIntLE(value, 0, size);
    } else {
      bytes.writeUIntBE(value, 0, size);
    }
    return bytes;
  };
  const read = (at: number, size: 2 | 4) => (isLittleEndian ? tiff.readUIntLE(at, size) : tiff.readUIntBE(at, size));

  const directory = read(4, 4);
  const count = read(directory, 2);
  const entries = Array.from({ length: count }, (_, index) => directory + 2 + index * 12);
  const larger = entries.findIndex((at) => read(at, 2) > ORIENTATION_TAG);
  const insertAt = directory + 2 + (larger === -1 ? count : larger) * 12;
  const padding = Buffer.alloc(tiff.length % 2);
  const copy = Buffer.concat([
    padding,
    integer(count + 1, 2),
    tiff.subarray(directory + 2, insertAt),
    integer(ORIENTATION_TAG, 2),
    integer(SHORT, 2),
    integer(1, 4),
    integer(orientation, 2),
    Buffer.alloc(2),
    tiff.subarray(insertAt, directory + 2 + count * 12 + 4),
  ]);
  if (EXIF_HEADER.length + tiff.length + copy.length > 0xff_fd) {
    throw new UnsupportedFileError('No room for the orientation');
  }
  return [
    { position: 4, length: 4, bytes: integer(tiff.length + padding.length, 4) },
    { position: tiff.length, length: 0, bytes: copy },
  ];
};

const startsWith = (buffer: Buffer, prefix: Buffer) => buffer.subarray(0, prefix.length).equals(prefix);

const createExifSegment = (orientation: number) => {
  const segment = Buffer.alloc(36);
  segment.writeUInt16BE(0xff_e1, 0);
  segment.writeUInt16BE(segment.length - 2, 2);
  EXIF_HEADER.copy(segment, 4);
  segment.write('MM\0*', 10, 'latin1');
  segment.writeUInt32BE(8, 14);
  segment.writeUInt16BE(1, 18);
  segment.writeUInt16BE(ORIENTATION_TAG, 20);
  segment.writeUInt16BE(SHORT, 22);
  segment.writeUInt32BE(1, 24);
  segment.writeUInt16BE(orientation, 28);
  return segment;
};

const getJpegClipPatches = async (jpeg: Buffer, angle: RotationAngle): Promise<FilePatch[]> => {
  for (let at = jpeg.indexOf('ftyp', 0, 'latin1'); at !== -1; at = jpeg.indexOf('ftyp', at + 4, 'latin1')) {
    try {
      return await getVideoPatches(fromBuffer(jpeg), at - 4, angle);
    } catch (error) {
      if (!(error instanceof UnsupportedFileError || error instanceof RangeError)) {
        throw error;
      }
    }
  }
  return [];
};

const readBox = async (source: Source, position: number, end: number): Promise<Box> => {
  const header = await readExactly(source, position, Math.min(16, end - position));
  let size = header.readUInt32BE(0);
  let start = position + 8;
  if (size === 1) {
    size = Number(header.readBigUInt64BE(8));
    start += 8;
  } else if (size === 0) {
    size = end - position;
  }
  if (size < start - position || position + size > end) {
    throw new UnsupportedFileError('Broken box');
  }
  return { type: header.toString('latin1', 4, 8), position, start, end: position + size };
};

const readBoxes = async (source: Source, start: number, end: number) => {
  const boxes: Box[] = [];
  for (let position = start; end - position >= 8; position = boxes.at(-1)!.end) {
    boxes.push(await readBox(source, position, end));
  }
  return boxes;
};

const findBox = (boxes: Box[], type: string) => {
  const box = boxes.find((box) => box.type === type);
  if (!box) {
    throw new UnsupportedFileError(`No ${type}`);
  }
  return box;
};

const getBrands = async (source: Source) => {
  const { start, end } = await readBox(source, 0, source.size);
  const box = await readExactly(source, start, end - start);
  const content = box.toString('latin1');
  return [content.slice(0, 4), ...(content.slice(8).match(/.{4}/gs) ?? [])];
};

const getHeifPatches = async (source: Source, angle: RotationAngle): Promise<RotationPatches> => {
  const top = await readBoxes(source, 0, source.size);
  const meta = findBox(top, 'meta');
  const content = fromBuffer(await readExactly(source, meta.start, meta.end - meta.start));
  const boxes = await readBoxes(content, 4, content.size);
  const properties = findBox(boxes, 'iprp');
  const inner = await readBoxes(content, properties.start, properties.end);
  const container = findBox(inner, 'ipco');
  const all = await readBoxes(content, container.start, container.end);

  const primary = findBox(boxes, 'pitm');
  const pitm = await readExactly(content, primary.start, primary.end - primary.start);
  const primaryId = pitm.readUInt8(0) === 0 ? pitm.readUInt16BE(4) : pitm.readUInt32BE(4);
  const association = findBox(inner, 'ipma');
  const ipma = await readExactly(content, association.start, association.end - association.start);
  const types = new Set(getItemProperties(ipma, primaryId).map((index) => all[index - 1]?.type));
  if (!types.has('irot') || types.has('imir')) {
    throw new NoOrientationError();
  }

  const patches: FilePatch[] = [];
  const rotations = all.filter(({ type }) => type === 'irot');
  for (const box of rotations) {
    const [value] = await readExactly(content, box.start, 1);
    // irot counts anticlockwise
    const rotated = (value & 0xfc) | (((value & 3) + 4 - angle / 90) % 4);
    patches.push({ position: meta.start + box.start, length: 1, bytes: Buffer.from([rotated]) });
  }

  const clip = top.find(({ type }) => type === 'mpvd');
  if (clip) {
    patches.push(...(await getVideoPatches(source, clip.start, angle, clip.end)));
  }
  return { patches, hasClip: !!clip };
};

const getItemProperties = (ipma: Buffer, itemId: number): number[] => {
  const isWideId = ipma.readUInt8(0) > 0;
  const isWideIndex = (ipma.readUInt8(3) & 1) === 1;
  let at = 8;
  for (let remaining = ipma.readUInt32BE(4); remaining > 0; remaining--) {
    const id = isWideId ? ipma.readUInt32BE(at) : ipma.readUInt16BE(at);
    at += isWideId ? 4 : 2;
    const count = ipma.readUInt8(at++);
    const indices: number[] = [];
    for (let index = 0; index < count; index++) {
      indices.push(isWideIndex ? ipma.readUInt16BE(at) & 0x7f_ff : ipma.readUInt8(at) & 0x7f);
      at += isWideIndex ? 2 : 1;
    }
    if (id === itemId) {
      return indices;
    }
  }
  return [];
};

const getVideoPatches = async (source: Source, start: number, angle: RotationAngle, end = source.size) => {
  let moov: Box | undefined;
  for (let position = start; !moov && end - position >= 8;) {
    const box = await readBox(source, position, end);
    if (box.type === 'moov') {
      moov = box;
    }
    position = box.end;
  }
  if (!moov || moov.end - moov.start > MAX_MOOV_SIZE) {
    throw new UnsupportedFileError('No moov');
  }

  const content = fromBuffer(await readExactly(source, moov.start, moov.end - moov.start));
  const boxes = await readBoxes(content, 0, content.size);
  const movie = await readMatrix(content, findBox(boxes, 'mvhd'), { v0: 36, v1: 48 });
  if (getTurns(movie.matrix) !== 0) {
    throw new UnsupportedFileError('The whole movie is turned');
  }

  const patches: FilePatch[] = [];
  const tracks = boxes.filter(({ type }) => type === 'trak');
  for (const track of tracks) {
    const parts = await readBoxes(content, track.start, track.end);
    const media = findBox(parts, 'mdia');
    const handler = findBox(await readBoxes(content, media.start, media.end), 'hdlr');
    const kind = await readExactly(content, handler.start + 8, 4);
    if (kind.toString('latin1') !== 'vide') {
      continue;
    }

    const { position, matrix } = await readMatrix(content, findBox(parts, 'tkhd'), { v0: 40, v1: 52 });
    const turns = (getTurns(matrix) + angle / 90) % 4;
    const size = await readExactly(content, position + 36, 8);
    const [width, height] = [size.readInt32BE(0), size.readInt32BE(4)];
    const [a, b, c, d] = TRACK_TURNS[turns];
    const x = [0, height, width, 0][turns];
    const y = [0, 0, height, width][turns];
    const bytes = Buffer.alloc(36);
    for (const [index, value] of [a, b, 0, c, d, 0, x, y, UNIT].entries()) {
      bytes.writeInt32BE(value, index * 4);
    }
    patches.push({ position: moov.start + position, length: 36, bytes });
  }

  if (patches.length === 0) {
    throw new UnsupportedFileError('No video track');
  }
  return patches;
};

const readMatrix = async (source: Source, box: Box, offsets: { v0: number; v1: number }) => {
  const [version] = await readExactly(source, box.start, 1);
  const position = box.start + (version === 1 ? offsets.v1 : offsets.v0);
  const bytes = await readExactly(source, position, 36);
  return { position, matrix: Array.from({ length: 9 }, (_, index) => bytes.readInt32BE(index * 4)) };
};

const getTurns = ([a, b, u, c, d, v]: number[]) => {
  const turns = TRACK_TURNS.findIndex((turn) => [a, b, c, d].every((value, index) => value === turn[index]));
  if (turns === -1 || u !== 0 || v !== 0) {
    throw new UnsupportedFileError('The video is mirrored or scaled');
  }
  return turns;
};
