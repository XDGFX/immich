<script lang="ts">
  // Immich fork: saves a preset from the edit, whole or only the chosen parts. A name is optional;
  // without one the server makes one up from the settings.
  import { executeMutation } from '#lib/queries/client.ts';
  import { createFotufilmPresetMutation } from '#lib/queries/fotufilm-preset.query.ts';
  import {
    PRESET_PART_NAMES,
    presetPartsFrom,
    type Edit,
    type OriginalLens,
    type PresetPartName,
  } from '@immich/edit-model';
  import { t } from 'svelte-i18n';

  let {
    edit,
    lens,
    onclose,
  }: {
    edit: Edit;
    /** The edit's own photograph's lens: a profile chosen for it is not the preset's to keep. */
    lens: OriginalLens | null;
    onclose: () => void;
  } = $props();

  let scope = $state<'whole' | 'parts'>('whole');
  let chosen = $state<Record<PresetPartName, boolean>>(
    Object.fromEntries(PRESET_PART_NAMES.map((name) => [name, true])) as Record<PresetPartName, boolean>,
  );
  let name = $state('');
  let saving = $state(false);

  const names = $derived(scope === 'whole' ? PRESET_PART_NAMES : PRESET_PART_NAMES.filter((part) => chosen[part]));

  const save = async () => {
    if (saving || names.length === 0) {
      return;
    }
    saving = true;
    const typed = name.trim();
    await executeMutation(
      createFotufilmPresetMutation,
      [
        {
          fotufilmPresetCreateDto: {
            parts: presetPartsFrom(edit, names, { lens }) as never,
            ...(typed ? { name: typed } : {}),
          },
        },
      ],
      { onSuccess: onclose },
    );
    saving = false;
  };
</script>

<!-- The editor takes every key at the window, so Enter submits the form rather than reaching a key handler. -->
<form
  class="dialog"
  aria-label={$t('darkroom_preset_save_title')}
  data-testid="darkroom-preset-save"
  onsubmit={(event) => {
    event.preventDefault();
    void save();
  }}
>
  <h3>{$t('darkroom_preset_save_title')}</h3>
  <fieldset class="scope">
    <label><input type="radio" value="whole" bind:group={scope} />{$t('darkroom_preset_save_whole')}</label>
    <label><input type="radio" value="parts" bind:group={scope} />{$t('darkroom_preset_save_parts')}</label>
  </fieldset>
  {#if scope === 'parts'}
    <fieldset class="parts">
      {#each PRESET_PART_NAMES as part (part)}
        <label data-part={part}
          ><input type="checkbox" bind:checked={chosen[part]} />{$t('darkroom_preset_part', {
            values: { part },
          })}</label
        >
      {/each}
    </fieldset>
  {/if}
  <input
    class="name"
    aria-label={$t('darkroom_preset_name')}
    placeholder={$t('darkroom_preset_name_placeholder')}
    bind:value={name}
  />
  <div class="actions">
    <button type="button" class="ghost" onclick={onclose}>{$t('darkroom_preset_cancel')}</button>
    <button type="submit" class="primary" disabled={saving || names.length === 0}
      >{$t('darkroom_preset_save_confirm')}</button
    >
  </div>
</form>

<style>
  /* In the panel's flow, under its button: the panel scrolls, so a floating box would be cut off. */
  .dialog {
    display: grid;
    gap: 10px;
    margin-top: 8px;
    padding: 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    background: #0b0b0b;
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.6);
    font-size: 13px;
    animation: rise var(--t-fold) var(--ease-out);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  h3 {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  fieldset {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .parts {
    grid-template-columns: 1fr 1fr;
    padding-left: 20px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
  }
  input[type='radio'],
  input[type='checkbox'] {
    accent-color: var(--accent);
  }
  .name {
    padding: 5px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .name::placeholder {
    color: var(--muted);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .ghost {
    padding: 4px 10px;
    color: var(--muted);
  }
  .primary {
    padding: 4px 12px;
    border-radius: var(--r-md);
    background: var(--ink);
    color: var(--bg) !important;
    font-weight: 500;
  }
  .primary:disabled {
    opacity: 0.5;
  }
</style>
