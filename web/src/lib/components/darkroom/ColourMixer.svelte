<script lang="ts">
  // Immich fork: Lightroom's colour mixer. The treatment picks colour or black and white; in colour
  // the eight bands are shown for hue, saturation or luminance, and in black and white the mix
  // takes their place, as Lightroom shows it. HSL's values are kept while the mix is shown.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import {
    AXIS_LABELS,
    HSL_AXES,
    MIXER_CONTROLS,
    type HslAxis,
    type MixerAxis,
  } from '#lib/darkroom/develop-controls.ts';
  import { t } from 'svelte-i18n';
  import CuratedSlider from './CuratedSlider.svelte';
  import SegControl from './SegControl.svelte';

  let { room, disabled = false }: { room: Darkroom; disabled?: boolean } = $props();

  let hslAxis = $state<HslAxis>('hue');

  const blackAndWhite = $derived(room.edit.parts.colour.blackAndWhite);
  const axis: MixerAxis = $derived(blackAndWhite ? 'mix' : hslAxis);

  const setTreatment = (next: 'colour' | 'black-and-white') => {
    const toBlackAndWhite = next === 'black-and-white';
    if (toBlackAndWhite !== blackAndWhite) {
      room.change(
        'colour',
        'blackAndWhite',
        next === 'black-and-white',
        {
          key: 'darkroom_step_treatment',
          terms: {
            treatment: next === 'colour' ? 'darkroom_treatment_colour' : 'darkroom_treatment_black_and_white',
          },
        },
        'switch',
      );
    }
  };
</script>

<div class="mixer" data-testid="darkroom-mixer" data-axis={axis}>
  <div class="treatment">
    <SegControl
      label={$t('darkroom_treatment')}
      value={blackAndWhite ? 'black-and-white' : 'colour'}
      onchange={setTreatment}
      options={[
        { value: 'colour', label: $t('darkroom_treatment_colour') },
        { value: 'black-and-white', label: $t('darkroom_treatment_black_and_white') },
      ]}
    />
  </div>
  {#if blackAndWhite}
    <h4 class="axis">{$t(AXIS_LABELS.mix)}</h4>
  {:else}
    <div class="axes">
      <SegControl
        label={$t('darkroom_mixer_axis')}
        value={hslAxis}
        onchange={(next) => (hslAxis = next)}
        options={HSL_AXES.map((value) => ({ value, label: $t(AXIS_LABELS[value]) }))}
      />
    </div>
  {/if}
  {#each MIXER_CONTROLS[axis] as control (control.key)}
    <CuratedSlider
      {control}
      value={room.edit.parts.colour[control.key as keyof typeof room.edit.parts.colour] as number}
      {disabled}
      oninput={(value) => room.set('colour', control.key as never, value as never)}
      onchange={() =>
        room.commit({ key: 'darkroom_step_slider', terms: { panel: AXIS_LABELS[axis], control: control.label } })}
    />
  {/each}
</div>

<style>
  .mixer {
    padding-top: 8px;
  }
  .treatment,
  .axes {
    margin-bottom: 6px;
  }
  .treatment :global(.seg) {
    --w: 148px;
  }
  .axes :global(.seg) {
    --w: 98px;
  }
  .axis {
    margin: 8px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
</style>
