// Immich fork: the editor's API. The edit's shape comes from the edit model's part schemas, so
// the OpenAPI spec and the SDK follow them.
import { PART_NAMES, PART_SCHEMAS, isCurve, type Edit, type Field } from '@immich/edit-model';
import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { MasksSchema } from 'src/dtos/fotufilm-masks.dto.js';
import { isoDatetimeToDate } from 'src/validation.js';

const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);

/** A field's schema; `name` is the part and field in Pascal case, for a type the SDK names. */
const fieldSchema = (field: Field, name: string) => {
  switch (field.kind) {
    case 'number': {
      return z.number().min(field.min).max(field.max).meta({ format: 'double' });
    }
    case 'boolean': {
      return z.boolean();
    }
    case 'optional-string': {
      return z.string().nullable();
    }
    case 'choice': {
      return z.enum(field.options as [string, ...string[]]).meta({ id: `Fotufilm${name}` });
    }
    case 'points': {
      return z
        .array(z.array(z.number().min(field.min).max(field.max).meta({ format: 'double' })).length(2))
        .refine((curve) => isCurve(field, curve), {
          error: `A curve is ${field.minPoints}–${field.maxPoints} points [x, y] with x increasing`,
        });
    }
  }
};

export const PartsSchema = z
  .object(
    Object.fromEntries(
      PART_NAMES.map((name) => [
        name,
        z
          .object(
            Object.fromEntries(
              Object.entries(PART_SCHEMAS[name] as Record<string, Field>).map(([key, field]) => [
                key,
                fieldSchema(field, pascal(name) + pascal(key)),
              ]),
            ),
          )
          .meta({ id: `Fotufilm${pascal(name)}Part` }),
      ]),
    ),
  )
  .extend({ masks: MasksSchema })
  .describe('Parts of the edit, keyed by panel in engine order')
  .meta({ id: 'FotufilmParts' });

export const EditSchema = z
  .object({
    id: z.string().min(1).describe('Edit ID, made by the editor when a session starts'),
    name: z.string().describe('Edit name'),
    formatVersion: z.int().describe('Sidecar format version'),
    processVersion: z.int().min(1).describe('Process version the edit renders with'),
    importedFrom: z.string().nullable().describe('crs: digest of the Lightroom edit this was imported from'),
    parts: PartsSchema,
  })
  .meta({ id: 'FotufilmEdit' }) as unknown as z.ZodType<Edit>;

const LightroomSourceSchema = z
  .object({
    source: z.string().describe("Where it is: a sidecar's file name, or the original's own for an embedded edit"),
    kind: z
      .enum(['sidecar', 'embedded'])
      .describe('A sidecar, or XMP inside the original')
      .meta({ id: 'FotufilmLightroomSourceKind' }),
    digest: z.string().describe('Its crs: digest, stored on an edit imported from it'),
    changed: z.boolean().describe('Changed in Lightroom since it was last seen or imported'),
    settings: z
      .object({
        values: z.record(z.string(), z.string()),
        lists: z.record(z.string(), z.array(z.string())),
        structs: z.record(z.string(), z.array(z.any())),
        orientation: z
          .int()
          .min(1)
          .max(8)
          .optional()
          .describe("The packet's tiff:Orientation: how Lightroom shows the photograph"),
      })
      .describe('Its crs: settings, which the editor imports with the edit model')
      .meta({ id: 'FotufilmCrsSettings' }),
  })
  .meta({ id: 'FotufilmLightroomSource' });

const FotufilmEditSaveSchema = z
  .object({ edit: EditSchema.describe('The edit to save and make current') })
  .meta({ id: 'FotufilmEditSaveDto' });

const RenderFailureSchema = z
  .object({
    code: z.string().describe('immich-render error code, such as original-too-large'),
    message: z.string().describe('What immich-render said'),
  })
  .meta({ id: 'FotufilmRenderFailure' });

const ProfileFallbackSchema = z
  .object({
    profile: z.string().describe('The camera profile the current edit asks for'),
    code: z.string().describe('immich-render error code, such as profile-unavailable'),
    reason: z.string().describe('What immich-render said'),
  })
  .meta({ id: 'FotufilmProfileFallback' });

