import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FotufilmSyncCreateDto,
  FotufilmSyncPreviewDto,
  FotufilmSyncPreviewResponseDto,
  FotufilmSyncResponseDto,
} from 'src/dtos/fotufilm-sync.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { FotufilmSyncService } from 'src/services/fotufilm-sync.service.js';
import { UUIDParamDto } from 'src/validation.js';

/** Immich fork: sync, a background job that copies one original's edit onto others. */
@ApiTags(ApiTag.Assets)
@Controller('fotufilm')
export class FotufilmSyncController {
  constructor(private service: FotufilmSyncService) {}

  @Post('syncs')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Start a sync',
    description:
      "Copies the ticked parts of an edit onto each target, keeping the targets' other parts, as a background job that survives the editor closing.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  startFotufilmSync(@Auth() auth: AuthDto, @Body() dto: FotufilmSyncCreateDto): Promise<FotufilmSyncResponseDto> {
    return this.service.start(auth, dto);
  }

  @Post('syncs/preview')
  @Authenticated({ permission: Permission.AssetEditGet })
  @HttpCode(HttpStatus.OK)
  @Endpoint({
    summary: 'Say what a sync would write over',
    description:
      "Counts the targets whose only edit is Lightroom's: a sync starts each from that edit and saves it as an edit of ours.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  previewFotufilmSync(
    @Auth() auth: AuthDto,
    @Body() dto: FotufilmSyncPreviewDto,
  ): Promise<FotufilmSyncPreviewResponseDto> {
    return this.service.preview(auth, dto);
  }

  @Get('syncs')
  @Authenticated({ permission: Permission.AssetEditGet })
  @Endpoint({
    summary: 'List recent syncs',
    description: 'Your syncs that are running or being undone, or ended in the last day, newest first.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  getFotufilmSyncs(@Auth() auth: AuthDto): Promise<FotufilmSyncResponseDto[]> {
    return this.service.getRecent(auth);
  }

  @Get('syncs/:id')
  @Authenticated({ permission: Permission.AssetEditGet })
  @Endpoint({
    summary: 'Get a sync',
    description: 'Its status and where each target is.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  getFotufilmSync(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<FotufilmSyncResponseDto> {
    return this.service.get(auth, id);
  }

  @Post('syncs/:id/cancel')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @HttpCode(HttpStatus.OK)
  @Endpoint({
    summary: 'Cancel a sync',
    description: 'Stops it; the originals already synced keep the sync.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  cancelFotufilmSync(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<FotufilmSyncResponseDto> {
    return this.service.cancel(auth, id);
  }

  @Post('syncs/:id/undo')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @HttpCode(HttpStatus.OK)
  @Endpoint({
    summary: 'Undo a sync',
    description: 'Restores every target as it was before the sync, in one step.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  undoFotufilmSync(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<FotufilmSyncResponseDto> {
    return this.service.undo(auth, id);
  }
}
