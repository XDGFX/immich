// Immich fork: crop mode's session. The ratio chosen and "Keep photo in frame" belong to the editor,
// not the edit; every change to the crop goes through the darkroom as one 'crop' history step.
import type { Darkroom, StepLabel } from '#lib/darkroom/darkroom.svelte.ts';
import {
  constrain,
  defaultParts,
  edgesOf,
  frameOf,
  frameRule,
  largestFrame,
  mirrorFrame,
  ratioOf,
  straighten,
  turned,
  turnFrame,
  type CropPart,
  type Edit,
  type Frame,
} from '@immich/edit-model';

export type RatioKey = 'original' | 'free' | '1:1' | '4:5' | '5:7' | '2:3' | '16:9';

/** The ratios offered, as long side to short side; Original is the photograph's own. */
export const RATIOS: { key: RatioKey; long: number; short: number }[] = [
  { key: 'original', long: 0, short: 0 },
  { key: 'free', long: 0, short: 0 },
  { key: '1:1', long: 1, short: 1 },
  { key: '4:5', long: 5, short: 4 },
  { key: '5:7', long: 7, short: 5 },
  { key: '2:3', long: 3, short: 2 },
  { key: '16:9', long: 16, short: 9 },
];

/** Two ratios this close are one: a frame read back from the edit is rounded. */
const SAME_RATIO = 0.005;

/** A ratio's width ÷ height, portrait or landscape, on a turned photograph of `aspect`; null for Free. */
export const ratioValue = (key: RatioKey, portrait: boolean, aspect: number): number | null => {
  if (key === 'free') {
    return null;
  }
  const { long, short } = RATIOS.find((ratio) => ratio.key === key)!;
  const landscape = key === 'original' ? Math.max(aspect, 1 / aspect) : long / short;
  return portrait ? 1 / landscape : landscape;
};

const crop = (frame: Frame, aspect: number) => edgesOf(frame, aspect);

export class CropSession {
  ratio = $state<RatioKey>('original');
  portrait = $state(false);
  keepInFrame = $state(true);
  /** The photograph's width ÷ height before the crop's own turns. */
  photoAspect = $state(1.5);

  #darkroom: Darkroom;
  #straightenFrom: Frame | undefined;

  constructor(darkroom: Darkroom, photoAspect: number) {
    this.#darkroom = darkroom;
    this.photoAspect = photoAspect;
    this.enter();
  }

  get crop(): CropPart {
    return this.#darkroom.edit.parts.crop;
  }

  /** The turned photograph's width ÷ height: crop mode's space. */
  get aspect() {
    return this.crop.quarterTurns % 2 === 1 ? 1 / this.photoAspect : this.photoAspect;
  }

  get frame() {
    return frameOf(this.crop, this.aspect);
  }

  /** The ratio the frame keeps while dragged; null for Free. */
  get locked() {
    return ratioValue(this.ratio, this.portrait, this.aspect);
  }

  get rule() {
    return frameRule({ keepInFrame: this.keepInFrame, aspect: this.aspect });
  }

  /** Picks the ratio that describes the frame as it is: Original when it is the photograph's, else Free. */
  enter() {
    const ratio = ratioOf(this.frame, this.aspect);
    this.portrait = ratio < 1;
    const original = ratioValue('original', this.portrait, this.aspect)!;
    this.ratio = Math.abs(ratio - original) < SAME_RATIO ? 'original' : 'free';
  }

  #replace(part: Partial<CropPart>, label: StepLabel) {
    const edit = structuredClone($state.snapshot(this.#darkroom.edit)) as Edit;
    edit.parts.crop = { ...edit.parts.crop, ...part };
    this.#darkroom.replace(edit, label, 'crop');
  }

  /** The largest frame of the locked ratio, centred; Free keeps the frame. */
  #refit(label: StepLabel) {
    const ratio = this.locked;
    if (ratio !== null) {
      this.#replace(crop(largestFrame(ratio, this.crop.angle, this.aspect), this.aspect), label);
    }
  }

  chooseRatio(key: RatioKey) {
    this.ratio = key;
    this.#refit(
      key === 'original'
        ? { key: 'darkroom_crop_step_ratio', terms: { ratio: 'darkroom_crop_ratio_original' } }
        : { key: 'darkroom_crop_step_ratio', values: { ratio: key } },
    );
  }

  /** Portrait to landscape or back. Free swaps the frame's own sides about its centre. */
  swap() {
    this.portrait = !this.portrait;
    const label: StepLabel = { key: 'darkroom_crop_swap' };
    if (this.locked !== null) {
      this.#refit(label);
      return;
    }
    const { frame, aspect } = this;
    const swapped = { ...frame, w: frame.h / aspect, h: frame.w * aspect };
    this.#replace(crop(constrain(swapped, this.rule), aspect), label);
  }

  /** A quarter turn as the photograph is shown; the frame turns with it. */
  rotate(clockwise: boolean) {
    const frame = clockwise ? turnFrame(this.frame) : turnFrame(turnFrame(turnFrame(this.frame)));
    this.portrait = !this.portrait;
    this.#replace(
      { ...turned(this.crop, clockwise), ...crop(frame, 1 / this.aspect) },
      { key: clockwise ? 'darkroom_crop_rotate_right' : 'darkroom_crop_rotate_left' },
    );
  }

  mirror() {
    this.#replace(
      { mirror: !this.crop.mirror, ...crop(mirrorFrame(this.frame), this.aspect) },
      { key: 'darkroom_crop_mirror' },
    );
  }

  /** While the straighten slider moves: from the frame as it began, shrunk as the rule needs. */
  straighten(angle: number) {
    this.#straightenFrom ??= this.frame;
    this.#set(straighten(this.#straightenFrom, angle, this.rule));
  }

  straightenEnd() {
    this.#straightenFrom = undefined;
    this.#darkroom.commit({ key: 'darkroom_crop_straighten' }, 'crop');
  }

  /** While a frame edge, corner or the frame itself is dragged. */
  drag(frame: Frame) {
    this.#set(frame);
  }

  dragEnd() {
    this.#darkroom.commit({ key: 'darkroom_crop_step_frame' }, 'crop');
  }

  #set(frame: Frame) {
    for (const [key, value] of Object.entries(crop(frame, this.aspect)) as [keyof CropPart, number][]) {
      if (this.crop[key] !== value) {
        this.#darkroom.set('crop', key, value);
      }
    }
  }

  /** Turning it on pulls in a frame that shows an empty corner. */
  setKeepInFrame(on: boolean) {
    this.keepInFrame = on;
    if (on) {
      this.#replace(crop(constrain(this.frame, this.rule), this.aspect), { key: 'darkroom_crop_keep_in_frame' });
    }
  }

  reset() {
    this.#replace(defaultParts().crop, { key: 'darkroom_crop_reset' });
    this.enter();
  }
}
