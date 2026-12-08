<script lang="ts">
  // Immich fork: a develop group's own editor, drawn above its sliders: the tone curve, the colour
  // mixer, the vignette's style, halation and the 1:1 view.
  import type { GroupEditor } from '#lib/darkroom/controls.ts';
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { CURVE_CHANNEL_LABELS } from '#lib/darkroom/develop-controls.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import { PART_SCHEMAS, VIGNETTE_STYLES, type CurveChannel, type Point, type VignetteStyle } from '@immich/edit-model';
  import { t, type Translations } from 'svelte-i18n';
  import ColourMixer from './ColourMixer.svelte';
  import CurveEditor from './CurveEditor.svelte';
  import HalationControls from './HalationControls.svelte';

  let {
    editor,
    room,
    source,
    disabled,
  }: {
    editor: GroupEditor;
    room: Darkroom;
    source: PreviewSource | undefined;
    /** The panel is switched off. */
    disabled: boolean;
  } = $props();

  const CURVE_FIELDS = { rgb: 'curveRgb', red: 'curveRed', green: 'curveGreen', blue: 'curveBlue' } as const;
  const STYLE_LABELS: Record<VignetteStyle, Translations> = {
    'highlight-priority': 'darkroom_vignette_highlight_priority',
    'colour-priority': 'darkroom_vignette_colour_priority',
    'paint-overlay': 'darkroom_vignette_paint_overlay',
  };

  const light = $derived(room.edit.parts.light);
  const curves = $derived<Record<CurveChannel, Point[]>>({
    rgb: light.curveRgb,
    red: light.curveRed,
    green: light.curveGreen,
    blue: light.curveBlue,
  });
</script>

{#if editor === 'curve'}
  <CurveEditor
    {curves}
    defaults={PART_SCHEMAS.light.curveRgb.default as Point[]}
    {disabled}
    onset={(channel, points) => room.set('light', CURVE_FIELDS[channel], points)}
    oncommit={(channel) =>
      room.commit({
        key: 'darkroom_step_slider',
        terms: { panel: 'darkroom_group_curve', control: CURVE_CHANNEL_LABELS[channel] },
      })}
  />
{:else if editor === 'mixer'}
  <ColourMixer {room} {disabled} />
{:else if editor === 'vignette-style'}
  <label class="pick">
    <span>{$t('darkroom_vignette_style')}</span>
    <select
      value={room.edit.parts.effects.vignetteStyle}
      {disabled}
      data-testid="darkroom-vignette-style"
      onchange={(event) => {
        const style = event.currentTarget.value as VignetteStyle;
        room.change(
          'effects',
          'vignetteStyle',
          style,
          {
            key: 'darkroom_step_slider',
            terms: { panel: 'darkroom_group_vignette', control: STYLE_LABELS[style] },
          },
          'slider',
        );
      }}
    >
      {#each VIGNETTE_STYLES as style (style)}
        <option value={style}>{$t(STYLE_LABELS[style])}</option>
      {/each}
    </select>
  </label>
{:else if editor === 'halation'}
  <HalationControls {room} {disabled} />
{:else if editor === 'loupe'}
  <button
    type="button"
    class="loupe-toggle"
    aria-pressed={room.loupe.open}
    disabled={!source}
    data-testid="darkroom-loupe-toggle"
    onclick={() => (room.loupe.open = !room.loupe.open)}
  >
    {$t('darkroom_loupe_toggle')}
  </button>
{/if}

<style>
  .pick {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 10px;
    margin: 8px 0 2px;
    color: var(--muted);
    font-size: 13px;
  }
  select {
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .loupe-toggle {
    margin: 8px 0 2px;
    padding: 4px 10px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    font-size: 12.5px;
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .loupe-toggle[aria-pressed='true'] {
    box-shadow: inset 0 0 0 1px var(--ink);
  }
</style>
