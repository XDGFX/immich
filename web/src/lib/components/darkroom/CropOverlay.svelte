<script lang="ts">
  // Immich fork: crop mode's frame over the whole photograph, as Lightroom shows it. The frame stays
  // upright on screen and the photograph turns under it by the straighten angle; the quarter turns
  // and mirror are shown too. Edges and corners resize, the inside moves; the thirds show while dragging.
  import type { CropSession } from '#lib/darkroom/crop-mode.svelte.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { limit, move, ratioOf, resize, type Frame, type Handle } from '@immich/edit-model';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { t } from 'svelte-i18n';

  let {
    asset,
    session,
    pixels,
  }: {
    asset: AssetResponseDto;
    session: CropSession;
    /** The preview's last frame, uncropped; without one, Immich's unedited preview is shown. */
    pixels?: Pixels;
  } = $props();

  /** Room around the turned photograph, in screen pixels. */
  const MARGIN = 28;
  const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  let width = $state(0);
  let height = $state(0);
  let dragging = $state(false);

  const src = $derived(
    getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash, edited: false }),
  );
  const usePixels = $derived(!!pixels && pixels.pixels.length === pixels.width * pixels.height * 4);

  const crop = $derived(session.crop);
  const aspect = $derived(session.aspect);
  const frame = $derived(session.frame);
  const cos = $derived(Math.cos((crop.angle * Math.PI) / 180));
  const sin = $derived(Math.sin((crop.angle * Math.PI) / 180));
  // The turned photograph, turned back by the angle so the frame is upright: its bounding box, in photograph heights.
  const boxWidth = $derived(aspect * Math.abs(cos) + Math.abs(sin));
  const boxHeight = $derived(aspect * Math.abs(sin) + Math.abs(cos));
  /** Screen pixels per photograph height. */
  const scale = $derived(Math.max(1, Math.min((width - 2 * MARGIN) / boxWidth, (height - 2 * MARGIN) / boxHeight)));
  // The frame's centre from the photograph's, turned back by the angle, in photograph heights.
  const offsetX = $derived((frame.cx - 0.5) * aspect * cos + (frame.cy - 0.5) * sin);
  const offsetY = $derived(-(frame.cx - 0.5) * aspect * sin + (frame.cy - 0.5) * cos);
  const box = $derived({
    width: frame.w * aspect * scale,
    height: frame.h * scale,
    left: width / 2 + offsetX * scale - (frame.w * aspect * scale) / 2,
    top: height / 2 + offsetY * scale - (frame.h * scale) / 2,
  });
  const odd = $derived(crop.quarterTurns % 2 === 1);

  const paint = (canvas: HTMLCanvasElement, source: Pixels | undefined) => {
    const update = (next: Pixels | undefined) => {
      if (!next) {
        return;
      }
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(next.pixels), next.width, next.height), 0, 0);
    };
    update(source);
    return { update };
  };

  $effect(() => {
    if (usePixels && pixels!.height > 0) {
      session.photoAspect = pixels!.width / pixels!.height;
    }
  });

  const onload = (event: Event) => {
    const image = event.currentTarget as HTMLImageElement;
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      session.photoAspect = image.naturalWidth / image.naturalHeight;
    }
  };

  /** Follows the pointer from `event`, building each frame from the one the drag began with. */
  const drag = (event: PointerEvent, next: (base: Frame, dx: number, dy: number) => (t: number) => Frame) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const base = session.frame;
    const rule = session.rule;
    const { clientX, clientY } = event;
    dragging = true;
    const onmove = (moveEvent: PointerEvent) => {
      const at = next(base, (moveEvent.clientX - clientX) / scale, (moveEvent.clientY - clientY) / scale);
      session.drag(limit(at, rule));
    };
    const stop = () => {
      removeEventListener('pointermove', onmove);
      removeEventListener('pointerup', stop);
      removeEventListener('pointercancel', stop);
      dragging = false;
      session.dragEnd();
    };
    addEventListener('pointermove', onmove);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
  };

  const resizeFrom = (handle: Handle) => (event: PointerEvent) =>
    drag(event, (base, dx, dy) => (t) => resize(base, aspect, handle, dx * t, dy * t, session.locked));
  const moveFrom = (event: PointerEvent) => drag(event, (base, dx, dy) => (t) => move(base, aspect, dx * t, dy * t));
