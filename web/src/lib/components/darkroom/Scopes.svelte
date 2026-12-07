<script lang="ts">
  // Immich fork: the scopes, drawn from the preview's pixels, with the share of clipped shadows and
  // highlights in the bottom corners.
  import {
    SCOPE_SAMPLES,
    clipping,
    formatShare,
    histogram,
    type Pixels,
    type ScopeKind,
  } from '#lib/darkroom/scopes.ts';
  import { t } from 'svelte-i18n';
  import SegControl from './SegControl.svelte';

  let { frame }: { frame: Pixels | undefined } = $props();

  let kind = $state<ScopeKind>('histogram');
  let canvas = $state<HTMLCanvasElement>();
  const WIDTH = 296;
  const HEIGHT = 120;

  const clipped = $derived(frame ? clipping(frame) : undefined);

  const CHANNELS = ['rgb(232 80 64 / 0.75)', 'rgb(96 200 110 / 0.75)', 'rgb(90 130 235 / 0.75)'];

  const drawHistogram = (context: CanvasRenderingContext2D, data: Pixels) => {
    const bins = histogram(data);
    const peak = Math.max(1, ...bins.flatMap((channel) => [...channel.slice(1, 255)]));
    context.globalCompositeOperation = 'lighter';
    for (const [index, channel] of bins.entries()) {
      const shape = new Path2D();
      shape.moveTo(0, HEIGHT);
      for (let value = 0; value < 256; value++) {
        shape.lineTo((value / 255) * WIDTH, HEIGHT - Math.min(1, channel[value] / peak) * HEIGHT);
      }
      shape.lineTo(WIDTH, HEIGHT);
      context.fillStyle = CHANNELS[index];
      context.fill(shape);
    }
  };

  /** Brightness by column: the whole frame, or each channel in its own third (parade). */
  const drawWaveform = (context: CanvasRenderingContext2D, { pixels, width, height }: Pixels, parade: boolean) => {
    const image = context.createImageData(WIDTH, HEIGHT);
    const step = Math.max(1, Math.floor((width * height) / SCOPE_SAMPLES));
    const lanes = parade ? 3 : 1;
    const laneWidth = WIDTH / lanes;
    for (let pixel = 0; pixel < width * height; pixel += step) {
      const x = pixel % width;
      const at = pixel * 4;
      for (let lane = 0; lane < lanes; lane++) {
        const value = parade
          ? pixels[at + lane]
          : 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2];
        const column = Math.floor(lane * laneWidth + (x / width) * laneWidth);
        const row = HEIGHT - 1 - Math.floor((value / 255) * (HEIGHT - 1));
        const out = (row * WIDTH + column) * 4;
        const channels = parade ? [lane] : [0, 1, 2];
        for (const channel of channels) {
          image.data[out + channel] = Math.min(255, image.data[out + channel] + 24);
        }
        image.data[out + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  };

  /** Chroma as a scatter about the centre: hue is the angle, saturation the distance. */
  const drawVectorscope = (context: CanvasRenderingContext2D, { pixels, width, height }: Pixels) => {
    const image = context.createImageData(WIDTH, HEIGHT);
    const step = Math.max(1, Math.floor((width * height) / SCOPE_SAMPLES)) * 4;
    const radius = HEIGHT / 2 - 2;
    for (let at = 0; at < pixels.length; at += step) {
      const [r, g, b] = [pixels[at], pixels[at + 1], pixels[at + 2]];
      const cb = (-0.1146 * r - 0.3854 * g + 0.5 * b) / 255;
      const cr = (0.5 * r - 0.4542 * g - 0.0458 * b) / 255;
      const x = Math.round(WIDTH / 2 + cb * 2 * radius);
      const y = Math.round(HEIGHT / 2 - cr * 2 * radius);
      const out = (y * WIDTH + x) * 4;
      image.data[out] = Math.min(255, image.data[out] + 30);
      image.data[out + 1] = Math.min(255, image.data[out + 1] + 30);
      image.data[out + 2] = Math.min(255, image.data[out + 2] + 30);
      image.data[out + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  };

  $effect(() => {
    const context = canvas?.getContext('2d');
    if (!context) {
      return;
    }
    context.clearRect(0, 0, WIDTH, HEIGHT);
    if (!frame) {
      return;
    }
    switch (kind) {
      case 'histogram': {
        drawHistogram(context, frame);
        break;
      }
      case 'waveform':
      case 'parade': {
        drawWaveform(context, frame, kind === 'parade');
        break;
      }
      case 'vectorscope': {
        drawVectorscope(context, frame);
        break;
      }
    }
  });
</script>

<div class="scopes" data-scope={kind}>
  <div class="picker">
    <SegControl
      label={$t('darkroom_scope')}
      value={kind}
      onchange={(value) => (kind = value)}
      options={[
        { value: 'histogram', label: $t('darkroom_scope_histogram') },
        { value: 'waveform', label: $t('darkroom_scope_waveform') },
        { value: 'parade', label: $t('darkroom_scope_parade') },
        { value: 'vectorscope', label: $t('darkroom_scope_vectorscope') },
      ]}
    />
  </div>
  <div class="screen">
    <canvas bind:this={canvas} width={WIDTH} height={HEIGHT}></canvas>
    {#if frame}
      <!-- The values read are the frame's own: Display P3, or sRGB where the browser has no P3 (Firefox). -->
      <span class="readout space" data-testid="scope-color-space" title={$t('darkroom_scope_space')}>
        {(frame.colorSpace ?? 'display-p3') === 'srgb'
          ? $t('darkroom_scope_space_srgb')
          : $t('darkroom_scope_space_p3')}
      </span>
    {/if}
    {#if clipped}
      <span class="readout shadows" class:clipped={clipped.shadows > 0} title={$t('darkroom_clipped_shadows')}>
        {formatShare(clipped.shadows)}
      </span>
      <span class="readout highlights" class:clipped={clipped.highlights > 0} title={$t('darkroom_clipped_highlights')}>
        {formatShare(clipped.highlights)}
      </span>
    {/if}
  </div>
</div>

<style>
  .scopes {
    padding: 14px var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .picker :global(.seg) {
    --w: 74px;
    --h: 24px;
    margin-bottom: 10px;
  }
  .screen {
    position: relative;
    border-radius: var(--r-md);
    background: #050505;
    box-shadow: inset 0 0 0 1px var(--line);
    overflow: hidden;
  }
  canvas {
    display: block;
    width: 100%;
    height: 120px;
  }
  .readout {
    position: absolute;
    bottom: 4px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .readout.clipped {
    color: var(--accent);
  }
  .shadows {
    left: 6px;
  }
  .highlights {
    right: 6px;
  }
  .space {
    top: 4px;
    bottom: auto;
    right: 6px;
  }
</style>
