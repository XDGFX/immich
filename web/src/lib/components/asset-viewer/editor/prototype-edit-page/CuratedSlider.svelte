<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17), round 7. The safelight slider, curated: a hairline ramp
  // that shows what the control does, a swatch at each end naming the extremes, a fine tick scale
  // with a dot above at the default, and a ring knob that goes safelight red once moved.
  // Every ramp uses one palette: ~55% saturation, so no single control shouts.
  // Double-click resets; release records one history step.
  import { defaultOf, protoEdit, type Control } from './prototype-state.svelte.ts';

  // `value` and its handlers let a slider drive something other than protoEdit (masks, #22).
  let {
    control,
    disabled = false,
    value: given,
    home: rest = 0,
    onset,
    ondone,
  }: {
    control: Control;
    disabled?: boolean;
    value?: number;
    /** Where a given value rests; double-click returns it there. */
    home?: number;
    onset?: (v: number) => void;
    ondone?: () => void;
  } = $props();

  const own = $derived(given === undefined);
  const value = $derived(given ?? protoEdit.current.values[control.key]);
  const pct = (v: number) => ((v - control.min) / (control.max - control.min)) * 100;
  // Where the control rests by default, marked by a small dot above the ramp.
  const home = $derived(pct(own ? defaultOf(control.key) : rest));
  const changed = $derived(own ? !protoEdit.isDefault(control.key) : value !== rest);
  const set = (v: number) => (own ? protoEdit.set(control.key, v) : onset?.(v));
  const done = () => (own ? protoEdit.done(control.key) : ondone?.());
  const reset = () => (own ? protoEdit.reset(control.key) : (onset?.(rest), ondone?.()));

  const SPECTRUM = '#c5584c,#c79a4f,#8fb05a,#55a99f,#5d7fc4,#9a62b8,#c5584c';
  const CONIC = `conic-gradient(${SPECTRUM})`;
  const NOISE =
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.4' numOctaves='1' seed='7'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 3 -1.3'/></filter><rect width='40' height='40' filter='url(%23n)'/></svg>\")";
  const STRIPES = 'repeating-linear-gradient(90deg,#111 0 1.5px,#e6e6e6 1.5px 3px)';

  type Ramp = { stops: string[]; capL?: string; capR?: string; texture?: 'grain' | 'smooth' | 'stripes' };
  const amountOf: Record<string, string> = {
    gradeShadowAmt: 'gradeShadowHue',
    gradeMidAmt: 'gradeMidHue',
    gradeHighAmt: 'gradeHighHue',
  };
  const ramp = $derived.by((): Ramp => {
    const k = control.key;
    if (control.max === 360) return { stops: SPECTRUM.split(','), capL: CONIC, capR: CONIC };
    if (k in amountOf) return { stops: ['#5c5c5c', `hsl(${protoEdit.current.values[amountOf[k]]} 55% 56%)`] };
    const R: Record<string, Ramp> = {
      filmStrength: { stops: ['#5c5c5c', '#b8834f'] },
      grain: { stops: ['#5c5c5c', '#5c5c5c'], capR: `${NOISE},#5c5c5c`, texture: 'grain' },
      halation: { stops: ['#3c3c3c', '#3c3c3c', '#d65a44'] },
      angle: { stops: ['#5c5c5c', '#5c5c5c'] },
      distortion: { stops: ['#5c5c5c', '#5c5c5c'] },
      vignette: { stops: ['#0a0a0a', '#666', '#dedede'] },
      exposure: { stops: ['#0b0b0b', '#ececec'] },
      contrast: { stops: ['#666', '#666'], capR: 'linear-gradient(90deg,#0b0b0b 50%,#ececec 50%)', texture: 'stripes' },
      highlights: { stops: ['#5e5e5e', '#efefef'] },
      shadows: { stops: ['#050505', '#6a6a6a'] },
      whites: { stops: ['#9c9c9c', '#fff'] },
      blacks: { stops: ['#000', '#4c4c4c'] },
      temp: { stops: ['#6f93c4', '#a9a9a9', '#d29e5e'] },
      tint: { stops: ['#77a473', '#a9a9a9', '#b57eae'] },
      vibrance: { stops: ['#8c8c8c', '#c28a6c'] },
      saturation: { stops: ['#8a8a8a', ...SPECTRUM.split(',').slice(1, 6)], capR: CONIC },
      sharpen: { stops: ['#5c5c5c', '#5c5c5c'], capR: STRIPES, texture: 'stripes' },
      noise: { stops: ['#5c5c5c', '#5c5c5c'], capL: `${NOISE},#5c5c5c`, texture: 'smooth' },
    };
    return R[k] ?? { stops: ['#4a4a4a', '#8a8a8a'] };
  });
  const bg = $derived(`linear-gradient(90deg,${ramp.stops.join(',')})`);
  const TICKS = Array.from({ length: 11 }, (_, i) => i * 10);
