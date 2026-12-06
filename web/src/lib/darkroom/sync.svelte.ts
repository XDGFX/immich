// Immich fork: the darkroom's view of a sync, the server job that copies the open photo's edit onto
// the selected frames. It follows the job by its websocket events, and says when the sync ended in a
// way that earns a history entry and an Undo toast.
import { executeMutation, queryClient } from '#lib/queries/client.ts';
import {
  cancelFotufilmSyncMutation,
  getFotufilmSyncQuery,
  getFotufilmSyncsQuery,
  startFotufilmSyncMutation,
  undoFotufilmSyncMutation,
} from '#lib/queries/fotufilm-sync.query.ts';
import { defaultSyncLeaves, isSyncLeaf, type SyncLeaf } from '@immich/edit-model';
import {
  FotufilmSyncStatus,
  type FotufilmSyncCreateDto,
  type FotufilmSyncResponseDto,
  type FotufilmSyncTargetState,
} from '@immich/sdk';

/** What the darkroom shows of a sync. A cancel before any photo was synced is as if none ran. */
export type ClientSyncStatus = 'idle' | 'running' | 'finished' | 'cancelled' | 'undone';

export const clientStatus = (sync: Pick<FotufilmSyncResponseDto, 'status' | 'done'> | null): ClientSyncStatus => {
  switch (sync?.status) {
    case undefined: {
      return 'idle';
    }
    case FotufilmSyncStatus.Running: {
      return 'running';
    }
    case FotufilmSyncStatus.Finished: {
      return 'finished';
    }
    case FotufilmSyncStatus.Cancelled: {
      return sync.done > 0 ? 'cancelled' : 'idle';
    }
    case FotufilmSyncStatus.Undoing:
    case FotufilmSyncStatus.Undone: {
      return 'undone';
    }
  }
};

/** How far along a sync's life a status is: an event never takes a sync back. */
const STAGE: Record<FotufilmSyncStatus, number> = {
  [FotufilmSyncStatus.Running]: 0,
  [FotufilmSyncStatus.Finished]: 1,
  [FotufilmSyncStatus.Cancelled]: 1,
  [FotufilmSyncStatus.Undoing]: 2,
  [FotufilmSyncStatus.Undone]: 3,
};

/** Whether `next` is news about `current`: a later stage, or more done at the same stage. */
export const isNewer = (current: FotufilmSyncResponseDto, next: FotufilmSyncResponseDto) => {
  const stage = STAGE[next.status] - STAGE[current.status];
  return stage > 0 || (stage === 0 && next.done >= current.done);
};

const partsKey = (userId: string) => `darkroom-sync-parts:${userId}`;

/** The parts ticked when the last sync was started, or the defaults before any. */
export const rememberedSyncParts = (userId: string): SyncLeaf[] => {
  try {
    const stored = JSON.parse(localStorage.getItem(partsKey(userId)) ?? 'null') as unknown;
    if (Array.isArray(stored)) {
      return stored.filter((leaf): leaf is SyncLeaf => typeof leaf === 'string' && isSyncLeaf(leaf));
    }
  } catch {
    // Unreadable or blocked storage: the defaults.
  }
  return defaultSyncLeaves();
};

export const rememberSyncParts = (userId: string, leaves: readonly SyncLeaf[]) => {
  try {
    localStorage.setItem(partsKey(userId), JSON.stringify(leaves));
  } catch {
    // Not remembered: the next dialog starts from the defaults.
  }
};

export type SyncEvents = {
  /** A sync started here finished, or was cancelled after some photos were synced. */
  onend: (sync: FotufilmSyncResponseDto, body: FotufilmSyncCreateDto) => void;
  /** A sync reached an end or was undone: the frames' thumbnails and edits have changed. */
  onsettle: (sync: FotufilmSyncResponseDto) => void;
};

