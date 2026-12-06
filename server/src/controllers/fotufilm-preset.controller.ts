import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces, ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  FotufilmMakerLogoParamDto,
  FotufilmPresetCreateDto,
  FotufilmPresetResponseDto,
  FotufilmPresetUpdateDto,
} from 'src/dtos/fotufilm-preset.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated, FileResponse } from 'src/middleware/auth.guard.js';
import { FotufilmPresetService } from 'src/services/fotufilm-preset.service.js';
import { UUIDParamDto } from 'src/validation.js';

/** What a logo's response may do when a browser opens it as a page: nothing but show itself. */
export const LOGO_CONTENT_SECURITY_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

/** Immich fork: presets, and the film makers' logos the film browser heads its sections with. */
@ApiTags(ApiTag.Assets)
@Controller('fotufilm')
export class FotufilmPresetController {
  constructor(private service: FotufilmPresetService) {}

  @Get('presets')
  @Authenticated({ permission: Permission.AssetEditGet })
  @Endpoint({
    summary: 'List presets',
    description: 'Your presets, each with the parts it sets.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  getFotufilmPresets(@Auth() auth: AuthDto): Promise<FotufilmPresetResponseDto[]> {
    return this.service.getAll(auth);
  }

  @Post('presets')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Create a preset',
    description: 'Saves a whole edit or chosen parts of one as a preset. Without a typed name, one is generated once.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  createFotufilmPreset(
    @Auth() auth: AuthDto,
    @Body() dto: FotufilmPresetCreateDto,
  ): Promise<FotufilmPresetResponseDto> {
    return this.service.create(auth, dto);
  }

  @Put('presets/:id')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @Endpoint({
    summary: 'Update a preset',
    description: 'Renames it, saves new parts (the name stays), or makes it the default preset.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  updateFotufilmPreset(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: FotufilmPresetUpdateDto,
  ): Promise<FotufilmPresetResponseDto> {
    return this.service.update(auth, id, dto);
  }

  @Delete('presets/:id')
  @Authenticated({ permission: Permission.AssetEditCreate })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Delete a preset',
    description: 'Edits it was applied to keep their settings: applying a preset copies them.',
    history: new HistoryBuilder().added('v3.4.2'),
  })
  deleteFotufilmPreset(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<void> {
    return this.service.delete(auth, id);
  }

  @Get('maker-logos/:slug')
  @Authenticated({ permission: Permission.AssetEditGet })
  @Header('Cache-Control', 'private, max-age=86400')
  // An SVG is a document when opened by itself: sandboxed, a script in one cannot run on this origin.
  @Header('Content-Security-Policy', LOGO_CONTENT_SECURITY_POLICY)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('image/webp', 'image/png', 'image/svg+xml')
  @FileResponse()
  @Endpoint({
    summary: 'Get a film maker’s logo',
    description: "From the server's private logos folder; 404 when it has none. Logos are never shipped publicly.",
    history: new HistoryBuilder().added('v3.4.2'),
  })
  async getFotufilmMakerLogo(
    @Auth() auth: AuthDto,
    @Param() { slug }: FotufilmMakerLogoParamDto,
  ): Promise<StreamableFile> {
    const { data, contentType } = await this.service.getMakerLogo(auth, slug);
    return new StreamableFile(data, { type: contentType });
  }
}
