import { nameForSave, onlyPresetParts, presetDescription, seededRandom } from '@immich/edit-model';
import { Injectable, NotFoundException } from '@nestjs/common';
import { join, sep } from 'node:path';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import type {
  FotufilmPresetCreateDto,
  FotufilmPresetResponseDto,
  FotufilmPresetUpdateDto,
} from 'src/dtos/fotufilm-preset.dto.js';
import type { FotufilmPreset, PresetValues } from 'src/repositories/fotufilm-preset.repository.js';
import { BaseService } from 'src/services/base.service.js';

/** The logo files a maker may have, in the order they are looked for. */
const LOGO_TYPES = [
  { extension: '.webp', contentType: 'image/webp' },
  { extension: '.png', contentType: 'image/png' },
  { extension: '.svg', contentType: 'image/svg+xml' },
];

/** The private folder of film makers' logos; unset, there are none. */
const logosFolder = () => process.env.IMMICH_FOTUFILM_LOGOS || null;

const toResponse = (preset: FotufilmPreset): FotufilmPresetResponseDto => ({
  id: preset.id,
  name: preset.name,
  nameTyped: preset.nameTyped,
  description: preset.description,
  isDefault: preset.isDefault,
  parts: preset.parts,
  createdAt: new Date(preset.createdAt).toISOString(),
  updatedAt: new Date(preset.updatedAt).toISOString(),
});

/** Immich fork: presets, per user, in the fork's own table; applying one copies its settings. */
@Injectable()
export class FotufilmPresetService extends BaseService {
  async getAll(auth: AuthDto): Promise<FotufilmPresetResponseDto[]> {
    const presets = await this.fotufilmPresetRepository.getAll(auth.user.id);
    return presets.map((preset) => toResponse(preset));
  }

  async create(auth: AuthDto, dto: FotufilmPresetCreateDto): Promise<FotufilmPresetResponseDto> {
    const ownerId = auth.user.id;
    // A preset is of no photograph: a crop or masks sent with it are not kept.
    const parts = onlyPresetParts(dto.parts);
    const { name, nameTyped } = nameForSave({
      typed: dto.name,
      parts,
      taken: await this.fotufilmPresetRepository.getNames(ownerId),
      random: seededRandom(this.cryptoRepository.randomUUID()),
    });
    const preset = await this.fotufilmPresetRepository.create(ownerId, {
      name,
      nameTyped,
      description: presetDescription(parts),
      parts,
      isDefault: dto.isDefault ?? false,
    });
    return toResponse(preset);
  }

  async update(auth: AuthDto, id: string, dto: FotufilmPresetUpdateDto): Promise<FotufilmPresetResponseDto> {
    const ownerId = auth.user.id;
    const existing = await this.fotufilmPresetRepository.get(ownerId, id);
    if (!existing) {
      throw new NotFoundException('Preset not found');
    }
    // New parts never rename a preset; only a typed name does.
    const parts = dto.parts ? onlyPresetParts(dto.parts) : existing.parts;
    const values: Partial<PresetValues> = { parts, description: presetDescription(parts) };
    if (dto.name !== undefined) {
      Object.assign(values, { name: dto.name, nameTyped: true });
    }
    if (dto.isDefault !== undefined) {
      values.isDefault = dto.isDefault;
    }
    const preset = await this.fotufilmPresetRepository.update(ownerId, id, values);
    if (!preset) {
      throw new NotFoundException('Preset not found');
    }
    return toResponse(preset);
  }

  async delete(auth: AuthDto, id: string): Promise<void> {
    if (!(await this.fotufilmPresetRepository.delete(auth.user.id, id))) {
      throw new NotFoundException('Preset not found');
    }
  }

  async getMakerLogo(_auth: AuthDto, slug: string): Promise<{ data: Buffer; contentType: string }> {
    const folder = logosFolder();
    if (folder) {
      const realFolder = await this.storageRepository.realpath(folder).catch(() => null);
      for (const { extension, contentType } of realFolder ? LOGO_TYPES : []) {
        const path = await this.storageRepository.realpath(join(folder, slug + extension)).catch(() => null);
        const stats = path?.startsWith(realFolder + sep) ? await this.storageRepository.stat(path) : undefined;
        if (path && stats?.isFile()) {
          return { data: await this.storageRepository.readFile(path), contentType };
        }
      }
    }
    throw new NotFoundException('No logo for this maker');
  }
}
