<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17). One slider in the three round-3 looks. Double-click
  // resets; release records one history step; the fill runs from zero.
  import type { StudioLook as Look } from './looks.ts';
  import { protoEdit, type Control } from './prototype-state.svelte.ts';

  let { control, look, disabled = false }: { control: Control; look: Look; disabled?: boolean } = $props();

  const value = $derived(protoEdit.current.values[control.key]);
  const pct = (v: number) => ((v - control.min) / (control.max - control.min)) * 100;
  const zero = $derived(pct(Math.min(control.max, Math.max(control.min, 0))));
  const at = $derived(pct(value));
  const changed = $derived(!protoEdit.isDefault(control.key));
  const hue = $derived(control.max === 360);
  const skin = $derived(look === 'gallery-black' ? 'gallery' : look === 'gallery-safelight' ? 'safelight' : look);

  // Safelight skin: the groove shows what the control does, read left to right.
  const RAINBOW = 'linear-gradient(90deg,#d0453a,#d9a23a 17%,#7fbf4f 33%,#3fb7b0 50%,#4f6fd9 67%,#b04fd0 83%,#d0453a)';
  const amountOf: Record<string, string> = {
    gradeShadowAmt: 'gradeShadowHue',
    gradeMidAmt: 'gradeMidHue',
    gradeHighAmt: 'gradeHighHue',
  };
  type Meaning = { bg: string; texture?: 'grain' | 'smooth' | 'lines' };
  const meaning = $derived.by((): Meaning => {
    const k = control.key;
    if (hue) return { bg: RAINBOW };
    if (k in amountOf)
      return { bg: `linear-gradient(90deg,#5a5a5a,hsl(${protoEdit.current.values[amountOf[k]]} 75% 55%))` };
    const m: Record<string, Meaning> = {
      filmStrength: { bg: 'linear-gradient(90deg,#4a4a4a,#b9773e)' },
      grain: { bg: 'linear-gradient(90deg,#5c5c5c,#6a6a6a)', texture: 'grain' },
      halation: { bg: 'linear-gradient(90deg,#262626 0%,#3a2320 45%,#ff5a3c)' },
      angle: { bg: 'repeating-linear-gradient(90deg,rgb(255 255 255/.45) 0 1px,transparent 1px 7px),#232323' },
      distortion: { bg: 'linear-gradient(90deg,#3a3a3a,#5a5a5a 50%,#3a3a3a)' },
      vignette: { bg: 'linear-gradient(90deg,#000,#4f4f4f 50%,#d8d8d8)' },
      exposure: { bg: 'linear-gradient(90deg,#020202,#f4f4f4)' },
      contrast: {
        bg: 'linear-gradient(90deg,#6c6c6c,rgb(108 108 108/0) 85%),repeating-linear-gradient(90deg,#0a0a0a 0 5px,#e8e8e8 5px 10px)',
      },
      highlights: { bg: 'linear-gradient(90deg,#707070,#fbfbfb)' },
      shadows: { bg: 'linear-gradient(90deg,#000,#6e6e6e)' },
      whites: { bg: 'linear-gradient(90deg,#a2a2a2,#fff)' },
      blacks: { bg: 'linear-gradient(90deg,#000,#4a4a4a)' },
      temp: { bg: 'linear-gradient(90deg,#3d7bd6,#cfcfcf 50%,#e9a43a)' },
      tint: { bg: 'linear-gradient(90deg,#3fa856,#cfcfcf 50%,#c54fb6)' },
      vibrance: { bg: 'linear-gradient(90deg,#7c7c7c,#a8927c 50%,#d08a52 70%,#5f9fd0)' },
      saturation: { bg: `linear-gradient(90deg,#808080,rgb(128 128 128/0) 95%),${RAINBOW}` },
      sharpen: { bg: '#4a4a4a', texture: 'lines' },
      noise: { bg: 'linear-gradient(90deg,#666,#5a5a5a)', texture: 'smooth' },
    };
    return m[k] ?? { bg: 'linear-gradient(90deg,#3a3a3a,#777)' };
  });
