import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import type { FotufilmSyncCreateDto, FotufilmSyncResponseDto } from 'src/dtos/fotufilm-sync.dto.js';
import { BaseService } from 'src/services/base.service.js';

/** Immich fork: sync jobs, which save each target as a sync save and render it through the seam. */
@Injectable()
export class FotufilmSyncService extends BaseService {
  start(_auth: AuthDto, _dto: FotufilmSyncCreateDto): Promise<FotufilmSyncResponseDto> {
    throw new NotImplementedException();
  }

  getRecent(_auth: AuthDto): Promise<FotufilmSyncResponseDto[]> {
    throw new NotImplementedException();
  }

  get(_auth: AuthDto, _id: string): Promise<FotufilmSyncResponseDto> {
    throw new NotImplementedException();
  }

  cancel(_auth: AuthDto, _id: string): Promise<FotufilmSyncResponseDto> {
    throw new NotImplementedException();
  }

  undo(_auth: AuthDto, _id: string): Promise<FotufilmSyncResponseDto> {
    throw new NotImplementedException();
  }
}
