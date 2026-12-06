import { Body, Controller, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { FotufilmEditorPresenceDto, FotufilmRenderedCopiesDto } from 'src/dtos/fotufilm.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { FotufilmCopyService } from 'src/services/fotufilm-copy.service.js';
import { UUIDParamDto } from 'src/validation.js';

/** Immich fork: rendered copies, written beside their originals once an edit settles. */
@ApiTags(ApiTag.Assets)
@Controller('fotufilm')
export class FotufilmCopyController {
  constructor(private service: FotufilmCopyService) {}

  @Put('assets/:id/editor-presence')
  @Authenticated({ permission: Permission.AssetEditGet })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Say an editor has an original open',
    description:
      "The editor's heartbeat. While it keeps coming, no rendered copy is written for this original or any other the same session has had open, until an hour after the last save.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  markFotufilmEditorPresent(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: FotufilmEditorPresenceDto,
  ): Promise<void> {
    return this.service.markEditorPresent(auth, id, dto);
  }

  @Post('rendered-copies')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Write rendered copies',
    description:
      'Starts a job that writes the rendered copy of every original of yours in a folder or date range, including originals with only a Lightroom edit.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  writeFotufilmRenderedCopies(@Auth() auth: AuthDto, @Body() dto: FotufilmRenderedCopiesDto): Promise<void> {
    return this.service.startRenderedCopies(auth, dto);
  }
}
