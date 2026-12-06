import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import type {
  FotufilmPresetCreateDto,
  FotufilmPresetResponseDto,
  FotufilmPresetUpdateDto,
} from 'src/dtos/fotufilm-preset.dto.js';
import { BaseService } from 'src/services/base.service.js';

/** Immich fork: presets, per user, in the fork's own table; applying one copies its settings. */
@Injectable()
export class FotufilmPresetService extends BaseService {
  getAll(_auth: AuthDto): Promise<FotufilmPresetResponseDto[]> {
    throw new NotImplementedException();
  }

  create(_auth: AuthDto, _dto: FotufilmPresetCreateDto): Promise<FotufilmPresetResponseDto> {
    throw new NotImplementedException();
  }

  update(_auth: AuthDto, _id: string, _dto: FotufilmPresetUpdateDto): Promise<FotufilmPresetResponseDto> {
    throw new NotImplementedException();
  }

  delete(_auth: AuthDto, _id: string): Promise<void> {
    throw new NotImplementedException();
  }

  getMakerLogo(_auth: AuthDto, _slug: string): Promise<{ data: Buffer; contentType: string }> {
    throw new NotImplementedException();
  }
}