</script>

<label class={['cs', changed && 'changed', disabled && 'disabled']} ondblclick={reset}>
  <span class="name">{control.label}</span>
  <span class="val">{own || control.min < 0 ? protoEdit.fmt(value) : Math.round(value)}</span>
  <span class="row">
    <span class="cap" style:background={ramp.capL ?? ramp.stops[0]}></span>
    <span class="track">
      <span class="ramp" style:background={bg}>
        {#if ramp.texture}<span class={['texture', ramp.texture]}></span>{/if}
      </span>
      <span class="ticks" aria-hidden="true">
        {#each TICKS as t (t)}<i style:left={`${t}%`}></i>{/each}
        <i class="home" style:left={`${home}%`}></i>
      </span>
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step ?? 1}
        {value}
        {disabled}
        aria-label={control.label}
        oninput={(e) => set(Number(e.currentTarget.value))}
        onchange={done}
      />
    </span>
    <span class="cap" style:background={ramp.capR ?? ramp.stops.at(-1)}></span>
  </span>
</label>

<style>
  .cs {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
    row-gap: 6px;
    padding: 7px 0 6px;
    user-select: none;
    /* The ramp and the knob's ring share one stroke; the ramp and scale are inset by half a knob so
       the knob's centre, not its edge, lands on each tick. */
    --stroke: 2px;
    --knob: 14px;
    --ring: #cfcfcf;
  }
  .name {
    font-size: 13px;
    color: var(--muted);
    transition: color 0.15s ease-out;
  }
  .val {
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    transition: color 0.15s ease-out;
  }
  .changed .name,
  .changed .val {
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
  /* End swatches: what the far left and far right of the control look like. */
  .cap {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-size: cover;
    box-shadow:
      0 0 0 1px rgb(255 255 255 / 0.1),
      inset 0 0 0 1px rgb(0 0 0 / 0.25);
    opacity: 0.8;
    transition: opacity 0.15s ease-out;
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
    transition: opacity 0.15s ease-out;
    pointer-events: none;
  }
  .texture {
    position: absolute;
    inset: 0;
  }
  .texture.grain,
  .texture.smooth {
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='2'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.6' numOctaves='1' seed='3'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 3 -1.2'/></filter><rect width='40' height='2' filter='url(%23n)'/></svg>");
  }
  .texture.grain,
  .texture.stripes {
    mask-image: linear-gradient(90deg, transparent 5%, #000);
  }
  .texture.smooth {
    mask-image: linear-gradient(90deg, #000, transparent 95%);
  }
  .texture.stripes {
    background: repeating-linear-gradient(90deg, #111 0 1.5px, #e6e6e6 1.5px 3px);
  }
  /* A fine scale under the ramp: tenths, with zero standing taller. */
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
  /* The knob: a ring drawn in the line's own stroke around a solid black centre, with a black collar
     that cuts the ramp either side. The ring turns safelight red once the control has moved. */
  input::-webkit-slider-thumb {
    appearance: none;
    box-sizing: border-box;
    width: var(--knob);
    height: var(--knob);
    border-radius: 50%;
    background: #000;
    border: var(--stroke) solid var(--ring);
    box-shadow: 0 0 0 2px #000;
    transition: border-color 0.15s ease-out;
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
  .cs:hover input::-webkit-slider-thumb {
    --ring: #fff;
  }
  .cs.changed:hover input::-webkit-slider-thumb {
    --ring: color-mix(in srgb, var(--accent) 80%, #fff);
  }
  input:focus-visible::-webkit-slider-thumb {
    box-shadow:
      0 0 0 2px #000,
      0 0 0 4px color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .cs:hover .ramp {
    opacity: 1;
  }
  .cs:hover .cap {
    opacity: 1;
  }
  .disabled {
    opacity: 0.35;
  }
  .disabled input {
    cursor: default;
  }
</style>
