<script lang="ts">
  // Immich fork: Lightroom's point curve, one for the composite and one per channel. Press on the
  // plot to add a point and drag it; drag a point to move it between its neighbours; double-click
  // it, or press Delete, to remove it. Arrow keys nudge a focused point. Release records one step.
  import { addPoint, curvePath, movePoint, removePoint, widestGap } from '#lib/darkroom/curve.ts';
  import { CURVE_CHANNEL_LABELS } from '#lib/darkroom/develop-controls.ts';
  import { CURVE_CHANNELS, CURVE_MAX, type CurveChannel, type Point } from '@immich/edit-model';
  import { mdiRestore } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import SegControl from './SegControl.svelte';

  let {
    curves,
    defaults,
    disabled = false,
    onset,
    oncommit,
  }: {
    curves: Record<CurveChannel, Point[]>;
    /** The straight curve a channel resets to. */
    defaults: Point[];
    disabled?: boolean;
    /** The channel's curve while it is being changed. */
    onset: (channel: CurveChannel, points: Point[]) => void;
    /** The change is finished: one history step. */
    oncommit: (channel: CurveChannel) => void;
  } = $props();

  /** The keys a focused point takes for itself (Darkroom.svelte leaves them to it). */
  const POINT_KEYS = 'ArrowLeft ArrowRight ArrowUp ArrowDown Delete Backspace';
  const STROKES: Record<CurveChannel, string> = {
    rgb: 'var(--ink)',
    red: '#c5584c',
    green: '#6fae5e',
    blue: '#5d7fc4',
  };
  const GRID = [0.25, 0.5, 0.75].map((share) => share * CURVE_MAX);

  let channel = $state<CurveChannel>('rgb');
  let plot = $state<HTMLElement>();
  let focused = $state<number>();

  const points = $derived(curves[channel]);
  const moved = $derived(JSON.stringify(points) !== JSON.stringify(defaults));
  const path = $derived(curvePath(points));
  const percent = (value: number) => `${(value / CURVE_MAX) * 100}%`;

  /** A pointer's place on the curve's 0–255 square, y pointing up. */
  const placeOf = (event: PointerEvent | MouseEvent) => {
    const rect = plot!.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CURVE_MAX,
      y: (1 - (event.clientY - rect.top) / rect.height) * CURVE_MAX,
    };
  };

  /** Follows the pointer with one point until it is let go, then records the step. */
  const drag = (index: number, event: PointerEvent) => {
    const dragged = channel;
    const move = (moveEvent: PointerEvent) => {
      const { x, y } = placeOf(moveEvent);
      onset(dragged, movePoint(curves[dragged], index, x, y));
    };
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
      oncommit(dragged);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    event.preventDefault();
  };

  const add = (x: number, y: number) => {
    const added = addPoint(points, x, y);
    if (added) {
      onset(channel, added.points);
      focused = added.index;
    }
    return added;
  };

  const press = (event: PointerEvent) => {
    if (disabled || event.button !== 0) {
      return;
    }
    const { x, y } = placeOf(event);
    const added = add(x, y);
    if (added) {
      drag(added.index, event);
    }
  };

  /** The plot reached by keyboard: a point on the curve, in its widest gap. */
  const activate = (event: MouseEvent) => {
    if (event.detail !== 0 || disabled) {
      return;
    }
    const { x, y } = widestGap(points);
    if (add(x, y)) {
      oncommit(channel);
    }
  };

  const remove = (index: number) => {
    const fewer = removePoint(points, index);
    if (fewer) {
      onset(channel, fewer);
      oncommit(channel);
    }
  };

  const nudge = (index: number, event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1;
    const [x, y] = points[index];
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [x - step, y],
      ArrowRight: [x + step, y],
      ArrowUp: [x, y + step],
      ArrowDown: [x, y - step],
    };
    const next = moves[event.key] as [number, number] | undefined;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(index);
    } else if (next) {
      event.preventDefault();
      // The arrows belong to the point while it has focus, not to the filmstrip.
      event.stopPropagation();
      onset(channel, movePoint(points, index, ...next));
      oncommit(channel);
    }
  };

  const reset = () => {
    onset(channel, defaults.map(([x, y]) => [x, y]) as Point[]);
    oncommit(channel);
  };
