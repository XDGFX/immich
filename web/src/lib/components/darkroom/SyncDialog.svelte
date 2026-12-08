<script lang="ts">
  // Immich fork: Sync… (⇧⌘S). Which parts of the open photo's edit go to the selected frames, as a
  // checklist by part with the film split into its fields.
  import { SYNC_LEAVES, SYNC_TREE, type SyncLeaf, type SyncNode } from '@immich/edit-model';
  import { t, type Translations } from 'svelte-i18n';
  import { SvelteSet } from 'svelte/reactivity';

  let {
    file,
    targets,
    edited,
    lightroomOnly,
    initial,
    onconfirm,
    oncancel,
  }: {
    /** The open photo, whose edit is copied. */
    file: string;
    targets: number;
    /** How many of the targets already have edits. */
    edited: number;
    /** How many of the targets have no edit of ours and a Lightroom edit, which the sync saves as one of ours. */
    lightroomOnly: number;
    initial: readonly SyncLeaf[];
    onconfirm: (leaves: SyncLeaf[]) => void;
    oncancel: () => void;
  } = $props();

  const NODE_LABELS: Record<SyncNode['key'], Translations> = {
    film: 'darkroom_panel_film',
    cameraProfile: 'darkroom_camera_profile',
    lens: 'darkroom_panel_lens',
    light: 'darkroom_panel_light',
    colour: 'darkroom_panel_colour',
    detail: 'darkroom_panel_detail',
    grade: 'darkroom_panel_grade',
    grain: 'darkroom_panel_grain',
    effects: 'darkroom_panel_effects',
    masks: 'darkroom_sync_part_masks',
    crop: 'darkroom_sync_part_crop',
  };
  const LEAF_LABELS: Partial<Record<SyncLeaf, Translations>> = {
    'film.stock': 'darkroom_film_stock',
    'film.strength': 'darkroom_control_strength',
    'film.development': 'darkroom_group_development',
    'film.grain': 'darkroom_control_grain',
    'film.halation': 'darkroom_control_halation',
  };

  // svelte-ignore state_referenced_locally
  const ticked = new SvelteSet<SyncLeaf>(initial);

  const nodeState = (node: SyncNode) => {
    const on = node.leaves.filter((leaf) => ticked.has(leaf)).length;
    return on === node.leaves.length ? 'all' : on === 0 ? 'none' : 'some';
  };

  const setLeaves = (leaves: readonly SyncLeaf[], value: boolean) => {
    for (const leaf of leaves) {
      if (value) {
        ticked.add(leaf);
      } else {
        ticked.delete(leaf);
      }
    }
  };

  /** In the checklist's order, so the request and what is remembered read the same each time. */
  const confirm = () => onconfirm(SYNC_LEAVES.filter((leaf) => ticked.has(leaf)));
</script>

<div class="scrim" role="presentation" onclick={oncancel}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-label={$t('darkroom_sync_dialog_title')}
    data-testid="darkroom-sync-dialog"
    tabindex="-1"
    onclick={(event) => event.stopPropagation()}
    onkeydown={(event) => event.stopPropagation()}
  >
    <h2>{$t('darkroom_sync_dialog_title')}</h2>
    <p class="intro">{$t('darkroom_sync_intro', { values: { file, count: targets } })}</p>
    <div class="all">
      <button type="button" onclick={() => setLeaves(SYNC_LEAVES, true)}>{$t('darkroom_sync_check_all')}</button>
      <button type="button" onclick={() => setLeaves(SYNC_LEAVES, false)}>{$t('darkroom_sync_check_none')}</button>
    </div>
    <ul>
      {#each SYNC_TREE as node (node.key)}
        {const split = node.leaves.length > 1}
        <li>
          <label>
            <input
              type="checkbox"
              data-node={node.key}
              checked={nodeState(node) === 'all'}
              {@attach (box: HTMLInputElement) => {
                box.indeterminate = nodeState(node) === 'some';
              }}
              onchange={(event) => setLeaves(node.leaves, event.currentTarget.checked)}
            />
            {$t(NODE_LABELS[node.key])}
          </label>
          {#if split}
            <ul class="leaves">
              {#each node.leaves as leaf (leaf)}
                <li>
                  <label>
                    <input
                      type="checkbox"
                      data-leaf={leaf}
                      checked={ticked.has(leaf)}
                      onchange={(event) => setLeaves([leaf], event.currentTarget.checked)}
                    />
                    {$t(LEAF_LABELS[leaf]!)}
                  </label>
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
    <p class="edited" data-testid="darkroom-sync-edited" data-edited={edited}>
      {$t('darkroom_sync_edited', { values: { count: edited } })}
    </p>
    {#if lightroomOnly > 0}
      <p class="edited" data-testid="darkroom-sync-lightroom" data-count={lightroomOnly}>
        {$t('darkroom_sync_lightroom_only', { values: { count: lightroomOnly } })}
      </p>
    {/if}
    <div class="buttons">
      <button type="button" class="cancel" onclick={oncancel}>{$t('darkroom_sync_cancel')}</button>
      <button type="button" class="go" disabled={ticked.size === 0} onclick={confirm}
        >{$t('darkroom_sync_confirm', { values: { count: targets } })}</button
      >
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.6);
  }
  .dialog {
    width: min(420px, calc(100vw - 32px));
    max-height: calc(100vh - 80px);
    overflow-y: auto;
    padding: var(--pad);
    background: var(--raised);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.6);
  }
  h2 {
    margin: 0 0 6px;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .intro {
    margin: 0 0 14px;
    color: var(--muted);
    font-size: 13px;
  }
  .all {
    display: flex;
    gap: 14px;
    margin-bottom: 6px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .all button:hover {
    color: var(--ink);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .leaves {
    display: grid;
    grid-template-columns: 1fr 1fr;
    padding-left: 24px;
    color: var(--muted);
    font-size: 13px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 0;
    cursor: pointer;
  }
  input {
    accent-color: var(--accent);
  }
  .edited {
    margin: 14px 0 0;
    padding-left: 8px;
    box-shadow: inset 2px 0 var(--accent);
    font-size: 13px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 18px;
  }
  .cancel {
    color: var(--muted) !important;
  }
  .cancel:hover {
    color: var(--ink) !important;
  }
  .go {
    padding: 5px 18px;
    border-radius: var(--r-md);
    background: var(--ink);
    color: var(--bg) !important;
    font-weight: 500;
  }
  .go:disabled {
    opacity: 0.5;
  }
</style>
