<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#9). One slider, three skins. Double-click resets;
  // release records one history step. The fill runs from zero, so a bipolar control reads
  // as a deviation, not a level.
  import { protoEdit, type Control } from './prototype-state.svelte.ts';

  type Skin = 'quiet' | 'darkroom' | 'frosted';
  let { control, skin, disabled = false }: { control: Control; skin: Skin; disabled?: boolean } = $props();

  const value = $derived(protoEdit.current.values[control.key]);
  const pct = (v: number) => ((v - control.min) / (control.max - control.min)) * 100;
  const zero = $derived(pct(Math.min(control.max, Math.max(control.min, 0))));
  const at = $derived(pct(value));
  const changed = $derived(!protoEdit.isDefault(control.key));
</script>

<label
  class={['slider', `s-${skin}`, changed && 'changed', disabled && 'disabled']}
  ondblclick={() => protoEdit.reset(control.key)}
>
  <span class="row">
    <span class="name">{control.label}</span>
    <span class="val">{protoEdit.fmt(value)}</span>
  </span>
  <span class="track">
    <span class="rail"></span>
    <span class="fill" style:left={`${Math.min(zero, at)}%`} style:width={`${Math.abs(at - zero)}%`}></span>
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
</label>

<style>
  .slider {
    display: block;
    user-select: none;
  }
  .row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .val {
    font-variant-numeric: tabular-nums;
  }
  .track {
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
  input {
    position: relative;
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
    opacity: 0.35;
  }

  /* Quiet: hairlines that only appear when you reach for them. */
  .s-quiet {
    padding: 5px 0;
    font-family: Jost, sans-serif;
    font-weight: 300;
    font-size: 13px;
    color: #9a9a9a;
  }
  .s-quiet.changed .name {
    color: #ececec;
  }
  .s-quiet .val {
    font-size: 12px;
    opacity: 0;
    transition: opacity 0.2s;
  }
  .s-quiet:hover .val,
  .s-quiet.changed .val {
    opacity: 1;
  }
  .s-quiet .track {
    height: 14px;
  }
  .s-quiet .rail {
    top: 7px;
    height: 1px;
    background: rgb(255 255 255 / 0.08);
  }
  .s-quiet .fill {
    top: 7px;
    height: 1px;
    background: rgb(255 255 255 / 0.7);
  }
  .s-quiet input {
    height: 14px;
  }
  .s-quiet input::-webkit-slider-thumb {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #fff;
    opacity: 0.25;
    transition: opacity 0.2s;
  }
  .s-quiet input::-moz-range-thumb {
    width: 7px;
    height: 7px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    opacity: 0.25;
  }
  .s-quiet:hover input::-webkit-slider-thumb,
  .s-quiet input:focus-visible::-webkit-slider-thumb {
    opacity: 1;
  }

  /* Darkroom: an instrument scale, zero marked, deviation in safelight red. */
  .s-darkroom {
    padding: 4px 0 6px;
    color: #b9ae9f;
  }
  .s-darkroom .name {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    letter-spacing: 0.04em;
    text-transform: lowercase;
  }
  .s-darkroom .val {
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 13px;
    color: #7d7367;
  }
  .s-darkroom.changed .name,
  .s-darkroom.changed .val {
    color: #efe6d8;
  }
  .s-darkroom .track {
    height: 16px;
  }
  .s-darkroom .rail {
    top: 6px;
    height: 5px;
    background:
      linear-gradient(#4a423b, #4a423b) center / 100% 1px no-repeat,
      repeating-linear-gradient(90deg, #554c44 0 1px, transparent 1px 10%) top / 100% 2px no-repeat;
  }
  .s-darkroom .fill {
    top: 7px;
    height: 3px;
    background: #c0392b;
  }
  .s-darkroom .zero {
    top: 3px;
    width: 1px;
    height: 11px;
    background: #8d8174;
  }
  .s-darkroom input {
    height: 16px;
  }
  .s-darkroom input::-webkit-slider-thumb {
    width: 3px;
    height: 14px;
    border-radius: 0;
    background: #efe6d8;
  }
  .s-darkroom input::-moz-range-thumb {
    width: 3px;
    height: 14px;
    border: 0;
    border-radius: 0;
    background: #efe6d8;
  }
  .s-darkroom input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 2px #c0392b;
  }

  /* Frosted: thick, rounded, easy to grab. */
  .s-frosted {
    padding: 6px 0;
    font-family: Manrope, sans-serif;
    font-size: 13px;
    font-weight: 500;
    color: rgb(255 255 255 / 0.75);
  }
  .s-frosted.changed .name {
    color: #fff;
  }
  .s-frosted .val {
    font-size: 12px;
    color: rgb(255 255 255 / 0.6);
  }
  .s-frosted .track {
    height: 24px;
    margin-top: 4px;
  }
  .s-frosted .rail {
    top: 9px;
    height: 6px;
    border-radius: 3px;
    background: rgb(255 255 255 / 0.16);
  }
  .s-frosted .fill {
    top: 9px;
    height: 6px;
    border-radius: 3px;
    background: rgb(255 255 255 / 0.75);
  }
  .s-frosted .zero {
    top: 6px;
    width: 2px;
    height: 12px;
    border-radius: 1px;
    background: rgb(255 255 255 / 0.4);
  }
  .s-frosted input {
    height: 24px;
  }
  .s-frosted input::-webkit-slider-thumb {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.35);
  }
  .s-frosted input::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: #fff;
  }
  .s-frosted input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px rgb(255 255 255 / 0.5);
  }
</style>
