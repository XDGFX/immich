import { clamp } from 'lodash-es';
import type { MemoryPhoto, PhotoLook } from 'src/memories/memory-kind.js';
import { bestOf, quality } from 'src/memories/quality.js';
import { stillsOf } from 'src/memories/stills.js';

const HEADER_BYTES = 5;
/** more than a favourite is worth */
const DARK_PENALTY = 4;
/** average brightness, chosen by eye: a night scene that still reads is above the first and a black frame below the second */
const DIM = 0.25;
const BLACK = 0.1;
const BRIGHT_PENALTY = 2;
const BRIGHT = 0.7;
const WHITE = 0.95;
/** share of the picture from which a face is easy to see on a small card */
const CLEAR_FACE = 0.1;
/** a hand-held photo is likely to be blurred from here on */
const SLOW_SHUTTER_SECONDS = 1 / 10;
const SLOW_SHUTTER_PENALTY = 0.5;
/** little enough that they only decide between photos with nothing else to choose by */
const INTEREST_WEIGHT = 0.2;
const FULL_INTEREST = 0.15;

/** How light, contrasting and colourful a picture is, from the averages at the start of its thumbhash. */
export const readLook = (thumbhash: Uint8Array | null): PhotoLook | null => {
  if (!thumbhash || thumbhash.length < HEADER_BYTES) {
    return null;
  }
  const light = thumbhash[0] | (thumbhash[1] << 8) | (thumbhash[2] << 16);
  const colour = thumbhash[3] | (thumbhash[4] << 8);
  return {
    brightness: (light & 63) / 63,
    contrast: ((light >> 18) & 31) / 31,
    colour: ((colour >> 3) & 63) / 63 + ((colour >> 9) & 63) / 63,
  };
};

/** From 0 for a picture that is easy to see to 1 for a black one. */
export const darknessOf = ({ brightness }: PhotoLook) => clamp((DIM - brightness) / (DIM - BLACK), 0, 1);
/** From 0 for a picture that is easy to see to 1 for a blown-out one. */
export const glareOf = ({ brightness }: PhotoLook) => clamp((brightness - BRIGHT) / (WHITE - BRIGHT), 0, 1);

const lookScore = (look: PhotoLook) =>
  INTEREST_WEIGHT * (Math.min(1, look.contrast / FULL_INTEREST) + Math.min(1, look.colour / FULL_INTEREST)) -
  DARK_PENALTY * darknessOf(look) -
  BRIGHT_PENALTY * glareOf(look);

const coverScore = (photo: MemoryPhoto, prefer?: (photo: MemoryPhoto) => number) => {
  const largestFace = Math.max(0, ...photo.people.map(({ faceArea }) => faceArea));
  return (
    quality(photo, prefer) +
    Math.min(1, largestFace / CLEAR_FACE) +
    (photo.look ? lookScore(photo.look) : 0) -
    ((photo.exposureSeconds ?? 0) >= SLOW_SHUTTER_SECONDS ? SLOW_SHUTTER_PENALTY : 0)
  );
};

/** False for a black or blown-out frame, which is no use as a cover however much it is liked. */
const isReadable = ({ look }: MemoryPhoto) => !look || (look.brightness > BLACK && look.brightness < WHITE);

/** The photo that best stands for a card; undefined when there are only videos, or photos that may show someone hidden. */
export const chooseCover = (photos: MemoryPhoto[], prefer?: (photo: MemoryPhoto) => number) => {
  const stills = stillsOf(photos).filter(({ mayShowHidden }) => !mayShowHidden);
  const readable = stills.filter((photo) => isReadable(photo));
  return bestOf(readable.length > 0 ? readable : stills, (photo) => coverScore(photo, prefer));
};
