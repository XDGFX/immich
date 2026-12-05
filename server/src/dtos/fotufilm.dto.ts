// Immich fork: the editor's API. The edit's shape comes from the edit model's part schemas, so
// the OpenAPI spec and the SDK follow them.
import { PART_NAMES, PART_SCHEMAS, type Edit, type Field } from '@immich/edit-model';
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
  })
  .meta({ id: 'FotufilmEditsResponseDto' });

export class FotufilmEditSaveDto extends createZodDto(FotufilmEditSaveSchema) {}
export class FotufilmEditsResponseDto extends createZodDto(FotufilmEditsResponseSchema) {}

/** Immich fork: why the editor's API refused a request, in the error body's `code`. */
export enum FotufilmErrorCode {
  /** The sidecar is not well-formed XML, so writing would destroy what is in it. */
  SidecarUnreadable = 'fotufilm-sidecar-unreadable',
}
