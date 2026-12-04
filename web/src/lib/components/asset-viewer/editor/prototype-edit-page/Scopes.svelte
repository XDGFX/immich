<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): Resolve-style scopes for the photo as currently shown.
  // Draws the preview through the same CSS stand-in filter into a small canvas and reads it back, so
  // the scopes move with the sliders. Histogram, luma waveform, RGB parade and vectorscope, plus
  // shadow and highlight clipping warnings.
  import type { AssetResponseDto } from '@immich/sdk';
  import { previewUrl } from './media.ts';
  import { protoEdit } from './prototype-state.svelte.ts';

  let { asset }: { asset: AssetResponseDto } = $props();

  type Mode = 'histogram' | 'waveform' | 'parade' | 'vectorscope';
  const MODES: { key: Mode; label: string }[] = [
    { key: 'histogram', label: 'Histogram' },
    { key: 'waveform', label: 'Waveform' },
    { key: 'parade', label: 'Parade' },
    { key: 'vectorscope', label: 'Vector' },
  ];
  let mode = $state<Mode>('histogram');
  let canvas = $state<HTMLCanvasElement>();
  let img = $state<HTMLImageElement | null>(null);
  let clipLow = $state(0);
  let clipHigh = $state(0);

  const W = 288;
  const H = 120;
  const SW = 160; // sample size
  const SH = 107;
  const sample = typeof document === 'undefined' ? null : document.createElement('canvas');

  $effect(() => {
    const i = new Image();
    i.crossOrigin = 'use-credentials';
    i.onload = () => (img = i);
    i.src = previewUrl(asset);
  });

  $effect(() => {
    const f = protoEdit.filter();
    const m = mode;
    if (!img || !canvas || !sample) {
      return;
    }
    const frame = requestAnimationFrame(() => draw(f, m));
    return () => cancelAnimationFrame(frame);
  });

  function draw(filter: string, m: Mode) {
    const s = sample!.getContext('2d', { willReadFrequently: true })!;
    const ratio = img!.naturalWidth / img!.naturalHeight;
    sample!.width = ratio >= 1 ? SW : Math.round(SH * ratio);
    sample!.height = ratio >= 1 ? Math.round(SW / ratio) : SH;
    s.filter = filter;
    s.drawImage(img!, 0, 0, sample!.width, sample!.height);
    let px: Uint8ClampedArray;
    try {
      px = s.getImageData(0, 0, sample!.width, sample!.height).data;
    } catch {
      return;
    }
    const n = px.length / 4;
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] <= 2 && px[i + 1] <= 2 && px[i + 2] <= 2) lo++;
      if (px[i] >= 253 || px[i + 1] >= 253 || px[i + 2] >= 253) hi++;
    }
    clipLow = lo / n;
    clipHigh = hi / n;

    const dpr = window.devicePixelRatio || 1;
    canvas!.width = W * dpr;
    canvas!.height = H * dpr;
    const c = canvas!.getContext('2d')!;
    c.scale(dpr, dpr);
    c.clearRect(0, 0, W, H);
    graticule(c, m);
    c.globalCompositeOperation = 'lighter';
    if (m === 'histogram') histogram(c, px);
    else if (m === 'waveform') waveform(c, px, sample!.width, false);
    else if (m === 'parade') waveform(c, px, sample!.width, true);
    else vectorscope(c, px);
    c.globalCompositeOperation = 'source-over';
  }

  function graticule(c: CanvasRenderingContext2D, m: Mode) {
    c.strokeStyle = 'rgb(255 255 255 / 0.07)';
    c.lineWidth = 1;
    c.beginPath();
    if (m === 'vectorscope') {
      const r = H / 2 - 6;
      c.arc(W / 2, H / 2, r, 0, Math.PI * 2);
      c.moveTo(W / 2 - r, H / 2 + 0.5);
      c.lineTo(W / 2 + r, H / 2 + 0.5);
      c.moveTo(W / 2 + 0.5, H / 2 - r);
      c.lineTo(W / 2 + 0.5, H / 2 + r);
      c.stroke();
      // Skin-tone line, and the six colour targets.
      const skin = (123 * Math.PI) / 180;
      c.strokeStyle = 'rgb(224 83 61 / 0.35)';
      c.beginPath();
      c.moveTo(W / 2, H / 2);
      c.lineTo(W / 2 + Math.cos(skin) * r, H / 2 - Math.sin(skin) * r);
      c.stroke();
      for (const [rr, gg, bb] of [
        [1, 0, 0],
        [1, 1, 0],
        [0, 1, 0],
        [0, 1, 1],
        [0, 0, 1],
        [1, 0, 1],
      ]) {
        const [x, y] = uv(rr * 255, gg * 255, bb * 255, r * 0.75);
        c.strokeStyle = `rgb(${rr * 255} ${gg * 255} ${bb * 255} / 0.5)`;
        c.strokeRect(x - 3, y - 3, 6, 6);
      }
      return;
    }
    for (const q of [0.25, 0.5, 0.75]) {
      if (m === 'histogram') {
        c.moveTo(Math.round(W * q) + 0.5, 0);
        c.lineTo(Math.round(W * q) + 0.5, H);
      } else {
        c.moveTo(0, Math.round(H * q) + 0.5);
        c.lineTo(W, Math.round(H * q) + 0.5);
      }
    }
    c.stroke();
    if (m === 'parade') {
      c.strokeStyle = 'rgb(255 255 255 / 0.12)';
      c.beginPath();
      for (const q of [1 / 3, 2 / 3]) {
        c.moveTo(Math.round(W * q) + 0.5, 0);
        c.lineTo(Math.round(W * q) + 0.5, H);
      }
      c.stroke();
    }
  }

  function histogram(c: CanvasRenderingContext2D, px: Uint8ClampedArray) {
    const bins = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    for (let i = 0; i < px.length; i += 4) {
      bins[0][px[i]]++;
      bins[1][px[i + 1]]++;
      bins[2][px[i + 2]]++;
    }
    let max = 1;
    for (const b of bins) for (let i = 1; i < 255; i++) max = Math.max(max, b[i]);
    const colours = ['rgb(230 70 60 / 0.75)', 'rgb(80 200 110 / 0.7)', 'rgb(80 130 240 / 0.8)'];
    bins.forEach((b, k) => {
      c.fillStyle = colours[k];
      c.beginPath();
      c.moveTo(0, H);
      for (let i = 0; i < 256; i++) {
        const y = H - Math.min(1, Math.sqrt(b[i] / max)) * (H - 4);
        c.lineTo((i / 255) * W, y);
      }
      c.lineTo(W, H);
      c.closePath();
      c.fill();
    });
  }

  function waveform(c: CanvasRenderingContext2D, px: Uint8ClampedArray, sw: number, parade: boolean) {
    const n = px.length / 4;
    const dot = (x: number, v: number, style: string) => {
      c.fillStyle = style;
      c.fillRect(x, H - 2 - (v / 255) * (H - 4), 1.2, 1.2);
    };
    for (let i = 0; i < n; i++) {
      const x = (i % sw) / sw;
      const [r, g, b] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
      if (parade) {
        dot((x * W) / 3, r, 'rgb(230 70 60 / 0.16)');
        dot(W / 3 + (x * W) / 3, g, 'rgb(80 200 110 / 0.16)');
        dot((2 * W) / 3 + (x * W) / 3, b, 'rgb(80 130 240 / 0.2)');
      } else {
        dot(x * W, 0.2126 * r + 0.7152 * g + 0.0722 * b, 'rgb(225 225 225 / 0.14)');
      }
    }
  }

  function uv(r: number, g: number, b: number, scale: number): [number, number] {
    const cb = -0.1146 * r - 0.3854 * g + 0.5 * b;
    const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
    return [W / 2 + (cb / 128) * scale, H / 2 - (cr / 128) * scale];
  }

  function vectorscope(c: CanvasRenderingContext2D, px: Uint8ClampedArray) {
    const r = H / 2 - 6;
    for (let i = 0; i < px.length; i += 4) {
      const [x, y] = uv(px[i], px[i + 1], px[i + 2], r * 1.4);
      c.fillStyle = `rgb(${px[i]} ${px[i + 1]} ${px[i + 2]} / 0.35)`;
      c.fillRect(x, y, 1.3, 1.3);
    }
  }

  const pct = (v: number) => (v < 0.001 ? '0%' : v < 0.01 ? '<1%' : `${Math.round(v * 100)}%`);
