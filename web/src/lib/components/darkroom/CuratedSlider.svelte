<script lang="ts">
  // Immich fork: the Safelight slider. A hairline ramp that shows what the control does, a swatch at
  // each end, a fine tick scale with a dot above at the default, and a ring knob that turns red once
  // the value has moved. Double-click resets; release records one history step.
  import type { Control } from '#lib/darkroom/controls.ts';
  import { tick } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';

  let {
    control,
    value,
    disabled = false,
    group,
    waiting = null,
    oninput,
    onchange,
  }: {
    control: Control;
    value: number;
    disabled?: boolean;
    /** Its group, named with it to a screen reader when its own name repeats in the panel. */
    group?: Translations;
    /** The slider this one waits for, while it does nothing yet (develop-controls.ts, waitsFor): dimmed and said. */
    waiting?: Translations | null;
    oninput: (value: number) => void;
    onchange: () => void;
  } = $props();

  const percent = (v: number) => ((v - control.min) / (control.max - control.min)) * 100;
  const home = $derived(percent(control.default));
  const changed = $derived(value !== control.default);
  const background = $derived(`linear-gradient(90deg,${control.ramp.stops.join(',')})`);
  const TICKS = Array.from({ length: 11 }, (_, index) => index * 10);

  const reset = () => {
    oninput(control.default);
    onchange();
  };
</script>

<label
  class={['slider', changed && 'changed', disabled && 'disabled', waiting && 'waiting']}
  ondblclick={reset}
  data-changed={changed}
  data-waiting={waiting ?? undefined}
  title={waiting ? $t('darkroom_waits_for', { values: { control: $t(waiting) } }) : undefined}
>
  <span class="name">{$t(control.label)}</span>
  <span class="value">{control.format(value)}</span>
  <span class="row">
    <span class="cap" style:background={control.ramp.capLeft ?? control.ramp.stops[0]}></span>
    <span class="track">
      <span class="ramp" style:background>
        {#if control.ramp.texture}<span class={['texture', control.ramp.texture]}></span>{/if}
      </span>
      <span class="ticks" aria-hidden="true">
        {#each TICKS as tick (tick)}<i style:left={`${tick}%`}></i>{/each}
        <i class="home" style:left={`${home}%`}></i>
      </span>
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step}
        {value}
        {disabled}
        aria-label={group ? `${$t(group)}: ${$t(control.label)}` : $t(control.label)}
        oninput={(event) => {
          const input = event.currentTarget;
          oninput(Number(input.value));
          // The value may be held back (a split against its neighbour): the knob stays with the value.
          void tick().then(() => (input.value = String(value)));
        }}
        onchange={() => onchange()}
      />
    </span>
    <span class="cap" style:background={control.ramp.capRight ?? control.ramp.stops.at(-1)}></span>
  </span>
</label>

<style>
  /* Movable, as in Lightroom, but plainly not acting yet. */
  .slider.waiting .row,
  .slider.waiting .value {
    opacity: 0.45;
  }
  .slider {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
    row-gap: 6px;
    padding: 7px 0 6px;
    user-select: none;
    /* The ramp and the knob's ring share one stroke; the ramp and scale are inset by half a knob so
       the knob's centre lands on each tick. */
    --stroke: 2px;
    --knob: 14px;
    --ring: #cfcfcf;
  }
  .name {
    font-size: 13px;
    color: var(--muted);
    transition: color var(--t-fade) ease-out;
  }
  .value {
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    transition: color var(--t-fade) ease-out;
  }
  .changed .name,
  .changed .value {
    color: var(--ink);
  }
  .changed {
    --ring: var(--accent);
  }
  .row {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: 8px 1fr 8px;
    align-items: center;
    column-gap: 11px;
  }
  .cap {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-size: cover;
    box-shadow:
      0 0 0 1px rgb(255 255 255 / 0.1),
      inset 0 0 0 1px rgb(0 0 0 / 0.25);
    opacity: 0.8;
  }
  .track {
    position: relative;
    height: 22px;
  }
  .ramp {
    position: absolute;
    left: calc(var(--knob) / 2);
    right: calc(var(--knob) / 2);
    top: calc(11px - var(--stroke) / 2);
    height: var(--stroke);
    border-radius: 1px;
    overflow: hidden;
    opacity: 0.75;
    pointer-events: none;
  }
  .texture {
    position: absolute;
    inset: 0;
    mask-image: linear-gradient(90deg, transparent 5%, #000);
  }
  .texture.grain {
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='2'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.6' numOctaves='1' seed='3'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 3 -1.2'/></filter><rect width='40' height='2' filter='url(%23n)'/></svg>");
  }
  .texture.stripes {
    background: repeating-linear-gradient(90deg, #111 0 1.5px, #e6e6e6 1.5px 3px);
  }
  .ticks {
    position: absolute;
    left: calc(var(--knob) / 2);
    right: calc(var(--knob) / 2);
    top: 15px;
    height: 6px;
    pointer-events: none;
  }
  .ticks i {
    position: absolute;
    top: 0;
    width: 1px;
    height: 3px;
    margin-left: -0.5px;
    background: rgb(255 255 255 / 0.13);
  }
  /* The default: a small dot riding just above the ramp, clear of the knob's ring. */
  .ticks i.home {
    top: -13px;
    width: 3px;
    height: 3px;
    margin-left: -1.5px;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.38);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    appearance: none;
    background: transparent;
    cursor: pointer;
  }
  input:focus-visible {
    outline: none;
  }
  input::-webkit-slider-thumb {
    appearance: none;
    box-sizing: border-box;
    width: var(--knob);
    height: var(--knob);
    border-radius: 50%;
    background: #000;
    border: var(--stroke) solid var(--ring);
    box-shadow: 0 0 0 2px #000;
    transition: border-color var(--t-fade) ease-out;
  }
  input::-moz-range-thumb {
    box-sizing: border-box;
    width: var(--knob);
    height: var(--knob);
    border-radius: 50%;
    background: #000;
    border: var(--stroke) solid var(--ring);
    box-shadow: 0 0 0 2px #000;
  }
  input::-moz-range-track {
    background: transparent;
  }
  input:focus-visible::-webkit-slider-thumb {
    box-shadow:
      0 0 0 2px #000,
      0 0 0 4px color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .slider:hover .ramp,
  .slider:hover .cap {
    opacity: 1;
  }
  .disabled {
    opacity: 0.35;
  }
  .disabled input {
    cursor: default;
  }
</style>
