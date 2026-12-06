import { clientStatus, isNewer, rememberSyncParts, rememberedSyncParts } from '#lib/darkroom/sync.svelte.ts';
import { defaultSyncLeaves } from '@immich/edit-model';
import { FotufilmSyncStatus, type FotufilmSyncResponseDto } from '@immich/sdk';
import { afterEach, describe, expect, it } from 'vitest';

const sync = (status: FotufilmSyncStatus, done: number): FotufilmSyncResponseDto => ({
  id: 'sync',
  sourceId: 'source',
  status,
  parts: [],
  total: 3,
  done,
  targets: [],
  createdAt: '2026-07-04T10:00:00.000Z',
});

describe('clientStatus', () => {
  it.each([
    [FotufilmSyncStatus.Running, 0, 'running'],
    [FotufilmSyncStatus.Finished, 3, 'finished'],
    [FotufilmSyncStatus.Cancelled, 1, 'cancelled'],
    [FotufilmSyncStatus.Cancelled, 0, 'idle'],
    [FotufilmSyncStatus.Undoing, 3, 'undone'],
    [FotufilmSyncStatus.Undone, 3, 'undone'],
  ] as const)('%s with %i done shows as %s', (status, done, expected) => {
    expect(clientStatus(sync(status, done))).toBe(expected);
  });

  it('is idle with no sync', () => {
    expect(clientStatus(null)).toBe('idle');
  });
});

describe('isNewer', () => {
  it('takes more done, or a later stage, and never goes back', () => {
    expect(isNewer(sync(FotufilmSyncStatus.Running, 1), sync(FotufilmSyncStatus.Running, 2))).toBe(true);
    expect(isNewer(sync(FotufilmSyncStatus.Running, 2), sync(FotufilmSyncStatus.Running, 1))).toBe(false);
    expect(isNewer(sync(FotufilmSyncStatus.Running, 2), sync(FotufilmSyncStatus.Finished, 3))).toBe(true);
    expect(isNewer(sync(FotufilmSyncStatus.Finished, 3), sync(FotufilmSyncStatus.Running, 3))).toBe(false);
    expect(isNewer(sync(FotufilmSyncStatus.Undoing, 3), sync(FotufilmSyncStatus.Finished, 3))).toBe(false);
  });
});

describe('remembered parts', () => {
  const key = 'darkroom-sync-parts:user-1';
  afterEach(() => localStorage.removeItem(key));

  it('are the defaults until a sync is started, then what was ticked, for that user only', () => {
    expect(rememberedSyncParts('user-1')).toEqual(defaultSyncLeaves());
    rememberSyncParts('user-1', ['crop', 'light']);
    expect(rememberedSyncParts('user-1')).toEqual(['crop', 'light']);
    expect(rememberedSyncParts('user-2')).toEqual(defaultSyncLeaves());
  });

  it('drop parts the checklist no longer has, and fall back to the defaults when unreadable', () => {
    localStorage.setItem(key, JSON.stringify(['light', 'sharpening']));
    expect(rememberedSyncParts('user-1')).toEqual(['light']);
    localStorage.setItem(key, '{not json');
    expect(rememberedSyncParts('user-1')).toEqual(defaultSyncLeaves());
  });
});