const LensFallbackSchema = z
  .object({
    profile: z
      .string()
      .nullable()
      .describe("The lens profile the current edit asks for; null when it asks for the original's own data"),
    used: z.enum(['built-in', 'adobe', 'lensfun', 'none']).describe('What corrected the lens in its place'),
    usedName: z.string().nullable().describe('The lens profile used in its place, when one was'),
    code: z.string().describe('immich-render error code, such as lens-unavailable'),
    reason: z.string().describe('What immich-render said'),
  })
  .meta({ id: 'FotufilmLensFallback' });

const FotufilmEditsResponseSchema = z
  .object({
    edits: z.array(EditSchema).describe('Every saved edit of the original, oldest first'),
    currentId: z.string().nullable().describe('ID of the current edit, null when there is none'),
    unreadableReason: z
      .string()
      .nullable()
      .describe("Why the sidecar's ff: could not be read; the cached edits are shown until the next save"),
    renderFailure: RenderFailureSchema.nullable().describe(
      'Why immich-render last refused to render the current edit; null once a render succeeds',
    ),
    profileFallback: ProfileFallbackSchema.nullable().describe(
      "The camera profile the last render could not use, so Immich's files show Camera default",
    ),
    lensFallback: LensFallbackSchema.nullable().describe(
      "The lens correction the last render could not use, so Immich's files show what was used in its place",
    ),
    renderedCopyFailure: RenderFailureSchema.nullable().describe(
      "Why the current edit's rendered copy could not be written, such as an original too large to render or a file of its name Immich did not write; null once one is",
    ),
    renderedCopyProfileFallback: ProfileFallbackSchema.nullable().describe(
      'The camera profile the rendered copy could not be rendered with, so it shows Camera default',
    ),
    renderedCopyLensFallback: LensFallbackSchema.nullable().describe(
      'The lens correction the rendered copy could not be rendered with, and what was used in its place',
    ),
    followFailure: z
      .object({
        problems: z
          .array(z.object({ file: z.string(), reason: z.string() }))
          .describe("Each sidecar or rendered copy that stayed at the original's old place, and why"),
      })
      .nullable()
      .describe('What could not follow the original when Immich last moved it')
      .meta({ id: 'FotufilmFollowFailure' }),
    processVersion: z.int().min(1).describe('The current process version: an edit on an older one can be updated'),
    lightroom: z
      .array(LightroomSourceSchema)
      .describe("The original's Lightroom edits, derived from its sidecars and its own XMP on every request"),
  })
  .meta({ id: 'FotufilmEditsResponseDto' });

const nullableNumber = () => z.number().meta({ format: 'double' }).nullable();

const OriginalLensSchema = z
  .object({
    make: z.string().nullable().describe("The lens's maker as the original records it"),
    model: z.string().nullable().describe('The lens as the original records it: the detected lens'),
    focalLength: nullableNumber().describe('Focal length, mm'),
    aperture: nullableNumber().describe('Aperture, f-number'),
    distance: nullableNumber().describe('Focus distance, m'),
    builtIn: z
      .object({
        kind: z
          .string()
          .nullable()
          .describe("The original's own correction data: rw2-distortion, dng-warp, or null for none"),
        chromaticAberration: z.boolean(),
        vignetting: z.boolean(),
      })
      .meta({ id: 'FotufilmBuiltInLens' }),
    adobe: z
      .array(
        z
          .object({
            name: z.string(),
            file: z.string().describe("The profile's file name"),
            digest: z.string().describe("The file's MD5"),
            maker: z.string(),
            model: z.string(),
            matches: z.boolean().describe("Whether it is for this original's camera and lens"),
          })
          .meta({ id: 'FotufilmAdobeLensProfile' }),
      )
      .describe("Adobe's lens profiles in the profiles folder, matching ones first; none without a folder"),
    lensfun: z
      .array(
        z.object({ maker: z.string(), model: z.string(), matches: z.boolean() }).meta({ id: 'FotufilmLensfunLens' }),
      )
      .describe("Lensfun's lenses for this camera and lens"),
  })
  .nullable()
  .describe("The original's lens and the corrections available for it; null when immich-render reports none")
  .meta({ id: 'FotufilmOriginalLens' });