</script>

<div class="scopes">
  <div class="screen">
    <canvas bind:this={canvas} style:width={`${W}px`} style:height={`${H}px`}></canvas>
    {#if mode === 'histogram'}
      <span class="clip lo" class:on={clipLow > 0.002} title={`Shadows clipped: ${pct(clipLow)}`}></span>
      <span class="clip hi" class:on={clipHigh > 0.002} title={`Highlights clipped: ${pct(clipHigh)}`}></span>
    {/if}
    {#if clipLow > 0.002}<span class="readout lo">{pct(clipLow)}</span>{/if}
    {#if clipHigh > 0.002}<span class="readout hi">{pct(clipHigh)}</span>{/if}
  </div>
  <div class="bar">
    <div class="modes" role="tablist" aria-label="Scope">
      {#each MODES as m (m.key)}
        <button
          type="button"
          role="tab"
          aria-selected={mode === m.key}
          class:on={mode === m.key}
          onclick={() => (mode = m.key)}>{m.label}</button
        >
      {/each}
    </div>
  </div>
</div>

<style>
  .scopes {
    padding: 14px var(--pad) 12px;
    border-bottom: 1px solid var(--line);
  }
  /* The scope sits in a recessed well, like a monitor set into the desk. */
  .screen {
    position: relative;
    height: 120px;
    border-radius: 8px;
    background: radial-gradient(120% 140% at 50% 0%, #0d0d0d, #050505);
    box-shadow:
      inset 0 1px 3px rgb(0 0 0 / 0.9),
      inset 0 0 0 1px rgb(255 255 255 / 0.05),
      0 1px 0 rgb(255 255 255 / 0.04);
    overflow: hidden;
  }
  canvas {
    display: block;
    margin: 0 auto;
  }
  .clip {
    position: absolute;
    top: 7px;
    width: 0;
    height: 0;
    border: 5px solid transparent;
    opacity: 0.35;
    transition: opacity 0.2s ease-out;
  }
  .clip.lo {
    left: 7px;
    border-top-color: #6d9cf0;
    border-left-color: #6d9cf0;
  }
  .clip.hi {
    right: 7px;
    border-top-color: var(--accent);
    border-right-color: var(--accent);
  }
  .clip.on {
    opacity: 1;
    filter: drop-shadow(0 0 3px currentColor);
  }
  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 8px;
  }
  .modes {
    display: flex;
    gap: 2px;
  }
  .modes button {
    padding: 2px 7px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--muted);
  }
  .modes button:hover {
    color: var(--ink);
  }
  .modes button.on {
    color: var(--ink);
    background: var(--raised);
  }
  /* Clipped share beside its corner marker, only while something clips. */
  .readout {
    position: absolute;
    top: 5px;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .readout.lo {
    left: 22px;
    color: #6d9cf0;
  }
  .readout.hi {
    right: 22px;
    color: var(--accent);
  }
</style>
