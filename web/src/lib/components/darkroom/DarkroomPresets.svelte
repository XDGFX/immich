<script lang="ts">
  // Immich fork: the presets panel. Each preset as a thumbnail of this photo with it applied, grouped
  // by the film's kind with partial presets last; the default preset marked in the accent. Hovering
  // previews a preset on the photo, a click copies it into the edit as one step, and each has a menu
  // to make it the default, rename or delete it. "Save preset…" makes one from this edit.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { presetSections, presetStep, withPreset } from '#lib/darkroom/presets.ts';
  import { executeMutation } from '#lib/queries/client.ts';
  import {
    deleteFotufilmPresetMutation,
    getFotufilmPresetsQuery,
    updateFotufilmPresetMutation,
  } from '#lib/queries/fotufilm-preset.query.ts';
  import { selectKey } from '#lib/utils/i18n.ts';
  import type { Edit, OriginalLens } from '@immich/edit-model';
  import type { FotufilmPresetResponseDto } from '@immich/sdk';
  import { mdiDotsHorizontal } from '@mdi/js';
  import { createQuery } from '@tanstack/svelte-query';
  import { onDestroy } from 'svelte';
  import { t } from 'svelte-i18n';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import DarkroomThumb from './DarkroomThumb.svelte';
  import SavePresetDialog from './SavePresetDialog.svelte';

  let {
    darkroom,
    assetId,
    cameraProfiles,
    lens,
    open = $bindable(false),
  }: {
    darkroom: Darkroom;
    assetId: string;
    /** The camera profiles the original can be rendered with; null while unknown. */
    cameraProfiles: readonly string[] | null;
    /** What immich-render says of the original's lens; null while unknown. */
    lens: OriginalLens | null;
    /** A menu or the save dialog is open; Esc closes it before anything else (Darkroom.svelte). */
    open?: boolean;
  } = $props();

  type Preset = FotufilmPresetResponseDto;

  const query = createQuery(() => getFotufilmPresetsQuery());
  const presets = $derived(query.data ?? []);
  const sections = $derived(presetSections(presets));
  /** The edit the thumbnails start from; each copies its preset in. */
  const base = $derived($state.snapshot(darkroom.edit) as Edit);

  let menuFor = $state<string>();
  let confirmDelete = $state(false);
  let renaming = $state<string>();
  let draft = $state('');
  let saveOpen = $state(false);

  $effect(() => {
    if (!open) {
      menuFor = undefined;
      saveOpen = false;
      renaming = undefined;
    }
  });
  $effect(() => {
    open = menuFor !== undefined || saveOpen || renaming !== undefined;
  });

  const applied = (preset: Preset) => withPreset(base, preset, { cameraProfiles, lens });

  const hover = (preset: Preset) => (darkroom.hover = applied(preset));
  const leave = () => (darkroom.hover = null);
  onDestroy(leave);

  const apply = (preset: Preset) => darkroom.replace(applied(preset), presetStep(preset.name), 'preset');

  const showMenu = (preset: Preset) => {
    confirmDelete = false;
    menuFor = menuFor === preset.id ? undefined : preset.id;
  };

  const update = (preset: Preset, change: { name?: string; isDefault?: boolean }) => {
    menuFor = undefined;
    return executeMutation(updateFotufilmPresetMutation, [{ id: preset.id, fotufilmPresetUpdateDto: change }]);
  };

  const remove = (preset: Preset) => {
    if (!confirmDelete) {
      confirmDelete = true;
      return;
    }
    menuFor = undefined;
    return executeMutation(deleteFotufilmPresetMutation, [{ id: preset.id }]);
  };

  const startRename = (preset: Preset) => {
    menuFor = undefined;
    renaming = preset.id;
    draft = preset.name;
  };

  const finishRename = (preset: Preset) => {
    // Submitting removes the field, which may blur it too: rename once.
    if (renaming !== preset.id) {
      return;
    }
    const name = draft.trim();
    renaming = undefined;
    if (name && name !== preset.name) {
      void update(preset, { name });
    }
  };
</script>