</script>

<div
  class={['curve', disabled && 'disabled']}
  data-testid="darkroom-curve"
  data-channel={channel}
  data-points={JSON.stringify(points)}
>
  <div class="bar">
    <SegControl
      label={$t('darkroom_curve_channel')}
      value={channel}
      onchange={(next) => (channel = next)}
      options={CURVE_CHANNELS.map((value) => ({ value, label: $t(CURVE_CHANNEL_LABELS[value]) }))}
    />
    <button
      type="button"
      class="reset"
      onclick={reset}
      disabled={disabled || !moved}
      aria-label={$t('darkroom_curve_reset')}
      title={$t('darkroom_curve_reset')}><DarkroomIcon path={mdiRestore} size={15} /></button
    >
  </div>
  <div class="plot" bind:this={plot} data-testid="darkroom-curve-plot">
    <svg viewBox="0 0 {CURVE_MAX} {CURVE_MAX}" preserveAspectRatio="none" aria-hidden="true">
      {#each GRID as line (line)}
        <line class="grid" x1={line} y1="0" x2={line} y2={CURVE_MAX} />
        <line class="grid" x1="0" y1={line} x2={CURVE_MAX} y2={line} />
      {/each}
      <line class="base" x1="0" y1={CURVE_MAX} x2={CURVE_MAX} y2="0" />
      <path class="line" class:moved d={path} style:stroke={STROKES[channel]} />
    </svg>
    <button
      type="button"
      class="surface"
      {disabled}
      aria-label={$t('darkroom_curve_add_point')}
      onpointerdown={press}
      onclick={activate}
    ></button>
    {#each points as [x, y], index (index)}
      <button
        type="button"
        class="point"
        class:focused={focused === index}
        {disabled}
        style:left={percent(x)}
        style:top={percent(CURVE_MAX - y)}
        data-testid="darkroom-curve-point"
        data-keys={POINT_KEYS}
        data-x={x}
        data-y={y}
        aria-label={$t('darkroom_curve_point', { values: { x, y } })}
        onpointerdown={(event) => {
          if (event.button === 0) {
            focused = index;
            drag(index, event);
          }
        }}
        ondblclick={() => remove(index)}
        onkeydown={(event) => nudge(index, event)}
        onfocus={() => (focused = index)}
      ></button>
    {/each}
  </div>
</div>

<style>
  .curve {
    padding: 8px 0 4px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .bar :global(.seg) {
    flex: 1;
  }
  .reset {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    color: var(--muted);
    border-radius: var(--r-sm);
  }
  .reset:hover:not(:disabled) {
    color: var(--ink);
  }
  .reset:disabled {
    opacity: 0.35;
  }
  .plot {
    position: relative;
    aspect-ratio: 1;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
    /* Room for a point's knob at the very edge. */
    margin: 0 6px;
  }
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .grid,
  .base {
    stroke: var(--line);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  .base {
    stroke: var(--line-strong);
  }
  .line {
    fill: none;
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    opacity: 0.75;
  }
  .line.moved {
    opacity: 1;
  }
  .surface {
    position: absolute;
    inset: 0;
    cursor: crosshair;
  }
  .surface:focus-visible {
    outline-offset: -1px;
  }
  .point {
    position: absolute;
    width: 12px;
    height: 12px;
    margin: -6px 0 0 -6px;
    border-radius: 50%;
    background: var(--bg);
    box-shadow: inset 0 0 0 2px #cfcfcf;
    cursor: grab;
    touch-action: none;
  }
  .point.focused {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .disabled {
    opacity: 0.45;
  }
  .disabled .surface,
  .disabled .point {
    cursor: default;
  }
</style>
