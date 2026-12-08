<script lang="ts">
  // Immich fork: a develop group's own editor, drawn above its sliders: the film's development,
  // paper and grain, the tone curve, the colour mixer, the vignette's style, halation and the 1:1
  // view. A film setting the film does not offer is shown at what renders, and cannot be changed.
  import type { GroupEditor } from '#lib/darkroom/controls.ts';
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { CURVE_CHANNEL_LABELS } from '#lib/darkroom/develop-controls.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import {
    FILM_BLEACH,
    FILM_GRAIN_MODELS,
    FILM_GRAIN_MOTTLE,
    MEDIA,
    PART_SCHEMAS,
    STOCKS,
    VIGNETTE_STYLES,
    offers,
    type CurveChannel,
    type FilmBleach,
    type FilmGrainModel,
    type FilmGrainMottle,
    type FilmPart,
    type Point,
    type VignetteStyle,
  } from '@immich/edit-model';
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

  const BLEACH_LABELS: Record<FilmBleach, Translations> = {
    off: 'darkroom_bleach_off',
    half: 'darkroom_bleach_half',
    full: 'darkroom_bleach_full',
  };
  const GRAIN_MODEL_LABELS: Record<FilmGrainModel, Translations> = {
    standard: 'darkroom_grain_model_standard',
    film: 'darkroom_grain_model_film',
  };
  const MOTTLE_LABELS: Record<FilmGrainMottle, Translations> = {
    film: 'darkroom_mottle_film',
    none: 'darkroom_mottle_none',
    light: 'darkroom_mottle_light',
    moderate: 'darkroom_mottle_moderate',
    heavy: 'darkroom_mottle_heavy',
    maximum: 'darkroom_mottle_maximum',
  };

  const film = $derived(room.edit.parts.film);
  const stock = $derived(film.stock === null ? undefined : STOCKS[film.stock]);
  const offered = $derived(offers(film.stock));
  /** The film's own settings act through a film, with the Film panel on. */
  const filmOff = $derived(disabled || !film.enabled || !stock);

  /** Normal, or a push or pull by its stops, to two places at most (FP4 develops at −1.33). */
  const pushLabel = (stops: number) =>
    stops === 0
      ? $t('darkroom_push_normal')
      : $t(stops > 0 ? 'darkroom_push_by' : 'darkroom_pull_by', {
          values: { stops: Number(Math.abs(stops).toFixed(2)) },
        });

  const setFilm = <K extends 'push' | 'bleach' | 'medium' | 'grainModel' | 'grainMottle'>(
    key: K,
    value: FilmPart[K],
    control: Translations,
  ) =>
    room.change(
      'film',
      key,
      value,
      { key: 'darkroom_step_slider', terms: { panel: 'darkroom_panel_film', control } },
      'slider',
    );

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
{:else if editor === 'film-development'}
  <label class="pick">
    <span>{$t('darkroom_control_push')}</span>
    <select
      value={String(film.push)}
      disabled={filmOff || !offered.push}
      data-testid="darkroom-film-push"
      onchange={(event) => setFilm('push', Number(event.currentTarget.value), 'darkroom_control_push')}
    >
      {#each stock?.pushStops ?? [0] as stops (stops)}
        <option value={String(stops)}>{pushLabel(stops)}</option>
      {/each}
    </select>
  </label>
  <label class="pick">
    <span>{$t('darkroom_control_bleach')}</span>
    <select
      value={film.bleach}
      disabled={filmOff || !offered.bleach}
      data-testid="darkroom-film-bleach"
      onchange={(event) => setFilm('bleach', event.currentTarget.value as FilmBleach, 'darkroom_control_bleach')}
    >
      {#each FILM_BLEACH as bleach (bleach)}
        <option value={bleach}>{$t(BLEACH_LABELS[bleach])}</option>
      {/each}
    </select>
  </label>
{:else if editor === 'film-paper'}
  <label class="pick">
    <span>{$t('darkroom_control_paper')}</span>
    <select
      value={film.medium ?? stock?.ownMedium ?? ''}
      disabled={filmOff || !offered.medium}
      data-testid="darkroom-film-paper"
      onchange={(event) => {
        const medium = event.currentTarget.value;
        setFilm('medium', medium === stock?.ownMedium ? null : medium, 'darkroom_control_paper');
      }}
    >
      {#each stock?.media ?? [] as medium (medium)}
        <option value={medium}>{MEDIA[medium] ?? medium}</option>
      {/each}
    </select>
  </label>
{:else if editor === 'film-grain'}
  <label class="pick">
    <span>{$t('darkroom_control_grain_model')}</span>
    <select
      value={film.grainModel}
      disabled={filmOff}
      data-testid="darkroom-film-grain-model"
      onchange={(event) =>
        setFilm('grainModel', event.currentTarget.value as FilmGrainModel, 'darkroom_control_grain_model')}
    >
      {#each FILM_GRAIN_MODELS as model (model)}
        <option value={model}>{$t(GRAIN_MODEL_LABELS[model])}</option>
      {/each}
    </select>
  </label>
  <label class="pick">
    <span>{$t('darkroom_control_mottle')}</span>
    <select
      value={film.grainMottle}
      disabled={filmOff}
      data-testid="darkroom-film-mottle"
      onchange={(event) =>
        setFilm('grainMottle', event.currentTarget.value as FilmGrainMottle, 'darkroom_control_mottle')}
    >
      {#each FILM_GRAIN_MOTTLE as mottle (mottle)}
        <option value={mottle}>{$t(MOTTLE_LABELS[mottle])}</option>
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
  /* The menu's column may shrink below its longest option (a paper's full name), so it never widens the panel. */
  .pick {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    margin: 8px 0 2px;
    color: var(--muted);
    font-size: 13px;
  }
  select {
    min-width: 0;
    width: 100%;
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