</script>

<div
  class="crop"
  data-testid="darkroom-crop"
  bind:clientWidth={width}
  bind:clientHeight={height}
  role="presentation"
>
  {#if width > 0}
    <div
      class="photo"
      style:width="{aspect * scale}px"
      style:height="{scale}px"
      style:transform="translate(-50%, -50%) rotate({-crop.angle}deg)"
    >
      <div
        class="oriented"
        style:width="{(odd ? 1 : aspect) * scale}px"
        style:height="{(odd ? aspect : 1) * scale}px"
        style:transform="translate(-50%, -50%) scaleX({crop.mirror ? -1 : 1}) rotate({crop.quarterTurns * 90}deg)"
        data-testid="darkroom-crop-photo"
        data-turns={crop.quarterTurns}
        data-mirror={crop.mirror}
      >
        {#if usePixels}
          <canvas use:paint={pixels}></canvas>
        {:else}
          <img {src} alt={asset.originalFileName} draggable="false" {onload} />
        {/if}
      </div>
    </div>
    <div
      class="frame"
      class:dragging
      style:left="{box.left}px"
      style:top="{box.top}px"
      style:width="{box.width}px"
      style:height="{box.height}px"
      role="application"
      aria-label={$t('darkroom_crop_frame')}
      data-testid="darkroom-crop-frame"
      data-ratio={ratioOf(frame, aspect).toFixed(4)}
      data-angle={crop.angle}
      data-left={crop.left}
      data-top={crop.top}
      data-right={crop.right}
      data-bottom={crop.bottom}
      onpointerdown={moveFrom}
    >
      {#if dragging}
        <span class="third v1"></span><span class="third v2"></span><span class="third h1"></span><span
          class="third h2"
        ></span>
      {/if}
      {#each HANDLES as handle (handle)}
        <button
          type="button"
          class="handle {handle}"
          aria-label={$t('darkroom_crop_handle', { values: { handle } })}
          data-handle={handle}
          onpointerdown={resizeFrom(handle)}
        ></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .crop {
    position: absolute;
    inset: 0;
    z-index: 2;
    overflow: hidden;
    background: var(--stage);
    touch-action: none;
    user-select: none;
  }
  .photo {
    position: absolute;
    top: 50%;
    left: 50%;
  }
  .oriented {
    position: absolute;
    top: 50%;
    left: 50%;
  }
  .oriented > :global(*) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .frame {
    position: absolute;
    box-shadow:
      0 0 0 1px rgb(255 255 255 / 0.85),
      0 0 0 100vmax rgb(0 0 0 / 0.6);
    cursor: move;
  }
  .third {
    position: absolute;
    background: rgb(255 255 255 / 0.45);
  }
  .third.v1,
  .third.v2 {
    top: 0;
    bottom: 0;
    width: 1px;
  }
  .third.v1 {
    left: 33.333%;
  }
  .third.v2 {
    left: 66.667%;
  }
  .third.h1,
  .third.h2 {
    left: 0;
    right: 0;
    height: 1px;
  }
  .third.h1 {
    top: 33.333%;
  }
  .third.h2 {
    top: 66.667%;
  }
  .handle {
    position: absolute;
    width: 18px;
    height: 18px;
    margin: -9px 0 0 -9px;
  }
  .handle::after {
    content: '';
    position: absolute;
    inset: 6px;
    background: var(--ink);
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.5);
  }
  .handle.n,
  .handle.s {
    left: 50%;
    cursor: ns-resize;
  }
  .handle.e,
  .handle.w {
    top: 50%;
    cursor: ew-resize;
  }
  .handle.n,
  .handle.nw,
  .handle.ne {
    top: 0;
  }
  .handle.s,
  .handle.sw,
  .handle.se {
    top: 100%;
  }
  .handle.w,
  .handle.nw,
  .handle.sw {
    left: 0;
  }
  .handle.e,
  .handle.ne,
  .handle.se {
    left: 100%;
  }
  .handle.nw,
  .handle.se {
    cursor: nwse-resize;
  }
  .handle.ne,
  .handle.sw {
    cursor: nesw-resize;
  }
</style>