<div class="presets" data-testid="darkroom-presets">
  {#each sections as section (section.group)}
    <section data-group={section.group}>
      <h3 class="head">{$t('darkroom_preset_group', { values: { group: selectKey(section.group) } })}</h3>
      <div class="grid">
        {#each section.presets as preset (preset.id)}
          <div class="item" data-preset={preset.id} data-default={preset.isDefault}>
            {#if renaming === preset.id}
              <form
                class="rename"
                onsubmit={(event) => {
                  event.preventDefault();
                  finishRename(preset);
                }}
              >
                <DarkroomThumb {assetId} edit={applied(preset)} />
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  aria-label={$t('darkroom_preset_name')}
                  bind:value={draft}
                  autofocus
                  onblur={() => finishRename(preset)}
                />
              </form>
            {:else}
              <button
                type="button"
                class="apply"
                title={preset.description}
                onmouseenter={() => hover(preset)}
                onmouseleave={leave}
                onfocus={() => hover(preset)}
                onblur={leave}
                onclick={() => apply(preset)}
                oncontextmenu={(event) => {
                  event.preventDefault();
                  showMenu(preset);
                }}
              >
                <DarkroomThumb {assetId} edit={applied(preset)} />
                <span class="name">{preset.name}</span>
                {#if preset.isDefault}<span
                    class="default"
                    data-testid="darkroom-preset-default"
                    title={$t('darkroom_preset_default_hint')}>{$t('darkroom_preset_default')}</span
                  >{/if}
              </button>
              <button
                type="button"
                class="more"
                aria-label={$t('darkroom_preset_options')}
                aria-haspopup="menu"
                aria-expanded={menuFor === preset.id}
                onclick={() => showMenu(preset)}><DarkroomIcon path={mdiDotsHorizontal} size={14} /></button
              >
            {/if}
            {#if menuFor === preset.id}
              <div class="menu" role="menu" aria-label={$t('darkroom_preset_options')}>
                <button type="button" role="menuitem" onclick={() => update(preset, { isDefault: !preset.isDefault })}
                  >{$t(preset.isDefault ? 'darkroom_preset_unset_default' : 'darkroom_preset_make_default')}</button
                >
                <button type="button" role="menuitem" onclick={() => startRename(preset)}
                  >{$t('darkroom_preset_rename')}</button
                >
                <button type="button" role="menuitem" class:danger={confirmDelete} onclick={() => remove(preset)}
                  >{$t(confirmDelete ? 'darkroom_preset_delete_confirm' : 'darkroom_preset_delete')}</button
                >
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {:else}
    {#if query.isSuccess}<p class="note">{$t('darkroom_no_presets')}</p>{/if}
  {/each}

  <div class="save-wrap">
    <!-- The form has its own Cancel, so its opener steps aside while it is open. -->
    {#if !saveOpen}
      <button type="button" class="link" aria-expanded={saveOpen} onclick={() => (saveOpen = true)}
        >{$t('darkroom_preset_save')}</button
      >
    {/if}
    {#if saveOpen}
      <SavePresetDialog edit={base} {lens} onclose={() => (saveOpen = false)} />
    {/if}
  </div>
</div>

<style>
  .presets {
    margin: 12px 0 14px;
  }
  section + section {
    margin-top: 16px;
  }
  .head {
    margin: 0 0 8px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 10px;
  }
  .item {
    position: relative;
    min-width: 0;
  }
  .apply,
  .rename {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    min-width: 0;
    text-align: left;
  }
  .apply:hover :global(.thumb),
  .apply:focus-visible :global(.thumb) {
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.4);
  }
  .name {
    overflow: hidden;
    font-size: 13px;
    line-height: 1.3;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
    transition: color var(--t-fade) ease-out;
  }
  .apply:hover .name,
  .apply:focus-visible .name {
    color: var(--ink);
  }
  /* The default preset is state, so it takes the accent. */
  .default {
    margin-top: -4px;
    font-size: 11.5px;
    color: var(--accent);
  }
  .more {
    position: absolute;
    top: 4px;
    right: 4px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.6);
    color: var(--ink);
    opacity: 0;
    transition: opacity var(--t-fade) ease-out;
  }
  .item:hover .more,
  .more:focus-visible,
  .more[aria-expanded='true'] {
    opacity: 1;
  }
  .menu {
    position: absolute;
    top: 30px;
    right: 0;
    z-index: 11;
    display: grid;
    min-width: 170px;
    padding: 4px;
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
  .menu button {
    padding: 6px 8px;
    border-radius: var(--r-md);
    font-size: 13px;
    text-align: left;
  }
  .menu button:hover {
    background: var(--raised);
  }
  .menu button.danger {
    color: var(--accent);
  }
  .rename input {
    width: 100%;
    padding: 3px 6px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    font-size: 13px;
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .note {
    margin: 8px 0 12px;
    color: var(--muted);
    font-size: 13px;
  }
  .save-wrap {
    position: relative;
    margin-top: 12px;
  }
  .link {
    padding: 0;
    color: var(--muted);
    font-size: 13px;
  }
  .link:hover {
    color: var(--ink);
  }
</style>
