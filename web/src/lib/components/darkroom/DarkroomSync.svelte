<script lang="ts">
  // Immich fork: syncing the open photo's edit onto the selected frames. Holds the sync being shown,
  // its dialog, status line and Undo toast, and makes the finished sync one history entry.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { syncTargets, type FilmstripSelection } from '#lib/darkroom/filmstrip-selection.ts';
  import { SyncJob, rememberSyncParts, rememberedSyncParts } from '#lib/darkroom/sync.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { previewFotufilmSyncQuery } from '#lib/queries/fotufilm-sync.query.ts';
  import { websocketEvents } from '#lib/stores/websocket.ts';
  import type { SyncLeaf } from '@immich/edit-model';
  import type { AssetResponseDto, FotufilmEdit } from '@immich/sdk';
  import { onMount } from 'svelte';
  import SyncDialog from './SyncDialog.svelte';
  import SyncStatus from './SyncStatus.svelte';

  let {
    darkroom,
    asset,
    frames,
    selection,
    dialogOpen = $bindable(false),
    onsettle,
  }: {
    darkroom: Darkroom | undefined;
    /** The open photo: the source. */
    asset: AssetResponseDto;
    frames: AssetResponseDto[];
    selection: FilmstripSelection;
    dialogOpen?: boolean;
    /** The synced frames changed on the server. */
    onsettle: () => void;
  } = $props();

  /** The sync the Undo toast reverses, and its history entry. */
  let undoable = $state.raw<{ entry: { id: string }; key: string; room: Darkroom } | null>(null);

  export const job = new SyncJob({
    onend: (sync, body) => {
      const room = darkroom;
      if (!room) {
        return;
      }
      // A redo starts the same sync again under a new id; the entry follows it.
      const entry = { id: sync.id };
      const key = sync.id;
      room.recordSync(
        key,
        { key: 'darkroom_sync_step', values: { count: sync.done } },
        async () => void (await job.undo(entry.id)),
        async () => {
          const again = await job.start(body, { quiet: true });
          if (again) {
            entry.id = again.id;
          }
        },
      );
      undoable = { entry, key, room };
    },
    onsettle: () => onsettle(),
  });

  const userId = () => authManager.user.id;

  const targets = $derived(
    syncTargets(
      selection,
      frames.map((frame) => frame.id),
      asset.id,
    ),
  );
  const edited = $derived(frames.filter((frame) => targets.includes(frame.id) && frame.isEdited).length);

  /** The targets with no edit of ours and a Lightroom edit, which only the server can count. */
  let lightroomOnly = $state(0);
  $effect(() => {
    lightroomOnly = 0;
    // Asked each time the dialog opens: a photo may have been edited in Lightroom since.
    const unedited = frames.filter((frame) => targets.includes(frame.id) && !frame.isEdited).map((frame) => frame.id);
    if (!dialogOpen || unedited.length === 0) {
      return;
    }
    let current = true;
    queryClient
      .fetchQuery(previewFotufilmSyncQuery(unedited))
      .then((preview) => current && (lightroomOnly = preview.lightroomOnly))
      // The dialog then says nothing of Lightroom edits; the sync itself is unchanged.
      .catch(() => {});
    return () => {
      current = false;
    };
  });

  export const canSync = () => !!darkroom && targets.length > 0 && job.status !== 'running';

  export const openDialog = () => {
    if (canSync()) {
      dialogOpen = true;
    }
  };

  const start = (leaves: SyncLeaf[]) => {
    const room = darkroom;
    dialogOpen = false;
    if (!room) {
      return;
    }
    rememberSyncParts(userId(), leaves);
    undoable = null;
    void job.start({
      sourceId: asset.id,
      edit: $state.snapshot(room.edit) as unknown as FotufilmEdit,
      assetIds: targets,
      parts: leaves as never,
    });
  };

  const undo = async () => {
    const target = undoable;
    if (!target) {
      return;
    }
    if (await job.undo(target.entry.id)) {
      target.room.forgetSync(target.key);
      undoable = null;
    }
  };

  onMount(() => websocketEvents.on('on_fotufilm_sync', (sync) => job.update(sync)));

  // A sync of this shoot left running by an earlier visit is shown once the shoot is known.
  let resumed = false;
  $effect(() => {
    if (resumed || frames.length === 0) {
      return;
    }
    resumed = true;
    void job.resume(new Set(frames.map((frame) => frame.id)));
  });
</script>

<SyncStatus
  status={job.status}
  done={job.current?.done ?? 0}
  total={job.current?.total ?? 0}
  oncancel={() => void job.cancel()}
  onundo={undoable && undoable.entry.id === job.current?.id ? () => void undo() : undefined}
  ondismiss={() => {
    job.dismiss();
    undoable = null;
  }}
/>

{#if dialogOpen}
  <SyncDialog
    file={asset.originalFileName}
    targets={targets.length}
    {edited}
    {lightroomOnly}
    initial={rememberedSyncParts(userId())}
    onconfirm={start}
    oncancel={() => (dialogOpen = false)}
  />
{/if}