const FotufilmOriginalResponseSchema = z
  .object({
    width: z
      .int()
      .nullable()
      .describe("The photograph's width as immich-render decodes it, turned by `orientation`; null when unknown"),
    height: z.int().nullable().describe("The photograph's height, as `width`"),
    orientation: z
      .int()
      .min(1)
      .max(8)
      .nullable()
      .describe(
        "The EXIF orientation immich-render's decode applied, which a sidecar's tag never changes; null when it reports none",
      ),
    asShotWhite: z
      .object({
        x: z.number().meta({ format: 'double' }),
        y: z.number().meta({ format: 'double' }),
      })
      .nullable()
      .describe("The original's as-shot white as CIE 1931 xy; null when it records none or cannot be read")
      .meta({ id: 'FotufilmChromaticity' }),
    cameraProfiles: z
      .array(z.string())
      .describe("Adobe's camera profiles available for this original; none without a profiles folder"),
    lens: OriginalLensSchema,
    problem: z
      .object({ code: z.string(), message: z.string() })
      .nullable()
      .describe('Why immich-render could not describe the original, when it could not')
      .meta({ id: 'FotufilmRenderProblem' }),
  })
  .meta({ id: 'FotufilmOriginalResponseDto' });

const FotufilmLightroomSeenSchema = z
  .object({ source: z.string().min(1).describe('The Lightroom edit seen, by its source') })
  .meta({ id: 'FotufilmLightroomSeenDto' });

const FotufilmEditRenameSchema = z
  .object({ name: z.string().trim().min(1).max(200).describe('The new name') })
  .meta({ id: 'FotufilmEditRenameDto' });

const FotufilmEditorPresenceSchema = z
  .object({
    session: z
      .uuidv4()
      .describe('The editor session, the same for every original it opens: each one it has had open stays present'),
  })
  .meta({ id: 'FotufilmEditorPresenceDto' });

const FotufilmRenderedCopiesSchema = z
  .object({
    folder: z
      .string()
      .min(1)
      .optional()
      .describe("A folder of originals, as Immich's paths have it; its subfolders too"),
    takenAfter: isoDatetimeToDate.optional().describe('Originals taken at or after this time'),
    takenBefore: isoDatetimeToDate.optional().describe('Originals taken before this time'),
  })
  .refine((scope) => scope.folder !== undefined || scope.takenAfter !== undefined || scope.takenBefore !== undefined, {
    message: 'Give a folder, a date range, or both',
  })
  .meta({ id: 'FotufilmRenderedCopiesDto' });

const FotufilmEditParamSchema = z.object({ id: z.uuidv4(), editId: z.string().min(1) });
const FotufilmCameraProfileParamSchema = z.object({ id: z.uuidv4(), name: z.string().min(1) });
const FotufilmLensProfileQuerySchema = z
  .object({
    file: z
      .string()
      .regex(/^[^/\\]+$/)
      .optional()
      .describe("The profile's file name, as the original's description lists it"),
    digest: z
      .string()
      .regex(/^[0-9a-fA-F]{32}$/)
      .optional()
      .describe("The profile file's MD5"),
  })
  .refine((query) => query.file !== undefined || query.digest !== undefined, {
    message: 'Give a file name, a digest, or both',
  })
  .meta({ id: 'FotufilmLensProfileQueryDto' });

export class FotufilmEditParamDto extends createZodDto(FotufilmEditParamSchema) {}
export class FotufilmCameraProfileParamDto extends createZodDto(FotufilmCameraProfileParamSchema) {}
export class FotufilmLensProfileQueryDto extends createZodDto(FotufilmLensProfileQuerySchema) {}
export class FotufilmEditSaveDto extends createZodDto(FotufilmEditSaveSchema) {}
export class FotufilmEditsResponseDto extends createZodDto(FotufilmEditsResponseSchema) {}
export class FotufilmOriginalResponseDto extends createZodDto(FotufilmOriginalResponseSchema) {}
export class FotufilmLightroomSeenDto extends createZodDto(FotufilmLightroomSeenSchema) {}
export class FotufilmEditRenameDto extends createZodDto(FotufilmEditRenameSchema) {}
export class FotufilmEditorPresenceDto extends createZodDto(FotufilmEditorPresenceSchema) {}
export class FotufilmRenderedCopiesDto extends createZodDto(FotufilmRenderedCopiesSchema) {}

/** Immich fork: why the editor's API refused a request, in the error body's `code`. */
export enum FotufilmErrorCode {
  /** The sidecar is not well-formed XML, so writing would destroy what is in it. */
  SidecarUnreadable = 'fotufilm-sidecar-unreadable',
  /** immich-render cannot serve that camera profile for the original. */
  ProfileUnavailable = 'profile-unavailable',
  /** immich-render has no such lens profile: no profiles folder, or the file is not in it. */
  LensUnavailable = 'lens-unavailable',
}
