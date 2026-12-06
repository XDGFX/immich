// Immich fork: syncing one original's edit, whole or in part, onto others in a shoot.
import { SYNC_LEAVES } from '@immich/edit-model';
import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { EditSchema } from 'src/dtos/fotufilm.dto.js';

export enum FotufilmSyncStatus {
  Running = 'running',
  Finished = 'finished',
  Cancelled = 'cancelled',
  Undoing = 'undoing',
  Undone = 'undone',
}

export enum FotufilmSyncTargetState {
  Queued = 'queued',
  Rendering = 'rendering',
  Done = 'done',
  Skipped = 'skipped',
  Failed = 'failed',
  Undone = 'undone',
}

const SyncLeafSchema = z
  .enum(SYNC_LEAVES as unknown as [string, ...string[]])
  .describe('A part of the edit to copy, or one field of the film')
  .meta({ id: 'FotufilmSyncPart' });

const FotufilmSyncCreateSchema = z
  .object({
    sourceId: z.uuidv4().describe('The original whose edit is copied'),
    edit: EditSchema.describe('The source edit as the editor shows it, saved or not'),
    assetIds: z.array(z.uuidv4()).min(1).describe('The originals to copy it onto'),
    parts: z
      .array(SyncLeafSchema)
      .describe("The ticked parts: they replace the targets' own, every other part is kept"),
  })
  .meta({ id: 'FotufilmSyncCreateDto' });

const FotufilmSyncTargetSchema = z
  .object({
    assetId: z.uuidv4().describe('Target original ID'),
    state: z.enum(FotufilmSyncTargetState).describe('Where this original is').meta({ id: 'FotufilmSyncTargetState' }),
  })
  .meta({ id: 'FotufilmSyncTarget' });

const FotufilmSyncResponseSchema = z
  .object({
    id: z.uuidv4().describe('Sync ID'),
    sourceId: z.uuidv4().describe('The original whose edit is copied'),
    status: z.enum(FotufilmSyncStatus).describe('Where the sync is').meta({ id: 'FotufilmSyncStatus' }),
    parts: z.array(SyncLeafSchema).describe('The parts copied'),
    total: z.int().describe('Number of targets'),
    done: z.int().describe('Targets saved so far'),
    targets: z.array(FotufilmSyncTargetSchema),
    createdAt: z.string().describe('When it started, ISO 8601'),
  })
  .meta({ id: 'FotufilmSyncResponseDto' });

const FotufilmSyncPreviewSchema = z
  .object({ assetIds: z.array(z.uuidv4()).min(1).describe('The originals a sync would copy onto') })
  .meta({ id: 'FotufilmSyncPreviewDto' });

const FotufilmSyncPreviewResponseSchema = z
  .object({
    lightroomOnly: z
      .int()
      .describe(
        'How many of them have no edit of ours and a Lightroom edit, which a sync would save as an edit of ours',
      ),
  })
  .meta({ id: 'FotufilmSyncPreviewResponseDto' });

export class FotufilmSyncPreviewDto extends createZodDto(FotufilmSyncPreviewSchema) {}
export class FotufilmSyncPreviewResponseDto extends createZodDto(FotufilmSyncPreviewResponseSchema) {}
export class FotufilmSyncCreateDto extends createZodDto(FotufilmSyncCreateSchema) {}
export class FotufilmSyncResponseDto extends createZodDto(FotufilmSyncResponseSchema) {}
