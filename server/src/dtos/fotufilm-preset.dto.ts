// Immich fork: presets, named reusable edits or parts of one, kept per user in the database.
import type { PresetParts } from '@immich/edit-model';
import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { PartsSchema } from 'src/dtos/fotufilm.dto.js';

const PresetPartsSchema = PartsSchema.partial()
  .describe('The parts the preset sets; a part left out is kept from the edit it is applied to')
  .meta({ id: 'FotufilmPresetParts' }) as unknown as z.ZodType<PresetParts>;

const FotufilmPresetCreateSchema = z
  .object({
    name: z.string().trim().min(1).nullish().describe('A typed name; without one a name is generated once'),
    parts: PresetPartsSchema,
    isDefault: z.boolean().optional().describe('Make it the default preset, in place of any other'),
  })
  .meta({ id: 'FotufilmPresetCreateDto' });

const FotufilmPresetUpdateSchema = z
  .object({
    name: z.string().trim().min(1).optional().describe('A typed name, kept as typed'),
    parts: PresetPartsSchema.optional(),
    isDefault: z.boolean().optional().describe('Make it the default preset, or stop it being the default'),
  })
  .meta({ id: 'FotufilmPresetUpdateDto' });

const FotufilmPresetResponseSchema = z
  .object({
    id: z.uuidv4().describe('Preset ID'),
    name: z.string().describe('Preset name'),
    nameTyped: z.boolean().describe('The name was typed, not generated'),
    description: z.string().describe('What the preset does, recomputed on every save'),
    isDefault: z.boolean().describe('Applied to an original with no edit when it is first opened'),
    parts: PresetPartsSchema,
    createdAt: z.string().describe('When it was created, ISO 8601'),
    updatedAt: z.string().describe('When it was last saved, ISO 8601'),
  })
  .meta({ id: 'FotufilmPresetResponseDto' });

const FotufilmMakerLogoParamSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .describe("The maker's name, lower-cased, other characters as hyphens"),
});

export class FotufilmPresetCreateDto extends createZodDto(FotufilmPresetCreateSchema) {}
export class FotufilmPresetUpdateDto extends createZodDto(FotufilmPresetUpdateSchema) {}
export class FotufilmPresetResponseDto extends createZodDto(FotufilmPresetResponseSchema) {}
export class FotufilmMakerLogoParamDto extends createZodDto(FotufilmMakerLogoParamSchema) {}
