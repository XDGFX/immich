<script lang="ts">
  // Immich fork: everything masking mode draws on the photo: the overlay, the pins, a gradient's
  // guides and handles, and the brush's cursor. It lies over the photo the preview shows (the frame)
  // and works in the turned photograph's pixels at screen scale, which mask-view.ts maps to and from
  // the frame, so guides sit where the crop puts them and are clipped to the photo.
  import { type Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { paintMask, rasterView } from '#lib/darkroom/mask-paint.ts';
  import { cropOf, fractions, longerEdge, photoPixels, screenToPhotoPixels, viewFor } from '#lib/darkroom/mask-view.ts';
  import {
    CLICK_GRADIENT,
    CLICK_SLOP,
    OVERLAY_COLOURS,
    OVERLAY_OPACITY,
    type MaskSession,
  } from '#lib/darkroom/masks.svelte.ts';
  import { RADIAL_FEATHER, brushRadius, pinOf, roundPt, type MaskComp, type Pt } from '@immich/edit-model';
  import { onMount } from 'svelte';

  let { darkroom, masking }: { darkroom: Darkroom; masking: MaskSession } = $props();

  type Linear = Extract<MaskComp, { kind: 'linear' }>;
  type Radial = Extract<MaskComp, { kind: 'radial' }>;

  let root = $state<HTMLElement>();
  let svg = $state<SVGSVGElement>();
  let overlayCanvas = $state<HTMLCanvasElement>();
  /** The photo's rectangle inside the stage, in CSS pixels. */
  let rect = $state({ x: 0, y: 0, width: 0, height: 0 });

  // The preview swaps its photo element when the engine is ready and resizes it with every frame.
  onMount(() => {
    const host = root!.parentElement!;
    const measure = () => {
      const photo = host.querySelector<HTMLElement>('[data-view="after"]');
      if (!photo || !root) {
        return;
      }
      sizes.observe(photo);
      const outer = root.getBoundingClientRect();
      const inner = photo.getBoundingClientRect();
      rect = { x: inner.left - outer.left, y: inner.top - outer.top, width: inner.width, height: inner.height };
    };
    const sizes = new ResizeObserver(measure);
    const swaps = new MutationObserver(measure);
    sizes.observe(host);
    swaps.observe(host, { childList: true, subtree: true });
    measure();
    return () => {
      sizes.disconnect();
      swaps.disconnect();
    };
  });

  const ready = $derived(rect.width > 0 && rect.height > 0);
  const view = $derived(viewFor(cropOf(darkroom.edit), { width: rect.width || 1, height: rect.height || 1 }));
  const raster = $derived(rasterView(view.crop, ready ? rect.width / rect.height : 1.5));

  const overlayMask = $derived(masking.masks.find((mask) => mask.id === masking.overlayMask) ?? null);
  const overlayColour = $derived(OVERLAY_COLOURS[masking.overlayColour]);
  $effect(() => {
    if (overlayCanvas && overlayMask) {
      paintMask(overlayCanvas, overlayMask, raster, { kind: 'overlay', colour: overlayColour });
    }
  });

  type Drag =
    | { kind: 'paint' }
    | { kind: 'new'; from: Pt }
    | { kind: 'move'; from: Pt; start: MaskComp }
    | { kind: 'linear-rotate'; start: Linear }
    | { kind: 'linear-a' | 'linear-b' | 'radial-x' | 'radial-y' | 'radial-rotate' | 'radial-feather' };
  let drag = $state.raw<Drag | null>(null);
  /** The pointer, in the turned photograph's pixels at screen scale. */
  let cursor = $state.raw<Pt | null>(null);

  const at = (event: { clientX: number; clientY: number }): Pt => {
    const box = svg!.getBoundingClientRect();
    return screenToPhotoPixels(view, { x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const px = (point: Pt) => photoPixels(view, point);
  const frac = (point: Pt) => roundPt(fractions(view, point));
  const round = (value: number) => Math.round(value * 1e5) / 1e5;
  const degrees = (radians: number) => Math.round(((radians * 180) / Math.PI) * 100) / 100;
  const radians = (angle: number) => (angle * Math.PI) / 180;
  const plain = (comp: MaskComp) => $state.snapshot(comp) as MaskComp;

  const begin = (event: PointerEvent, next: Drag) => {
    event.stopPropagation();
    event.preventDefault();
    svg!.setPointerCapture(event.pointerId);
    drag = next;
  };

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    masking.alt = event.altKey;
    masking.shift = event.shiftKey;
    const point = at(event);
    if (masking.brushing) {
      if (masking.startStroke(frac(point))) {
        begin(event, { kind: 'paint' });
      }
    } else if (masking.tool && masking.startGradient(frac(point))) {
      begin(event, { kind: 'new', from: point });
    }
  };

  const reshape = (active: Drag, point: Pt, event: PointerEvent) => {
    masking.shape((comp) => {
      if (active.kind === 'new') {
        if (comp.kind === 'linear') {
          comp.b = frac(point);
        } else if (comp.kind === 'radial') {
          // Drawn from the centre; Shift keeps it a circle on screen.
          const rx = Math.abs(point.x - active.from.x);
          const ry = event.shiftKey ? rx : Math.abs(point.y - active.from.y);
          comp.rx = round(rx / view.photo.width);
          comp.ry = round(ry / view.photo.height);
        }
        return;
      }
      if (active.kind === 'move') {
        const from = fractions(view, active.from);
        const to = fractions(view, point);
        const shift = (start: Pt) => roundPt({ x: start.x + to.x - from.x, y: start.y + to.y - from.y });
        if (comp.kind === 'linear' && active.start.kind === 'linear') {
          comp.a = shift(active.start.a);
          comp.b = shift(active.start.b);
        } else if (comp.kind === 'radial' && active.start.kind === 'radial') {
          comp.c = shift(active.start.c);
        }
        return;
      }
      if (comp.kind === 'linear') {
        switch (active.kind) {
          case 'linear-a': {
            comp.a = frac(point);
            break;
          }
          case 'linear-b': {
            comp.b = frac(point);
            break;
          }
          case 'linear-rotate': {
            // Turns both ends about the middle, so the middle line points at the pointer.
            const a = px(active.start.a);
            const b = px(active.start.b);
            const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const half = Math.hypot(a.x - middle.x, a.y - middle.y);
            const turn = Math.atan2(point.y - middle.y, point.x - middle.x) + Math.PI / 2;
            const offset = { x: Math.cos(turn) * half, y: Math.sin(turn) * half };
            comp.a = frac({ x: middle.x - offset.x, y: middle.y - offset.y });
            comp.b = frac({ x: middle.x + offset.x, y: middle.y + offset.y });
            break;
          }
          default: {
            break;
          }
        }
        return;
      }
      if (comp.kind === 'radial') {
        const centre = px(comp.c);
        const turn = radians(comp.angle);
        const along = (axis: number) =>
          Math.abs((point.x - centre.x) * Math.cos(axis) + (point.y - centre.y) * Math.sin(axis));
        switch (active.kind) {
          case 'radial-x': {
            comp.rx = round(along(turn) / view.photo.width);
            break;
          }
          case 'radial-y': {
            comp.ry = round(along(turn + Math.PI / 2) / view.photo.height);
            break;
          }
          case 'radial-rotate': {
            comp.angle = degrees(Math.atan2(point.y - centre.y, point.x - centre.x) + Math.PI / 2);
            break;
          }
          case 'radial-feather': {
            const share = along(turn) / Math.max(1e-6, comp.rx * view.photo.width);
            comp.feather = Math.round(Math.min(RADIAL_FEATHER.max, Math.max(RADIAL_FEATHER.min, 100 * (1 - share))));
            break;
          }
          default: {
            break;
          }
        }
      }
    });
  };

  const onMove = (event: PointerEvent) => {
    const point = at(event);
    cursor = point;
    if (!drag) {
      return;
    }
    if (drag.kind === 'paint') {
      // Every position the pointer passed through since the last frame, so a fast stroke stays smooth.
      const passed = event.getCoalescedEvents?.() ?? [];
      for (const each of passed.length > 0 ? passed : [event]) {
        masking.extendStroke(frac(at(each)));
      }
      return;
    }
    reshape(drag, point, event);
  };

  const onUp = () => {
    const ended = drag;
    if (!ended) {
      return;
    }
    drag = null;
    if (ended.kind === 'paint') {
      masking.endStroke();
    } else if (ended.kind === 'new') {
      masking.endGradient((comp) => {
        if (comp.kind === 'linear' && Math.hypot(comp.b.x - comp.a.x, comp.b.y - comp.a.y) < CLICK_SLOP) {
          comp.b = roundPt({ x: comp.a.x, y: comp.a.y + CLICK_GRADIENT });
        } else if (comp.kind === 'radial' && Math.max(comp.rx, comp.ry) < CLICK_SLOP) {
          const radius = (CLICK_GRADIENT / 2) * longerEdge(view);
          comp.rx = round(radius / view.photo.width);
          comp.ry = round(radius / view.photo.height);
        }
      });
    } else {
      masking.endShape();
    }
  };

  /** A wheel listener that may stop the page scrolling under the brush. */
  const wheel = (node: SVGSVGElement) => {
    const onWheel = (event: WheelEvent) => {
      // Shift turns a mouse wheel sideways on some systems.
      const delta = event.deltaY || event.deltaX;
      if (masking.scroll(delta, { shift: event.shiftKey, lines: event.deltaMode === 1 })) {
        event.preventDefault();
      }
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return { destroy: () => node.removeEventListener('wheel', onWheel) };
  };

  // The editor stops every key at the window, and Svelte skips a handler once propagation has
  // stopped, so the modifiers are heard by listeners of the stage's own.
  onMount(() => {
    const modifiers = (event: KeyboardEvent) => {
      masking.alt = event.altKey;
      masking.shift = event.shiftKey;
    };
    const released = () => {
      masking.alt = false;
      masking.shift = false;
    };
    addEventListener('keydown', modifiers, true);
    addEventListener('keyup', modifiers, true);
    addEventListener('blur', released);
    return () => {
      removeEventListener('keydown', modifiers, true);
      removeEventListener('keyup', modifiers, true);
      removeEventListener('blur', released);
      released();
    };
  });

  const FAR = 1e5;
  /** A long line through a point, square to a→b, in the turned photograph's pixels. */
  const acrossLine = (comp: Linear) => {
    const a = px(comp.a);
    const b = px(comp.b);
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const normal = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    return (point: Pt) => {
      const through = px(point);
      return {
        x1: through.x - normal.x * FAR,
        y1: through.y - normal.y * FAR,
        x2: through.x + normal.x * FAR,
        y2: through.y + normal.y * FAR,
      };
    };
  };

  const radial = (comp: Radial) => {
    const centre = px(comp.c);
    const rx = comp.rx * view.photo.width;
    const ry = comp.ry * view.photo.height;
    const cos = Math.cos(radians(comp.angle));
    const sin = Math.sin(radians(comp.angle));
    const inner = rx * (1 - comp.feather / 100);
    return {
      centre,
      rx,
      ry,
      x: { x: centre.x + rx * cos, y: centre.y + rx * sin },
      y: { x: centre.x - ry * sin, y: centre.y + ry * cos },
      rotate: { x: centre.x + (ry + 22) * sin, y: centre.y - (ry + 22) * cos },
      feather: { x: centre.x - inner * cos, y: centre.y - inner * sin },
    };
  };

  const brushPixels = $derived(brushRadius(masking.settings.size) * longerEdge(view));
  const transform = $derived(`matrix(${view.matrix.join(' ')})`);
  const selected = $derived(masking.comp);
  /** A gradient's handles show with the tool put down, and while it is first dragged out. */
  const handles = $derived(selected && selected.kind !== 'brush' && (masking.tool === null || drag?.kind === 'new'));

  /** Lightroom's three lines: full effect, half way, none. */
  const linearGuide = $derived.by(() => {
    if (!handles || selected?.kind !== 'linear') {
      return null;
    }
    const middle = { x: (selected.a.x + selected.b.x) / 2, y: (selected.a.y + selected.b.y) / 2 };
    const across = acrossLine(selected);
    return {
      id: selected.id,
      full: across(selected.a),
      half: across(middle),
      none: across(selected.b),
      pin: px(middle),
    };
  });

  const radialGuide = $derived.by(() => {
    if (!handles || selected?.kind !== 'radial') {
      return null;
    }
    return { id: selected.id, angle: selected.angle, core: 1 - selected.feather / 100, ...radial(selected) };
  });

  /** The pins that pick: one for each component of the selected mask, one for each other mask. */
  const pins = $derived.by(() => {
    if (drag) {
      return [];
    }
    const shown: {
      key: string;
      mask: string;
      comp?: string;
      selected: boolean;
      other: boolean;
      x: number;
      y: number;
    }[] = [];
    for (const mask of masking.masks) {
      const own = mask.id === masking.selectedMask;
      for (const comp of own ? mask.comps : mask.comps.slice(0, 1)) {
        const where = pinOf(comp);
        // The selected gradient's own pin is its move handle.
        if (!where || (own && handles && comp.id === masking.selectedComp)) {
          continue;
        }
        shown.push({
          key: own ? comp.id : mask.id,
          mask: mask.id,
          comp: own ? comp.id : undefined,
          selected: own && comp.id === masking.selectedComp,
          other: !own,
          ...px(where),
        });
      }
    }
    return shown;
  });

  /** Starts a drag that needs the gradient as it was when it began. */
  const beginWith = (event: PointerEvent, kind: 'move' | 'linear-rotate') => {
    const comp = masking.comp;
    if (!comp) {
      return;
    }
    if (kind === 'move') {
      begin(event, { kind, from: at(event), start: plain(comp) });
    } else if (comp.kind === 'linear') {
      begin(event, { kind, start: plain(comp) as Linear });
    }
  };
</script>

<div
  class="mask-stage"
  bind:this={root}
  data-testid="darkroom-mask-stage"
  data-tool={masking.shownTool ?? ''}
  data-erasing={masking.erasing}
  data-operation={masking.op}
  data-overlay={masking.overlayMask ?? ''}
  data-overlay-colour={overlayColour}
  data-overlay-opacity={OVERLAY_OPACITY}
  data-brush-size={masking.settings.size}
  data-brush-feather={masking.settings.feather}
>
  {#if ready}
    <div
      class="frame"
      style:left={`${rect.x}px`}
      style:top={`${rect.y}px`}
      style:width={`${rect.width}px`}
      style:height={`${rect.height}px`}
    >
      {#if overlayMask}
        <canvas
          class="overlay"
          bind:this={overlayCanvas}
          width={raster.width}
          height={raster.height}
          style:opacity={OVERLAY_OPACITY}
          data-testid="darkroom-mask-overlay"
        ></canvas>
      {/if}

      <svg
        bind:this={svg}
        class="surface"
        class:painting={masking.brushing}
        class:drawing={masking.tool === 'linear' || masking.tool === 'radial'}
        width={rect.width}
        height={rect.height}
        role="presentation"
        data-testid="darkroom-mask-surface"
        use:wheel
        onpointerdown={onDown}
        onpointermove={onMove}
        onpointerup={onUp}
        onpointercancel={onUp}
        onpointerleave={() => (cursor = null)}
      >
        <g {transform}>
          {#if linearGuide}
            <g class="guide" data-testid="darkroom-mask-guide" data-kind="linear">
              <line {...linearGuide.full} /><line {...linearGuide.half} class="mid" /><line {...linearGuide.none} />
            </g>
            <line
              {...linearGuide.full}
              class="grab"
              role="presentation"
              data-handle="linear-a"
              onpointerdown={(event) => begin(event, { kind: 'linear-a' })}
            />
            <line
              {...linearGuide.none}
              class="grab"
              role="presentation"
              data-handle="linear-b"
              onpointerdown={(event) => begin(event, { kind: 'linear-b' })}
            />
            <line
              {...linearGuide.half}
              class="grab rotate"
              role="presentation"
              data-handle="linear-rotate"
              onpointerdown={(event) => beginWith(event, 'linear-rotate')}
            />
            <circle
              class="pin on"
              cx={linearGuide.pin.x}
              cy={linearGuide.pin.y}
              r="7"
              role="presentation"
              data-pin={linearGuide.id}
              data-handle="move"
              onpointerenter={() => (masking.hoverMask = masking.selectedMask)}
              onpointerleave={() => (masking.hoverMask = null)}
              onpointerdown={(event) => beginWith(event, 'move')}
            />
          {:else if radialGuide}
            <g
              class="guide"
              data-testid="darkroom-mask-guide"
              data-kind="radial"
              transform={`translate(${radialGuide.centre.x} ${radialGuide.centre.y}) rotate(${radialGuide.angle})`}
            >
              <ellipse rx={radialGuide.rx} ry={radialGuide.ry} />
              <ellipse rx={radialGuide.rx * radialGuide.core} ry={radialGuide.ry * radialGuide.core} class="inner" />
            </g>
            <line
              class="guide-thin"
              x1={radialGuide.centre.x}
              y1={radialGuide.centre.y}
              x2={radialGuide.rotate.x}
              y2={radialGuide.rotate.y}
            />
            <circle
              class="handle"
              cx={radialGuide.x.x}
              cy={radialGuide.x.y}
              r="5"
              role="presentation"
              data-handle="radial-x"
              onpointerdown={(event) => begin(event, { kind: 'radial-x' })}
            />
            <circle
              class="handle"
              cx={radialGuide.y.x}
              cy={radialGuide.y.y}
              r="5"
              role="presentation"
              data-handle="radial-y"
              onpointerdown={(event) => begin(event, { kind: 'radial-y' })}
            />
            <circle
              class="handle rot"
              cx={radialGuide.rotate.x}
              cy={radialGuide.rotate.y}
              r="5"
              role="presentation"
              data-handle="radial-rotate"
              onpointerdown={(event) => begin(event, { kind: 'radial-rotate' })}
            />
            <circle
              class="handle feather"
              cx={radialGuide.feather.x}
              cy={radialGuide.feather.y}
              r="4"
              role="presentation"
              data-handle="radial-feather"
              onpointerdown={(event) => begin(event, { kind: 'radial-feather' })}
            />
            <circle
              class="pin on"
              cx={radialGuide.centre.x}
              cy={radialGuide.centre.y}
              r="7"
              role="presentation"
              data-pin={radialGuide.id}
              data-handle="move"
              onpointerenter={() => (masking.hoverMask = masking.selectedMask)}
              onpointerleave={() => (masking.hoverMask = null)}
              onpointerdown={(event) => beginWith(event, 'move')}
            />
          {/if}

          <!-- Pins: one for each component of the selected mask, one for each other mask. -->
          {#each pins as pin (pin.key)}
            <circle
              class="pin"
              class:on={pin.selected}
              class:other={pin.other}
              cx={pin.x}
              cy={pin.y}
              r="6"
              role="presentation"
              data-pin={pin.key}
              onpointerenter={() => (masking.hoverMask = pin.mask)}
              onpointerleave={() => (masking.hoverMask = null)}
              onpointerdown={(event) => {
                event.stopPropagation();
                masking.hoverMask = null;
                masking.select(pin.mask, pin.comp);
              }}
            />
          {/each}

          {#if masking.brushing && cursor}
            <g class="brush-cursor" transform={`translate(${cursor.x} ${cursor.y})`} data-testid="darkroom-mask-cursor">
              <circle r={brushPixels} />
              <circle r={brushPixels * (1 - masking.settings.feather / 100)} class="inner" />
              <line x1="-4" x2="4" y1="0" y2="0" />
              {#if !masking.erasing}<line x1="0" x2="0" y1="-4" y2="4" />{/if}
            </g>
          {/if}
        </g>
      </svg>
    </div>
  {/if}
</div>

<style>
  .mask-stage {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .frame {
    position: absolute;
    overflow: hidden;
  }
  .overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .surface {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: auto;
    touch-action: none;
  }
  .surface.painting {
    cursor: none;
  }
  .surface.drawing {
    cursor: crosshair;
  }
  .guide line,
  .guide ellipse,
  .guide-thin {
    fill: none;
    stroke: rgb(255 255 255 / 0.85);
    stroke-width: 1;
    filter: drop-shadow(0 0 1px rgb(0 0 0 / 0.9));
    pointer-events: none;
  }
  .guide .mid {
    stroke-dasharray: 5 4;
  }
  .guide .inner {
    stroke-dasharray: 3 4;
    stroke: rgb(255 255 255 / 0.55);
  }
  .grab {
    stroke: transparent;
    stroke-width: 14;
    cursor: grab;
  }
  .grab.rotate {
    cursor: alias;
  }
  .pin {
    fill: rgb(0 0 0 / 0.55);
    stroke: #fff;
    stroke-width: 1.5;
    cursor: pointer;
  }
  .pin.on {
    fill: var(--accent);
    cursor: move;
  }
  .pin.other {
    fill: rgb(255 255 255 / 0.2);
    stroke: rgb(255 255 255 / 0.7);
  }
  .handle {
    fill: #fff;
    stroke: rgb(0 0 0 / 0.6);
    cursor: ew-resize;
  }
  .handle.rot {
    fill: rgb(0 0 0 / 0.55);
    stroke: #fff;
    cursor: alias;
  }
  .handle.feather {
    fill: rgb(0 0 0 / 0.55);
    stroke: rgb(255 255 255 / 0.8);
    stroke-dasharray: 2 2;
  }
  .brush-cursor circle,
  .brush-cursor line {
    fill: none;
    stroke: #fff;
    stroke-width: 1;
    filter: drop-shadow(0 0 1px rgb(0 0 0 / 0.9));
    pointer-events: none;
  }
  .brush-cursor .inner {
    stroke-dasharray: 2 3;
  }
</style>
