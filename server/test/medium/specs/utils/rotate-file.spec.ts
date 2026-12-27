import { mkdtempDisposableSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { defaults } from 'src/dtos/config.dto.js';
import { Colorspace, TranscodeTarget } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { ThumbnailConfig } from 'src/utils/media.js';
import { applyPatches, getRotationPatches, type RotationAngle } from 'src/utils/rotate-file.js';
import { testAssetsDir } from 'test/medium.factory.js';
import { automock } from 'test/utils.js';

type Pixels = { data: Uint8Array; width: number; height: number };

const media = new MediaRepository(
  automock(LoggingRepository, { args: [undefined, { getEnv: () => ({}) }], strict: false }),
);

const patchesOf = (file: Buffer, angle: RotationAngle) =>
  getRotationPatches(
    { size: file.length, read: (position, length) => Promise.resolve(file.subarray(position, position + length)) },
    angle,
  );

const pixelsOf = async (path: string): Promise<Pixels> => {
  let input: string | Buffer = path;
  if (['.mp4', '.mov'].includes(extname(path))) {
    const { videoStreams, format } = await media.probe(path);
    const command = ThumbnailConfig.create(defaults.ffmpeg).getCommand(
      TranscodeTarget.Video,
      videoStreams[0],
      undefined,
      format,
    );
    input = await media.getVideoFrame(path, command);
  }
  using bitmap = await media.decodeImage(input, { profile: Colorspace.Srgb, strict: false });
  return bitmap.pixels({ steps: [], fit: 'inside', size: 96 });
};

const turnClockwise = ({ data, width, height }: Pixels): Pixels => {
  const turned = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      turned.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (x * height + (height - 1 - y)) * 4);
    }
  }
  return { data: turned, width: height, height: width };
};

const difference = (a: Pixels, b: Pixels) => {
  expect({ width: a.width, height: a.height }).toEqual({ width: b.width, height: b.height });
  let sum = 0;
  for (const [index, value] of a.data.entries()) {
    sum += Math.abs(value - b.data[index]);
  }
  return sum / a.data.length;
};

describe('getRotationPatches', () => {
  it.each([
    'formats/jpg/el_torcal_rocks.jpg',
    'formats/jpg/8bit-HDR-P3-gainmap.jpg',
    'formats/motionphoto/pixel-8a.jpg',
    'formats/motionphoto/samsung-one-ui-6.jpg',
    'formats/motionphoto/samsung-one-ui-6.heic',
    'formats/heic/IMG_2682.heic',
    'formats/raw/Canon/PowerShot_G12.CR2',
    'formats/raw/Fujifilm/X100V_compressed.RAF',
    'formats/raw/Nikon/D80/glarus.nef',
    'formats/raw/Ricoh/GR3/Ricoh_GR3-450.DNG',
    'formats/raw/Panasonic/DMC-GH4/4_3.rw2',
    'formats/raw/Sony/ILCE-6300/12bit-compressed-(3_2).arw',
    'metadata/faces/portrait-orientation-6.jpg',
    'videos/eiffel-tower.mp4',
    'videos/waterfall.mp4',
    'videos/train.mov',
  ])('turns the picture of %s clockwise', { timeout: 60_000 }, async (name) => {
    const path = resolve(testAssetsDir, name);
    const file = await readFile(path);
    const rotation = await patchesOf(file, 90);
    using folder = mkdtempDisposableSync(join(tmpdir(), 'rotate-file-'));
    const output = join(folder.path, `turned${extname(name)}`);
    await writeFile(output, applyPatches(file, rotation!.patches));

    const [original, turned] = [await pixelsOf(path), await pixelsOf(output)];

    expect(difference(turned, turnClockwise(original))).toBeLessThan(3);
  });

  it.each(['formats/motionphoto/pixel-8a.jpg', 'formats/motionphoto/samsung-one-ui-6.heic'])(
    'turns the clip of %s with it',
    async (name) => {
      const file = await readFile(resolve(testAssetsDir, name));
      using folder = mkdtempDisposableSync(join(tmpdir(), 'rotate-file-'));
      const rotationOfClip = async (photo: Buffer) => {
        const path = join(folder.path, 'clip.mp4');
        await writeFile(path, photo.subarray(photo.lastIndexOf('ftyp') - 4));
        const { videoStreams } = await media.probe(path);
        return videoStreams[0].rotation;
      };

      const rotation = await patchesOf(file, 90);

      expect(rotation!.hasClip).toBe(true);
      // ffprobe counts anticlockwise
      const [before, after] = [await rotationOfClip(file), await rotationOfClip(applyPatches(file, rotation!.patches))];
      expect((before - after + 360) % 360).toBe(90);
    },
  );

  it('comes back to the same bytes', async () => {
    const file = await readFile(resolve(testAssetsDir, 'formats/raw/Ricoh/GR3/Ricoh_GR3-450.DNG'));
    const turned = applyPatches(file, (await patchesOf(file, 90))!.patches);
    expect(turned.equals(file)).toBe(false);
    expect(applyPatches(turned, (await patchesOf(turned, 270))!.patches).equals(file)).toBe(true);
  });

  it.each(['formats/png/density_plot.png', 'formats/webp/denali.webp', 'formats/jxl/8bit-sRGB.jxl'])(
    'says %s cannot be turned',
    async (name) => {
      await expect(patchesOf(await readFile(resolve(testAssetsDir, name)), 90)).resolves.toBeNull();
    },
  );

  it('gives up on a file that is cut off', async () => {
    const file = await readFile(resolve(testAssetsDir, 'videos/train.mov'));
    await expect(patchesOf(file.subarray(0, 100_000), 90)).resolves.toBeNull();
  });
});
