<script lang="ts">
  // Immich fork: the Effects panel's halation, in the engine's own numbers. It works with Film off.
  // With a film set, the sliders start from the film's own halation (the bundle's filmHalation) and
  // the first change makes ours stand in for the film's.
  import type { Control } from '#lib/darkroom/controls.ts';
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { HALATION_CONTROLS, nameRepeats, waitsFor } from '#lib/darkroom/develop-controls.ts';
  import { getEngine } from '#lib/darkroom/engine-instance.ts';
  import {
    HALATION_KEYS,
    asSliderValues,
    shownHalation,
    withHalation,
    withoutHalation,
    type Halation,
  } from '#lib/darkroom/halation.ts';
  import { STOCKS } from '@immich/edit-model';
  import { t } from 'svelte-i18n';
  import CuratedSlider from './CuratedSlider.svelte';

  let { room, disabled = false }: { room: Darkroom; disabled?: boolean } = $props();

  const NAMES = Object.keys(HALATION_KEYS) as (keyof Halation)[];
  const nameOf = (control: Control) => NAMES.find((name) => HALATION_KEYS[name] === control.key)!;

  /** The film whose halation would render: none with Film off. */
  const stock = $derived(room.edit.parts.film.enabled ? room.edit.parts.film.stock : null);
  let fetched = $state.raw<{ stock: string; values: Halation }>();

  $effect(() => {
    const wanted = stock;
    if (!wanted || fetched?.stock === wanted) {
      return;
    }
    void getEngine()
      .then((engine) => engine.filmHalation(wanted))
      .then((values) => (fetched = { stock: wanted, values: asSliderValues(values) }))
      // Without a bundle, or for a film it lacks, the sliders start from nothing added.
      .catch(() => {});
  });

  const film = $derived(stock && fetched?.stock === stock ? fetched.values : null);
  const effects = $derived(room.edit.parts.effects);
  const shown = $derived(shownHalation(effects, film));
  /** Each slider rests at the film's value when there is one, so its mark means "not the film's". */
  const controls = $derived(
    HALATION_CONTROLS.map((control) => (film ? { ...control, default: film[nameOf(control)] } : control)),
  );
  const source = $derived(effects.ownHalation ? 'own' : film ? 'film' : 'none');

  const assign = (fields: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(fields)) {
      room.set('effects', key as never, value as never);
    }
  };

  const clear = () => {
    assign(withoutHalation());
    room.commit({ key: 'darkroom_step_halation_cleared' }, 'reset');
  };
</script>

<div class="halation" data-testid="darkroom-halation" data-source={source}>
  {#each controls as control (control.key)}
    <CuratedSlider
      {control}
      group={nameRepeats('effects', control.label, $t) ? 'darkroom_group_halation' : undefined}
      waiting={waitsFor(control, room.edit.parts)}
      value={shown[nameOf(control)]}
      {disabled}
      oninput={(value) => assign(withHalation(effects, film, nameOf(control), value))}
      onchange={() =>
        room.commit({
          key: 'darkroom_step_slider',
          terms: { panel: 'darkroom_group_halation', control: control.label },
        })}
    />
  {/each}
  <p class="note">
    {#if source === 'film'}
      {$t('darkroom_halation_from_film', { values: { film: STOCKS[stock!]?.name ?? stock! } })}
    {:else if source === 'own' && stock}
      {$t('darkroom_halation_stands_in')}
    {/if}
    {#if source === 'own'}
      <button type="button" class="clear" onclick={clear} {disabled} data-testid="darkroom-halation-clear"
        >{$t(stock ? 'darkroom_halation_use_film' : 'darkroom_halation_clear')}</button
      >
    {/if}
  </p>
</div>

<style>
  .note {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    min-height: 18px;
    margin: 2px 0 6px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .clear {
    color: var(--ink);
    text-decoration: underline;
    text-decoration-color: var(--line-strong);
    text-underline-offset: 3px;
  }
  .clear:disabled {
    opacity: 0.5;
  }
</style>
