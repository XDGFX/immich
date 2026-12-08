<script lang="ts">
  // Immich fork: the edit's name in the top bar, which opens the versions: Camera original, the
  // Lightroom edits (marked new when Lightroom changed one since it was seen) and every saved edit.
  // Picking one loads it; only Save makes it current. Any saved edit can be renamed here.
  import type { VersionEntry } from '#lib/darkroom/versions.ts';
  import { mdiChevronRight, mdiPencilOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let {
    entries,
    loaded,
    onpick,
    onrename,
    open = $bindable(false),
    unsaved = false,
  }: {
    entries: VersionEntry[];
    loaded: VersionEntry;
    onpick: (entry: VersionEntry) => void;
    onrename: (editId: string, name: string) => Promise<void>;
    /** The edit on show has changes not yet saved: said beside its name. */
    unsaved?: boolean;
    /** Esc closes it before it closes the editor (Darkroom.svelte). */
    open?: boolean;
  } = $props();

  let renaming = $state<string>();
  let draft = $state('');

  const lightroomCount = $derived(entries.filter((entry) => entry.kind === 'lightroom').length);
  const anyNew = $derived(entries.some((entry) => entry.kind === 'lightroom' && entry.changed));
  const current = $derived(entries.find((entry) => entry.kind === 'saved' && entry.current));

  const nameOf = (entry: VersionEntry) => {
    switch (entry.kind) {
      case 'original': {
        return $t('darkroom_version_original');
      }
      case 'lightroom': {
        return lightroomCount > 1
          ? $t('darkroom_version_lightroom_from', { values: { source: entry.source } })
          : $t('darkroom_version_lightroom');
      }
      case 'saved': {
        return entry.edit.name;
      }
    }
  };

  const pick = (entry: VersionEntry) => {
    open = false;
    onpick(entry);
  };

  const startRename = (entry: VersionEntry & { kind: 'saved' }) => {
    renaming = entry.edit.id;
    draft = entry.edit.name;
  };

  const finishRename = async (editId: string) => {
    const name = draft.trim();
    renaming = undefined;
    if (name) {
      await onrename(editId, name);
    }
  };
</script>

<div class="wrap">
  <button
    type="button"
    class="name"
    aria-haspopup="menu"
    aria-expanded={open}
    data-testid="darkroom-versions"
    data-loaded={loaded.key}
    onclick={() => (open = !open)}
  >
    <span>{nameOf(loaded)}</span>
    {#if unsaved}<span class="unsaved" data-testid="darkroom-unsaved">{$t('darkroom_unsaved_mark')}</span>{/if}
    {#if anyNew}<span class="new-dot" data-testid="darkroom-versions-new"></span>{/if}
    <span class="chev" class:open><DarkroomIcon path={mdiChevronRight} size={12} /></span>
  </button>
  {#if open}
    <button type="button" class="scrim" aria-label={$t('darkroom_close')} onclick={() => (open = false)}></button>
    <div class="menu" role="menu" aria-label={$t('darkroom_versions')}>
      {#each entries as entry, index (entry.key)}
        {#if entry.kind === 'saved' && entries[index - 1]?.kind !== 'saved'}
          <p class="head">{$t('darkroom_version_saved')}</p>
        {/if}
        <div class="row">
          {#if entry.kind === 'saved' && renaming === entry.edit.id}
            <!-- The editor takes every key at the window, so Enter submits the form rather than reaching a key handler. -->
            <form
              class="rename"
              onsubmit={(event) => {
                event.preventDefault();
                void finishRename(entry.edit.id);
              }}
            >
              <!-- svelte-ignore a11y_autofocus -->
              <input aria-label={$t('darkroom_version_name')} bind:value={draft} autofocus />
            </form>
          {:else}
            <button
              type="button"
              class="item"
              class:on={entry.key === loaded.key}
              role="menuitemradio"
              aria-checked={entry.key === loaded.key}
              data-entry={entry.key}
              data-kind={entry.kind}
              data-current={entry.kind === 'saved' && entry.current}
              onclick={() => pick(entry)}
            >
              <span class="tick"></span>
              <span class="label">{nameOf(entry)}</span>
              {#if entry.kind === 'lightroom' && entry.changed}
                <span class="new" data-testid="darkroom-version-new">{$t('darkroom_version_new')}</span>
              {/if}
              {#if entry.kind === 'saved'}
                <span class="meta">
                  {#if entry.current}{$t('darkroom_version_current')} ·
                  {/if}{$t('darkroom_version_process', {
                    values: { version: entry.edit.processVersion },
                  })}
                </span>
              {/if}
            </button>
            {#if entry.kind === 'saved'}
              <button
                type="button"
                class="pencil"
                aria-label={$t('darkroom_version_rename')}
                data-rename={entry.edit.id}
                onclick={() => startRename(entry)}><DarkroomIcon path={mdiPencilOutline} size={14} /></button
              >
            {/if}
          {/if}
        </div>
      {/each}
      {#if current && loaded.key !== current.key}
        <p class="note" data-testid="darkroom-versions-note">
          {$t('darkroom_version_showing', { values: { name: nameOf(loaded) } })}
        </p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    color: var(--muted);
  }
  .name:hover {
    color: var(--ink);
    background: var(--raised);
  }
  .chev {
    display: grid;
    transform: rotate(90deg);
    transition: transform var(--t-fade) var(--ease-out);
  }
  .chev.open {
    transform: rotate(-90deg);
  }
  .new-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .unsaved {
    color: var(--muted);
    font-size: 12px;
    font-style: italic;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 10;
    cursor: default;
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 11;
    width: 300px;
    padding: 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    background: #0b0b0b;
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.6);
    animation: drop var(--t-fold) var(--ease-out);
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  .head {
    margin: 8px 8px 4px;
    color: var(--muted);
    font-size: 12px;
  }
  .row {
    display: flex;
    align-items: center;
  }
  .item {
    display: grid;
    flex: 1;
    grid-template-areas: 'tick nm new' '. meta meta';
    grid-template-columns: 14px 1fr auto;
    align-items: center;
    padding: 7px 8px;
    border-radius: var(--r-md);
    text-align: left;
  }
  .item:hover {
    background: var(--raised);
  }
  .tick {
    grid-area: tick;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .item.on .tick {
    background: var(--accent);
    box-shadow: none;
  }
  .label {
    grid-area: nm;
  }
  .new {
    grid-area: new;
    padding: 0 6px;
    border-radius: var(--r-xs);
    color: var(--accent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 50%, transparent);
    font-size: 11px;
  }
  .meta {
    grid-area: meta;
    color: var(--muted);
    font-size: 12px;
  }
  .pencil {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: var(--r-sm);
    color: var(--muted);
  }
  .pencil:hover {
    color: var(--ink);
  }
  .rename {
    flex: 1;
  }
  .rename input {
    width: 100%;
    margin: 3px 4px;
    padding: 5px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .note {
    margin: 6px 8px 4px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    color: var(--muted);
    font-size: 12px;
  }
</style>
