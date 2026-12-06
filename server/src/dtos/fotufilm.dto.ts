// Immich fork: the editor's API. The edit's shape comes from the edit model's part schemas, so
// the OpenAPI spec and the SDK follow them.
import { PART_NAMES, PART_SCHEMAS, isCurve, type Edit, type Field } from '@immich/edit-model';
import { createZodDto } from 'nestjs-zod';
import z from 'zod';

const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);

const fieldSchema = (field: Field) => {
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
      return z.enum(field.options as [string, ...string[]]);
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

const PartsSchema = z
  .object(
    Object.fromEntries(
      PART_NAMES.map((name) => [
        name,
        z
          .object(
            Object.fromEntries(
              Object.entries(PART_SCHEMAS[name] as Record<string, Field>).map(([key, field]) => [
                key,
                fieldSchema(field),
              ]),
            ),
          )
          .meta({ id: `Fotufilm${pascal(name)}Part` }),
      ]),
    ),
  )
  .describe('Parts of the edit, keyed by panel in engine order')
  .meta({ id: 'FotufilmParts' });

const EditSchema = z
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
      })
      .describe('Its crs: settings, which the editor imports with the edit model')
      .meta({ id: 'FotufilmCrsSettings' }),
  })
  .meta({ id: 'FotufilmLightroomSource' });

const FotufilmEditSaveSchema = z
  .object({ edit: EditSchema.describe('The edit to save and make current') })
  .meta({ id: 'FotufilmEditSaveDto' });

const FotufilmEditsResponseSchema = z
  .object({
    edits: z.array(EditSchema).describe('Every saved edit of the original, oldest first'),
    currentId: z.string().nullable().describe('ID of the current edit, null when there is none'),
    unreadableReason: z
      .string()
      .nullable()
      .describe("Why the sidecar's ff: could not be read; the cached edits are shown until the next save"),
    renderFailure: z
      .object({
        code: z.string().describe('immich-render error code, such as original-too-large'),
        message: z.string().describe('What immich-render said'),
      })
      .nullable()
      .describe('Why immich-render last refused to render the current edit; null once a render succeeds')
      .meta({ id: 'FotufilmRenderFailure' }),
    profileFallback: z
      .object({
        profile: z.string().describe('The camera profile the current edit asks for'),
        code: z.string().describe('immich-render error code, such as profile-unavailable'),
        reason: z.string().describe('What immich-render said'),
      })
      .nullable()
      .describe("The camera profile the last render could not use, so Immich's files show Camera default")
      .meta({ id: 'FotufilmProfileFallback' }),
    processVersion: z.int().min(1).describe('The current process version: an edit on an older one can be updated'),
    lightroom: z
      .array(LightroomSourceSchema)
      .describe("The original's Lightroom edits, derived from its sidecars and its own XMP on every request"),
  })
  .meta({ id: 'FotufilmEditsResponseDto' });

const FotufilmOriginalResponseSchema = z
  .object({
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

const FotufilmEditParamSchema = z.object({ id: z.uuidv4(), editId: z.string().min(1) });
const FotufilmCameraProfileParamSchema = z.object({ id: z.uuidv4(), name: z.string().min(1) });

export class FotufilmEditParamDto extends createZodDto(FotufilmEditParamSchema) {}
export class FotufilmCameraProfileParamDto extends createZodDto(FotufilmCameraProfileParamSchema) {}
export class FotufilmEditSaveDto extends createZodDto(FotufilmEditSaveSchema) {}
export class FotufilmEditsResponseDto extends createZodDto(FotufilmEditsResponseSchema) {}
export class FotufilmOriginalResponseDto extends createZodDto(FotufilmOriginalResponseSchema) {}
export class FotufilmLightroomSeenDto extends createZodDto(FotufilmLightroomSeenSchema) {}
export class FotufilmEditRenameDto extends createZodDto(FotufilmEditRenameSchema) {}

/** Immich fork: why the editor's API refused a request, in the error body's `code`. */
export enum FotufilmErrorCode {
  /** The sidecar is not well-formed XML, so writing would destroy what is in it. */
  SidecarUnreadable = 'fotufilm-sidecar-unreadable',
  /** immich-render cannot serve that camera profile for the original. */
  ProfileUnavailable = 'profile-unavailable',
}
