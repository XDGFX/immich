<script lang="ts">
  // Immich fork: the right column in crop mode. Ratio with a portrait/landscape swap, straighten,
  // quarter turns, mirror, "Keep photo in frame" and reset. Each change is one 'crop' history step.
  import type { Control } from '#lib/darkroom/controls.ts';
  import { RATIOS, type CropSession, type RatioKey } from '#lib/darkroom/crop-mode.svelte.ts';
  import { PART_SCHEMAS } from '@immich/edit-model';
  import {
    mdiCropLandscape,
    mdiCropPortrait,
    mdiFlipHorizontal,
    mdiRestore,
    mdiRotateLeft,
    mdiRotateRight,
  } from '@mdi/js';
  import { t, type Translations } from 'svelte-i18n';
  import CuratedSlider from './CuratedSlider.svelte';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let { session, ondone }: { session: CropSession; ondone: () => void } = $props();

  /** Ratios with a name; the rest show their numbers. */
  const NAMES: Partial<Record<RatioKey, Translations>> = {
    original: 'darkroom_crop_ratio_original',
    free: 'darkroom_crop_ratio_free',
  };
  /** A ratio's name: its numbers, or a word for the two that have none. */
  const nameOf = (key: RatioKey) => {
    const name = NAMES[key];
    return name ? $t(name) : key;
  };
  const { angle } = PART_SCHEMAS.crop;
  const STRAIGHTEN: Control = {
    // CuratedSlider reads only the range, label, ramp and format; crop is not a develop panel.
    part: 'crop' as unknown as Control['part'],
    key: 'angle',
    label: 'darkroom_crop_straighten',
    min: angle.min,
    max: angle.max,
    step: 0.1,
    default: angle.default,
    ramp: { stops: ['#5c5c5c', '#8a8a8a', '#5c5c5c'] },
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}°`,
  };
</script>

<section
  class="crop-panel"
  data-testid="darkroom-crop-panel"
  data-ratio={session.ratio}
  data-portrait={session.portrait}
>
  <div class="head">
    <h2 class="section">{$t('darkroom_crop')}</h2>
    <button type="button" class="ghost small" onclick={ondone}>{$t('darkroom_crop_done')}</button>
  </div>

  <h3 class="group">{$t('darkroom_crop_aspect')}</h3>
  <div class="ratios">
    <div class="choices" role="radiogroup" aria-label={$t('darkroom_crop_aspect')}>
      {#each RATIOS as ratio (ratio.key)}
        <button
          type="button"
          role="radio"
          aria-checked={session.ratio === ratio.key}
          class:on={session.ratio === ratio.key}
          data-ratio={ratio.key}
          onclick={() => session.chooseRatio(ratio.key)}>{nameOf(ratio.key)}</button
        >
      {/each}
    </div>
    <button
      type="button"
      class="ghost icon"
      aria-label={$t('darkroom_crop_swap')}
      title={$t('darkroom_crop_swap')}
      onclick={() => session.swap()}
      ><DarkroomIcon path={session.portrait ? mdiCropPortrait : mdiCropLandscape} /></button
    >
  </div>

  <CuratedSlider
    control={STRAIGHTEN}
    value={session.crop.angle}
    oninput={(value) => session.straighten(value)}
    onchange={() => session.straightenEnd()}
  />

  <div class="tools">
    <button
      type="button"
      class="ghost icon"
      aria-label={$t('darkroom_crop_rotate_left')}
      title={$t('darkroom_crop_rotate_left')}
      onclick={() => session.rotate(false)}><DarkroomIcon path={mdiRotateLeft} /></button
    >
    <button
      type="button"
      class="ghost icon"
      aria-label={$t('darkroom_crop_rotate_right')}
      title={$t('darkroom_crop_rotate_right')}
      onclick={() => session.rotate(true)}><DarkroomIcon path={mdiRotateRight} /></button
    >
    <button
      type="button"
      class="ghost icon"
      class:on={session.crop.mirror}
      aria-label={$t('darkroom_crop_mirror')}
      aria-pressed={session.crop.mirror}
      title={$t('darkroom_crop_mirror')}
      onclick={() => session.mirror()}><DarkroomIcon path={mdiFlipHorizontal} /></button
    >
    <span class="spacer"></span>
    <button
      type="button"
      class="ghost icon"
      aria-label={$t('darkroom_crop_reset')}
      title={$t('darkroom_crop_reset')}
      onclick={() => session.reset()}><DarkroomIcon path={mdiRestore} /></button
    >
  </div>

  <label class="keep">
    <span>{$t('darkroom_crop_keep_in_frame')}</span>
    <button
      type="button"
      class="switch"
      class:on={session.keepInFrame}
      role="switch"
      aria-checked={session.keepInFrame}
      aria-label={$t('darkroom_crop_keep_in_frame')}
      onclick={() => session.setKeepInFrame(!session.keepInFrame)}><span class="knob"></span></button
    >
  </label>
</section>

<style>
  .crop-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    /* The develop panels' side padding (PanelSection). */
    padding: 10px var(--pad);
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .section {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .group {
    margin: 4px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .ratios {
    display: flex;
    align-items: flex-start;
    gap: 6px;
  }
  .choices {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    gap: 4px;
  }
  .choices button {
    padding: 3px 8px;
    border-radius: var(--r-sm);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--muted);
    font-size: 12.5px;
  }
  .choices button.on {
    box-shadow: inset 0 0 0 1px var(--accent);
    color: var(--ink);
  }
  .ghost {
    padding: 4px 8px;
    color: var(--muted);
    border-radius: var(--r-sm);
  }
  .ghost:hover {
    color: var(--ink);
  }
  .ghost.icon {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
  }
  .ghost.small {
    font-size: 12px;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .tools .on {
    color: var(--accent);
  }
  .spacer {
    flex: 1;
  }
  .keep {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--muted);
    font-size: 13px;
  }
  .switch {
    position: relative;
    width: 26px;
    height: 14px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
  }
  .switch .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
    transition: transform var(--t-fold) var(--ease-out);
  }
  /* A switch that is on is state, so it takes the accent. */
  .switch.on {
    border-color: var(--accent);
  }
  .switch.on .knob {
    transform: translateX(12px);
    background: var(--accent);
  }
</style>
