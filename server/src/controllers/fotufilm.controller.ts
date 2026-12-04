import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { FotufilmEditSaveDto, FotufilmEditsResponseDto } from 'src/dtos/fotufilm.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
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
    description: 'Every saved edit of the original, which one is current, and whether its sidecar is unreadable.',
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
}
