<script lang="ts">
  // Immich fork: the camera profile, how a raw's colours are first read. Camera default always, and
  // Adobe's profiles when immich-render has them for this camera; with none, the menu is off and
  // says why. A profile the edit keeps but this photo cannot have is still shown, marked, so picking
  // another is a choice. Not shown for a photo that is not a raw (Darkroom.svelte).
  import { CAMERA_PROFILES } from '@immich/edit-model';
  import { t } from 'svelte-i18n';

  let {
    profile,
    available,
    fallback,
    onchange,
  }: {
    profile: string | null;
    /** The profiles immich-render lists for this original. */
    available: string[];
    /** Whether the preview shows Camera default in place of `profile`. */
    fallback: boolean;
    onchange: (profile: string | null) => void;
  } = $props();

  const choices = $derived(CAMERA_PROFILES.filter((name) => available.includes(name)));
  const missing = $derived(profile !== null && choices.every((name) => name !== profile));
  /** Nothing to choose but Camera default: the menu is off, and says why. */
  const none = $derived(choices.length === 0 && !missing);
</script>

<label class="profile" data-testid="darkroom-camera-profile" data-profile={profile ?? ''} data-fallback={fallback}>
  <span class="label">{$t('darkroom_camera_profile')}</span>
  <select value={profile ?? ''} disabled={none} onchange={(event) => onchange(event.currentTarget.value || null)}>
    <option value="">{$t('darkroom_camera_default')}</option>
    {#each choices as name (name)}
      <option value={name}>{name}</option>
    {/each}
    {#if missing}
      <option value={profile}>{$t('darkroom_camera_profile_unavailable', { values: { profile } })}</option>
    {/if}
  </select>
  {#if fallback}<span class="mark" title={$t('darkroom_flag_approximated')}></span>{/if}
  {#if none}<span class="none">{$t('darkroom_camera_profile_none')}</span>{/if}
</label>

<style>
  .profile {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 10px;
    padding: 12px var(--pad);
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: 13px;
  }
  .none {
    grid-column: 1 / -1;
    font-size: 12px;
  }
  .label {
    color: var(--ink);
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  select {
    min-width: 0;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  /* Approximated: the accent dot the status popover's flags use. */
  .mark {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