export class SyncJob {
  current = $state.raw<FotufilmSyncResponseDto | null>(null);
  #dismissed = $state(false);
  readonly status = $derived<ClientSyncStatus>(this.#dismissed ? 'idle' : clientStatus(this.current));
  // The maps and sets below are not state: the first is made anew each time and never changed, the
  // rest are this job's own bookkeeping, which nothing on screen reads.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  /** Each target's state while a sync is shown. */
  readonly progress = $derived<ReadonlyMap<string, FotufilmSyncTargetState>>(
    this.status === 'idle' || this.status === 'undone'
      ? new Map()
      : new Map(this.current!.targets.map((target) => [target.assetId, target.state])),
  );

  /** What each sync started here was started with, so a redo can start it again. */
  readonly #bodies = new Map<string, FotufilmSyncCreateDto>();
  /** Syncs started by a redo: their history entry already exists. */
  readonly #quiet = new Set<string>();
  readonly #ended = new Set<string>();
  readonly #settled = new Set<string>();
  /* eslint-enable svelte/prefer-svelte-reactivity */

  constructor(private readonly events: SyncEvents) {}

  /** Starts a sync and follows it. A `quiet` sync (a redo) makes no history entry of its own. */
  async start(body: FotufilmSyncCreateDto, { quiet = false } = {}) {
    let started: FotufilmSyncResponseDto | undefined;
    await executeMutation(startFotufilmSyncMutation, [{ fotufilmSyncCreateDto: body }], {
      onSuccess: (sync) => void (started = sync),
    });
    if (!started) {
      return;
    }
    this.#bodies.set(started.id, body);
    if (quiet) {
      this.#quiet.add(started.id);
    }
    this.#follow(started);
    // Events sent before this page knew the sync's id are not lost: ask once.
    const latest = await queryClient.fetchQuery(getFotufilmSyncQuery(started.id)).catch(() => null);
    if (latest) {
      this.update(latest);
    }
    return started;
  }

  /** Picks up a sync of this shoot still running from an earlier visit. It has no history entry here. */
  async resume(shoot: ReadonlySet<string>) {
    const syncs = await queryClient.fetchQuery(getFotufilmSyncsQuery()).catch(() => []);
    const running = syncs.find(
      (sync) =>
        shoot.has(sync.sourceId) &&
        (sync.status === FotufilmSyncStatus.Running || sync.status === FotufilmSyncStatus.Undoing),
    );
    if (running && !this.current) {
      this.#quiet.add(running.id);
      this.#follow(running);
    }
  }

  /** A sync's news, from an event or a request; news of any other sync than the one shown is ignored. */
  update(sync: FotufilmSyncResponseDto) {
    if (this.current?.id !== sync.id || !isNewer(this.current, sync)) {
      return;
    }
    this.current = sync;
    this.#report(sync);
  }

  async cancel() {
    const sync = this.current;
    if (sync?.status !== FotufilmSyncStatus.Running) {
      return;
    }
    await executeMutation(cancelFotufilmSyncMutation, [{ id: sync.id }], { onSuccess: (next) => this.update(next) });
  }

  /** Undoes a sync in one step. True when the server took the undo. */
  async undo(id: string) {
    let undone = false;
    await executeMutation(undoFotufilmSyncMutation, [{ id }], {
      onSuccess: (next) => {
        undone = true;
        if (next.id === this.current?.id) {
          this.update(next);
        } else if (next.status === FotufilmSyncStatus.Undone) {
          this.events.onsettle(next);
        }
      },
    });
    return undone;
  }

  dismiss() {
    if (this.status !== 'running') {
      this.#dismissed = true;
    }
  }

  #follow(sync: FotufilmSyncResponseDto) {
    this.current = sync;
    this.#dismissed = false;
    this.#report(sync);
  }

  #report(sync: FotufilmSyncResponseDto) {
    const status = clientStatus(sync);
    const body = this.#bodies.get(sync.id);
    if ((status === 'finished' || status === 'cancelled') && !this.#ended.has(sync.id)) {
      this.#ended.add(sync.id);
      if (body && !this.#quiet.has(sync.id)) {
        this.events.onend(sync, body);
      }
    }
    const settled = status === 'running' ? null : `${sync.id}:${status}`;
    if (settled && sync.status !== FotufilmSyncStatus.Undoing && !this.#settled.has(settled)) {
      this.#settled.add(settled);
      this.events.onsettle(sync);
    }
  }
}
