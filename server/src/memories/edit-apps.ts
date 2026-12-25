import { mimeTypes } from 'src/utils/mime-types.js';

/** The same apps as `made_by.dart` in the mobile app; Google Photos' editor writes just "Google". */
const EDIT_APPS = [
  /^Adobe (Photoshop )?Lightroom\b/,
  /^(Adobe Photoshop|Affinity Photo|Aperture|Capture One|(Corel )?PaintShop|darktable|DxO|Evoto|GIMP|Luminar|ON1|Paint\.NET|PhotoScape|Photomator|PicsArt|Pixelmator|Polarr|RawTherapee|SILKYPIX|Snapseed|Topaz|VSCO)\b/i,
  /^Google$/,
];

/** Whether a file was edited in a photo app, going by what wrote it, and is not a raw such an app keeps. */
export const isAppEdit = ({ software, originalFileName }: { software: string | null; originalFileName: string }) =>
  !!software && EDIT_APPS.some((app) => app.test(software)) && !mimeTypes.isRaw(originalFileName);
