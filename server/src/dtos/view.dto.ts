import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { AssetVisibility, AssetVisibilitySchema } from 'src/enum.js';

const visibility = AssetVisibilitySchema.default(AssetVisibility.Timeline).optional();

export class FolderPathsDto extends createZodDto({ visibility }) {}

export class FolderAssetsDto extends createZodDto({
  path: z.string().describe('Folder path'),
  visibility,
}) {}
