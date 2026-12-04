<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17). One slider in the three round-3 looks. Double-click
  // resets; release records one history step; the fill runs from zero.
  import CuratedSlider from './CuratedSlider.svelte';
  import type { StudioLook as Look } from './looks.ts';
  import { protoEdit, type Control } from './prototype-state.svelte.ts';

  // `value`, `onset` and `ondone` drive something other than protoEdit, such as a mask (#22).
  let {
    control,
    look,
    disabled = false,
    value: given,
    home,
    onset,
    ondone,
  }: {
    control: Control;
    look: Look;
    disabled?: boolean;
    value?: number;
    home?: number;
    onset?: (v: number) => void;
    ondone?: () => void;
  } = $props();

  const value = $derived(protoEdit.current.values[control.key]);
  const pct = (v: number) => ((v - control.min) / (control.max - control.min)) * 100;
  const zero = $derived(pct(Math.min(control.max, Math.max(control.min, 0))));
  const at = $derived(pct(value));
  const changed = $derived(!protoEdit.isDefault(control.key));
  const hue = $derived(control.max === 360);
  const skin = $derived(look === 'gallery-black' ? 'gallery' : look === 'gallery-safelight' ? 'safelight' : look);
</script>

{#if skin === 'safelight'}
  <CuratedSlider {control} {disabled} value={given} {home} {onset} {ondone} />
{:else}<label
    class={['sl', `l-${skin}`, changed && 'changed', disabled && 'disabled']}
    ondblclick={() => protoEdit.reset(control.key)}
  >
    <span class="name">{control.label}</span>
    <span class="val">{protoEdit.fmt(value)}</span>
    <span class="track">
      <span class={['rail', hue && 'hue']}></span>
      {#if !hue}<span class="fill" style:left={`${Math.min(zero, at)}%`} style:width={`${Math.abs(at - zero)}%`}
        ></span>{/if}
      {#if control.min < 0}<span class="zero" style:left={`${zero}%`}></span>{/if}
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step ?? 1}
        {value}
        {disabled}
        aria-label={control.label}
        oninput={(e) => protoEdit.set(control.key, Number(e.currentTarget.value))}
        onchange={() => protoEdit.done(control.key)}
      />
    </span>
  </label>{/if}

<style>
  .sl {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas: 'name val' 'track track';
    align-items: baseline;
    user-select: none;
    color: var(--muted);
  }
  .name {
    grid-area: name;
  }
  .val {
    grid-area: val;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .changed .name,
  .changed .val {
    color: var(--ink);
  }
  .track {
    grid-area: track;
    position: relative;
    display: block;
  }
  .rail,
  .fill,
  .zero {
    position: absolute;
    pointer-events: none;
  }
  .rail {
    left: 0;
    right: 0;
  }
  .rail.hue {
    background: linear-gradient(90deg, #c66 0%, #cb6 17%, #6c6 33%, #6cc 50%, #66c 67%, #c6c 83%, #c66 100%) !important;
    opacity: 0.55;
  }
  input {
    position: relative;
    display: block;
    width: 100%;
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
  }
  .disabled {
    opacity: 0.4;
  }

  /* Print: hairline rail, a small open ring, a notch at zero. */
  .l-print {
    font-size: 13px;
    row-gap: 2px;
    padding: 5px 0;
  }
  .l-print .track,
  .l-print input {
    height: 16px;
  }
  .l-print .rail {
    top: 7.5px;
    height: 1px;
    background: var(--line-strong);
  }
  .l-print .fill {
    top: 7.5px;
    height: 1px;
    background: var(--ink);
  }
  .l-print .zero {
    top: 4px;
    width: 1px;
    height: 8px;
    background: var(--line-strong);
  }
  .l-print input::-webkit-slider-thumb {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: var(--panel);
    border: 1px solid var(--ink);
  }
  .l-print input::-moz-range-thumb {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--panel);
    border: 1px solid var(--ink);
  }
  .l-print input:focus-visible::-webkit-slider-thumb {
    background: var(--accent);
    border-color: var(--accent);
  }

  /* Instrument: one line per control, a fine scale and a needle. */
  .l-instrument {
    grid-template-columns: 104px 1fr 44px;
    grid-template-areas: 'name track val';
    align-items: center;
    column-gap: 10px;
    font-size: 12.5px;
    height: 26px;
  }
  .l-instrument .val {
    font-family: var(--mono);
    font-size: 11.5px;
  }
  .l-instrument .track,
  .l-instrument input {
    height: 20px;
  }
  .l-instrument .rail {
    top: 6px;
    height: 8px;
    background: repeating-linear-gradient(90deg, var(--line-strong) 0 1px, transparent 1px 10%);
    background-size: 100% 100%;
    opacity: 0.7;
    border-bottom: 1px solid var(--line-strong);
  }
  .l-instrument .fill {
    top: 13px;
    height: 2px;
    background: var(--ink);
  }
  .l-instrument .zero {
    top: 3px;
    width: 1px;
    height: 12px;
    background: var(--muted);
  }
  .l-instrument input::-webkit-slider-thumb {
    width: 3px;
    height: 16px;
    background: var(--accent);
  }
  .l-instrument input::-moz-range-thumb {
    width: 3px;
    height: 16px;
    border: 0;
    border-radius: 0;
    background: var(--accent);
  }
  .l-instrument input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px rgb(200 85 61 / 0.3);
  }

  /* Gallery: a soft filled bar and a solid round knob; more air. */
  .l-gallery {
    font-size: 14px;
    row-gap: 6px;
    padding: 7px 0;
  }
  .l-gallery .track,
  .l-gallery input {
    height: 18px;
  }
  .l-gallery .rail {
    top: 7px;
    height: 4px;
    border-radius: 2px;
    background: var(--line-strong);
  }
  .l-gallery .fill {
    top: 7px;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
  }
  .l-gallery .zero {
    top: 4px;
    width: 2px;
    height: 10px;
    border-radius: 1px;
    background: var(--muted);
  }
  .l-gallery input::-webkit-slider-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--ink);
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.5);
  }
  .l-gallery input::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
  }
  .l-gallery input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 4px rgb(232 213 181 / 0.25);
  }

  /* Resolve: one line per control, a thin grey rail, a small knob, the value in an inset field. */
  .l-resolve {
    grid-template-columns: 96px 1fr 46px;
    grid-template-areas: 'name track val';
    align-items: center;
    column-gap: 10px;
    height: 26px;
    font-size: 12px;
  }
  .l-resolve .val {
    padding: 1px 6px;
    border-radius: 2px;
    background: var(--field);
    border: 1px solid var(--line);
    font-size: 11.5px;
  }
  .l-resolve.changed .val {
    color: var(--accent);
  }
  .l-resolve .track,
  .l-resolve input {
    height: 18px;
  }
  .l-resolve .rail {
    top: 8px;
    height: 2px;
    border-radius: 1px;
    background: var(--line-strong);
  }
  .l-resolve .fill {
    top: 8px;
    height: 2px;
    background: var(--muted);
  }
  .l-resolve .zero {
    top: 5px;
    width: 1px;
    height: 8px;
    background: var(--muted);
  }
  .l-resolve input::-webkit-slider-thumb {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: #bdbdbd;
  }
  .l-resolve input::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border: 0;
    border-radius: 50%;
    background: #bdbdbd;
  }
  .l-resolve input:hover::-webkit-slider-thumb,
  .l-resolve input:focus-visible::-webkit-slider-thumb {
    background: #e6e6e6;
  }
</style>
