import { Body, Controller, Get, Header, Param, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FotufilmCameraProfileParamDto,
  FotufilmEditParamDto,
  FotufilmEditRenameDto,
  FotufilmEditSaveDto,
  FotufilmEditsResponseDto,
  FotufilmLensProfileQueryDto,
  FotufilmLightroomSeenDto,
  FotufilmOriginalResponseDto,
} from 'src/dtos/fotufilm.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated, FileResponse } from 'src/middleware/auth.guard.js';
import { FotufilmService } from 'src/services/fotufilm.service.js';
import { UUIDParamDto } from 'src/validation.js';

/** Immich fork: the editor's edits, kept in sidecars. */
@ApiTags(ApiTag.Assets)
@Controller('fotufilm')
export class FotufilmController {
  constructor(private service: FotufilmService) {}

  @Get('assets/:id/edits')
  @Authenticated({ permission: Permission.AssetEditGet })
  @Endpoint({
    summary: "Get an original's edits",
    description:
      'Every saved edit of the original, which one is current, its Lightroom edits, and whether its sidecar is unreadable.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  getFotufilmEdits(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<FotufilmEditsResponseDto> {
    return this.service.getEdits(auth, id);
  }

  @Put('assets/:id/edits')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Save an edit',
    description:
      "Writes the edit to the original's sidecar and makes it current. An edit whose id the original already has replaces it; any other adds a new edit.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  saveFotufilmEdit(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: FotufilmEditSaveDto,
  ): Promise<FotufilmEditsResponseDto> {
    return this.service.saveEdit(auth, id, dto);
  }

  @Put('assets/:id/edits/:editId/name')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Rename an edit',
    description: "Renames a saved edit in the original's sidecar.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  renameFotufilmEdit(
    @Auth() auth: AuthDto,
    @Param() { id, editId }: FotufilmEditParamDto,
    @Body() dto: FotufilmEditRenameDto,
  ): Promise<FotufilmEditsResponseDto> {
    return this.service.renameEdit(auth, id, editId, dto);
  }

  @Put('assets/:id/lightroom-seen')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Mark a Lightroom edit as seen',
    description: 'Clears its "new" mark until it changes in Lightroom again. Only the database remembers it.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  seeFotufilmLightroomEdit(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: FotufilmLightroomSeenDto,
  ): Promise<FotufilmEditsResponseDto> {
    return this.service.acknowledgeLightroom(auth, id, dto);
  }

  @Get('assets/:id/original')
  @Authenticated({ permission: Permission.AssetRead })
  @Endpoint({
    summary: 'Describe an original for the editor',
    description: "The original's as-shot white and the camera profiles available for it, from immich-render.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  getFotufilmOriginal(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<FotufilmOriginalResponseDto> {
    return this.service.getOriginal(auth, id);
  }

  @Get('assets/:id/camera-profiles/:name')
  @Authenticated({ permission: Permission.AssetRead })
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'application/octet-stream')
  @ApiProduces('application/octet-stream')
  @FileResponse()
  @Endpoint({
    summary: 'Get a camera profile',
    description:
      "One of Adobe's camera profiles for the original, as the browser engine takes it. Never cached: Adobe's files are not redistributable.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  async getFotufilmCameraProfile(
    @Auth() auth: AuthDto,
    @Param() { id, name }: FotufilmCameraProfileParamDto,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.service.getCameraProfile(auth, id, name));
  }

  @Get('assets/:id/lens-profile')
  @Authenticated({ permission: Permission.AssetRead })
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'application/octet-stream')
  @ApiProduces('application/octet-stream')
  @FileResponse()
  @Endpoint({
    summary: 'Get a lens profile',
    description:
      "One of Adobe's lens profiles from the profiles folder, by its file's name or MD5, as the browser engine takes it. Never cached: Adobe's files are not redistributable.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  async getFotufilmLensProfile(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Query() dto: FotufilmLensProfileQueryDto,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.service.getLensProfile(auth, id, dto));
  }
}