</script>

<label
  class={['sl', `l-${skin}`, changed && 'changed', disabled && 'disabled']}
  ondblclick={() => protoEdit.reset(control.key)}
>
  <span class="name">{control.label}</span>
  <span class="val">{protoEdit.fmt(value)}</span>
  <span class="track">
    {#if skin === 'safelight'}
      <span class="groove" style:background={meaning.bg}>
        {#if meaning.texture}<span class={['texture', meaning.texture]}></span>{/if}
      </span>
    {:else}
      <span class={['rail', hue && 'hue']}></span>
      {#if !hue}<span class="fill" style:left={`${Math.min(zero, at)}%`} style:width={`${Math.abs(at - zero)}%`}
        ></span>{/if}
    {/if}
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

  /* Safelight: a groove cut into the panel that shows what the control does, and a fader cap with an
     index line that turns safelight red once the control has moved off its default. */
  .l-safelight {
    font-size: 13.5px;
    row-gap: 7px;
    padding: 6px 0 7px;
  }
  .l-safelight .track,
  .l-safelight input {
    height: 20px;
  }
  .l-safelight .groove {
    position: absolute;
    left: 0;
    right: 0;
    top: 7px;
    height: 6px;
    border-radius: 3px;
    overflow: hidden;
    pointer-events: none;
    opacity: 0.78;
  }
  .l-safelight .groove::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow:
      inset 0 1px 2px rgb(0 0 0 / 0.85),
      inset 0 0 0 1px rgb(0 0 0 / 0.5);
  }
  .l-safelight .texture {
    position: absolute;
    inset: 0;
  }
  .l-safelight .texture.grain,
  .l-safelight .texture.smooth {
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='60' height='6'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='1.6' numOctaves='1' seed='4'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 2.6 -1.1'/></filter><rect width='60' height='6' filter='url(%23n)'/></svg>");
    background-size: 60px 6px;
  }
  .l-safelight .texture.grain {
    mask-image: linear-gradient(90deg, transparent, #000);
  }
  .l-safelight .texture.smooth {
    mask-image: linear-gradient(90deg, #000, transparent);
  }
  .l-safelight .texture.lines {
    background: repeating-linear-gradient(90deg, #0a0a0a 0 1px, #e0e0e0 1px 2px);
    mask-image: linear-gradient(90deg, rgb(0 0 0 / 0.1), #000);
  }
  .l-safelight .groove + .zero,
  .l-safelight .zero {
    top: 1px;
    width: 1px;
    height: 4px;
    background: var(--muted);
  }
  .l-safelight input::-webkit-slider-thumb {
    width: 13px;
    height: 20px;
    border-radius: 4px;
    background:
      linear-gradient(90deg, transparent 5.5px, var(--index, #8a8a8a) 5.5px 7.5px, transparent 7.5px),
      linear-gradient(180deg, #3b3b3b, #1b1b1b);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      0 0 0 1px rgb(0 0 0 / 0.8),
      0 2px 4px rgb(0 0 0 / 0.7);
    transition: transform 0.15s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .l-safelight input::-moz-range-thumb {
    width: 13px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background:
      linear-gradient(90deg, transparent 5.5px, var(--index, #8a8a8a) 5.5px 7.5px, transparent 7.5px),
      linear-gradient(180deg, #3b3b3b, #1b1b1b);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      0 0 0 1px rgb(0 0 0 / 0.8),
      0 2px 4px rgb(0 0 0 / 0.7);
  }
  .l-safelight.changed {
    --index: var(--accent);
  }
  .l-safelight input:active::-webkit-slider-thumb {
    transform: scale(1.08);
  }
  .l-safelight input:focus-visible::-webkit-slider-thumb {
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      0 0 0 1px rgb(0 0 0 / 0.8),
      0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .l-safelight:hover .groove {
    opacity: 1;
  }
</style>
