<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#22). Everything masks draw on the photo: each mask's local
  // adjustments (a filtered copy of the photo, cut out by the mask), the overlay, the pins, the
  // gradient handles and the brush cursor. Ignores crop and rotation: masks sit on the uncropped frame.
  import type { AssetResponseDto } from '@immich/sdk';
  import { previewUrl } from './media.ts';
  import {
    brushRadius,
    localFilter,
    maskState as ms,
    OVERLAY_COLOURS,
    pinOf,
    type Comp,
    type LinearComp,
    type Pt,
    type RadialComp,
  } from './mask-state.svelte.ts';
  import MaskCanvas from './MaskCanvas.svelte';
  import { protoEdit } from './prototype-state.svelte.ts';

  let { asset, interactive }: { asset: AssetResponseDto; interactive: boolean } = $props();

  const src = $derived(previewUrl(asset));
  let bw = $state(0);
  let bh = $state(0);
  // The photo's displayed rectangle inside this box (object-contain).
  const rect = $derived.by(() => {
    const a = protoEdit.imageAspect || 1.5;
    const w = bw / bh > a ? bh * a : bw;
    const h = w / a;
    return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
  });

  // The photo, decoded once, for the mask layers to paint from.
  let photo = $state<HTMLImageElement | null>(null);
  $effect(() => {
    const img = new Image();
    img.src = src;
    img.decode().then(
      () => (photo = img),
      () => {},
    );
  });

  const overlayId = $derived(interactive ? ms.overlayFor() : null);
  const overlayMask = $derived(ms.masks.find((m) => m.id === overlayId) ?? null);

  /* --- Pointer handling --------------------------------------------------------------------- */

  let svg = $state<SVGSVGElement>();
  let cursor = $state<Pt | null>(null);
  type Drag =
    | { kind: 'paint' }
    | { kind: 'new-linear' | 'new-radial'; from: Pt }
    | { kind: 'move'; from: Pt; orig: Comp }
    | { kind: 'linear-a' | 'linear-b' }
    | { kind: 'linear-rotate'; orig: LinearComp }
    | { kind: 'radial-x' | 'radial-y' | 'radial-rotate' };
  let drag = $state<Drag | null>(null);

  const toPt = (e: PointerEvent): Pt => {
    const r = svg!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const px = (p: Pt) => ({ x: p.x * rect.w, y: p.y * rect.h });

  function begin(e: PointerEvent, d: Drag) {
    e.stopPropagation();
    e.preventDefault();
    svg!.setPointerCapture(e.pointerId);
    drag = d;
    ms.busy = true;
    ms.overlayAwake = true;
  }

  function onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const p = toPt(e);
    ms.alt = e.altKey;
    ms.shift = e.shiftKey;
    if (ms.tool === 'brush') {
      // Paint or erase into the selected brush. Erasing anything else subtracts a new brush from it.
      const c = ms.comp;
      if (c?.kind === 'brush') {
        c.strokes.push({ ...ms.settings, erase: ms.erasing, pts: [p] });
      } else {
        const n = ms.place({ kind: 'brush', strokes: [] }, ms.erasing ? 'subtract' : 'add');
        if (n.kind === 'brush') n.strokes.push({ ...ms.settings, erase: false, pts: [p] });
      }
      begin(e, { kind: 'paint' });
    } else if (ms.tool === 'linear') {
      ms.place({ kind: 'linear', a: p, b: p }, ms.op);
      begin(e, { kind: 'new-linear', from: p });
    } else if (ms.tool === 'radial') {
      ms.place({ kind: 'radial', c: p, rx: 0.001, ry: 0.001, angle: 0, feather: 50 }, ms.op);
      begin(e, { kind: 'new-radial', from: p });
    }
  }

  function onMove(e: PointerEvent) {
    const p = toPt(e);
    cursor = p;
    if (!drag) return;
    const c = ms.comp;
    if (!c) return;
    if (drag.kind === 'paint' && c.kind === 'brush') {
      c.strokes.at(-1)?.pts.push(p);
    } else if (drag.kind === 'new-linear' && c.kind === 'linear') {
      c.b = p;
    } else if (drag.kind === 'new-radial' && c.kind === 'radial') {
      c.rx = Math.abs(p.x - drag.from.x);
      c.ry = e.shiftKey ? (c.rx * rect.w) / rect.h : Math.abs(p.y - drag.from.y);
    } else if (drag.kind === 'move') {
      const dx = p.x - drag.from.x;
      const dy = p.y - drag.from.y;
      const o = drag.orig;
      if (c.kind === 'linear' && o.kind === 'linear') {
        c.a = { x: o.a.x + dx, y: o.a.y + dy };
        c.b = { x: o.b.x + dx, y: o.b.y + dy };
      } else if (c.kind === 'radial' && o.kind === 'radial') {
        c.c = { x: o.c.x + dx, y: o.c.y + dy };
      }
    } else if (drag.kind === 'linear-a' && c.kind === 'linear') {
      c.a = p;
    } else if (drag.kind === 'linear-b' && c.kind === 'linear') {
      c.b = p;
    } else if (drag.kind === 'linear-rotate' && c.kind === 'linear') {
      // Spin a and b about the middle so the middle line points at the cursor.
      const o = drag.orig;
      const m = px({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 });
      const A = px(o.a);
      const half = Math.hypot(A.x - m.x, A.y - m.y);
      const q = px(p);
      const ang = Math.atan2(q.y - m.y, q.x - m.x) + Math.PI / 2;
      const ux = Math.cos(ang) * half;
      const uy = Math.sin(ang) * half;
      c.a = { x: (m.x - ux) / rect.w, y: (m.y - uy) / rect.h };
      c.b = { x: (m.x + ux) / rect.w, y: (m.y + uy) / rect.h };
    } else if (c.kind === 'radial' && (drag.kind === 'radial-x' || drag.kind === 'radial-y')) {
      // Distance from the centre along the ellipse's own axis.
      const C = px(c.c);
      const q = px(p);
      const ax = drag.kind === 'radial-x' ? c.angle : c.angle + Math.PI / 2;
      const d = Math.abs((q.x - C.x) * Math.cos(ax) + (q.y - C.y) * Math.sin(ax));
      if (drag.kind === 'radial-x') c.rx = d / rect.w;
      else c.ry = d / rect.h;
    } else if (drag.kind === 'radial-rotate' && c.kind === 'radial') {
      const C = px(c.c);
      const q = px(p);
      c.angle = Math.atan2(q.y - C.y, q.x - C.x) + Math.PI / 2;
    }
  }

  function onUp() {
    if (!drag) return;
    const c = ms.comp;
    const d = drag;
    drag = null;
    ms.busy = false;
    if (d.kind === 'new-linear' || d.kind === 'new-radial') {
      // A click with no drag gives Lightroom-ish defaults rather than an invisible gradient.
      if (c?.kind === 'linear' && Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y) < 0.01) c.b = { x: c.a.x, y: c.a.y + 0.2 };
      if (c?.kind === 'radial' && c.rx < 0.01) {
        c.rx = 0.15;
        c.ry = (0.15 * rect.w) / rect.h;
      }
      ms.commit(`Add ${c?.kind === 'linear' ? 'linear' : 'radial'} gradient`);
      ms.disarm();
    } else if (d.kind === 'paint') {
      ms.commit(ms.erasing ? 'Erase' : 'Brush stroke');
    } else {
      ms.commit('Move gradient');
    }
  }

  // Proportional to the scroll, so a trackpad's many small deltas move it gently.
  function onWheel(e: WheelEvent) {
    if (ms.tool !== 'brush') return;
    e.preventDefault();
    const s = ms.settings;
    const d = -e.deltaY * (e.deltaMode === 1 ? 1 : 0.025);
    if (e.shiftKey) s.feather = Math.min(100, Math.max(0, s.feather + d));
    else s.size = Math.min(100, Math.max(1, s.size + d));
  }

  function onKey(e: KeyboardEvent) {
    ms.alt = e.altKey;
    ms.shift = e.shiftKey;
  }

  /* --- Handle geometry ---------------------------------------------------------------------- */

  const BIG = 4000;
  /** A long line through p, perpendicular to a→b, in pixels. */
  function perp(p: Pt, c: LinearComp) {
    const A = px(c.a);
    const B = px(c.b);
    const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    const nx = -(B.y - A.y) / L;
    const ny = (B.x - A.x) / L;
    const P = px(p);
    return { x1: P.x - nx * BIG, y1: P.y - ny * BIG, x2: P.x + nx * BIG, y2: P.y + ny * BIG };
  }
  const radialPts = (c: RadialComp) => {
    const C = px(c.c);
    const rx = c.rx * rect.w;
    const ry = c.ry * rect.h;
    const cos = Math.cos(c.angle);
    const sin = Math.sin(c.angle);
    return {
      C,
      rx,
      ry,
      deg: (c.angle * 180) / Math.PI,
      xh: { x: C.x + rx * cos, y: C.y + rx * sin },
      yh: { x: C.x - ry * sin, y: C.y + ry * cos },
      rot: { x: C.x + (ry + 22) * sin, y: C.y - (ry + 22) * cos },
    };
  };
  const cursorR = $derived(brushRadius(ms.settings.size) * rect.w);
</script>

<svelte:window onkeydown={onKey} onkeyup={onKey} />

<div class="stage" bind:clientWidth={bw} bind:clientHeight={bh}>
  <div class="frame" style:left={`${rect.x}px`} style:top={`${rect.y}px`} style:width={`${rect.w}px`} style:height={`${rect.h}px`}>
    {#if !protoEdit.showBefore}
      {#each ms.masks as m (m.id)}
        {#if m.visible}
          <MaskCanvas
            mask={m}
            kind="layer"
            {photo}
            width={rect.w}
            height={rect.h}
            filter={`${protoEdit.filter()} ${localFilter(m)}`}
          />
        {/if}
      {/each}
    {/if}

    {#if overlayMask}
      <!-- Lightroom's overlay: the mask in a flat colour at half strength. -->
      <MaskCanvas
        mask={overlayMask}
        kind="overlay"
        colour={OVERLAY_COLOURS[ms.overlayColour]}
        opacity={0.5}
        width={rect.w}
        height={rect.h}
      />
    {/if}

    {#if interactive}
      <svg
        bind:this={svg}
        class="hit"
        class:painting={ms.tool === 'brush'}
        class:drawing={ms.tool === 'linear' || ms.tool === 'radial'}
        width={rect.w}
        height={rect.h}
        role="presentation"
        onpointerdown={onDown}
        onpointermove={onMove}
        onpointerup={onUp}
        onpointercancel={onUp}
        onpointerleave={() => (cursor = null)}
        onwheel={onWheel}
      >
        <!-- Handles for the selected gradient, when no tool is armed. -->
        {#if ms.comp && (ms.tool === null || drag?.kind === 'new-linear' || drag?.kind === 'new-radial')}
          {@const c = ms.comp}
          {#if c.kind === 'linear'}
            {@const mid = { x: (c.a.x + c.b.x) / 2, y: (c.a.y + c.b.y) / 2 }}
            {@const la = perp(c.a, c)}
            {@const lm = perp(mid, c)}
            {@const lb = perp(c.b, c)}
            <g class="guide">
              <line {...la} /><line {...lm} class="mid" /><line {...lb} />
            </g>
            <line {...la} class="grab" role="presentation" onpointerdown={(e) => begin(e, { kind: 'linear-a' })} />
            <line {...lb} class="grab" role="presentation" onpointerdown={(e) => begin(e, { kind: 'linear-b' })} />
            <line
              {...lm}
              class="grab rotate"
              role="presentation"
              onpointerdown={(e) => begin(e, { kind: 'linear-rotate', orig: JSON.parse(JSON.stringify(c)) })}
            />
            {@const P = px(mid)}
            <circle
              class="pin on"
              onpointerenter={() => (ms.hoverMask = ms.selMask)}
              onpointerleave={() => (ms.hoverMask = null)}
              cx={P.x}
              cy={P.y}
              r="7"
              role="presentation"
              onpointerdown={(e) => begin(e, { kind: 'move', from: toPt(e), orig: JSON.parse(JSON.stringify(c)) })}
            />
          {:else if c.kind === 'radial'}
            {@const g = radialPts(c)}
            <g class="guide" transform={`translate(${g.C.x} ${g.C.y}) rotate(${g.deg})`}>
              <ellipse rx={g.rx} ry={g.ry} />
              <ellipse rx={g.rx * (1 - c.feather / 100)} ry={g.ry * (1 - c.feather / 100)} class="inner" />
            </g>
            <line class="guide-thin" x1={g.C.x} y1={g.C.y} x2={g.rot.x} y2={g.rot.y} />
            <circle class="handle" cx={g.xh.x} cy={g.xh.y} r="5" role="presentation" onpointerdown={(e) => begin(e, { kind: 'radial-x' })} />
            <circle class="handle" cx={g.yh.x} cy={g.yh.y} r="5" role="presentation" onpointerdown={(e) => begin(e, { kind: 'radial-y' })} />
            <circle class="handle rot" cx={g.rot.x} cy={g.rot.y} r="5" role="presentation" onpointerdown={(e) => begin(e, { kind: 'radial-rotate' })} />
            <circle
              class="pin on"
              onpointerenter={() => (ms.hoverMask = ms.selMask)}
              onpointerleave={() => (ms.hoverMask = null)}
              cx={g.C.x}
              cy={g.C.y}
              r="7"
              role="presentation"
              onpointerdown={(e) => begin(e, { kind: 'move', from: toPt(e), orig: JSON.parse(JSON.stringify(c)) })}
            />
          {/if}
        {/if}

        <!-- Pins: one per component of the selected mask, one per other mask. -->
        {#if ms.pins && !drag}
          {#each ms.masks as m (m.id)}
            {#if m.id === ms.selMask}
              {#each m.comps as c (c.id)}
                {#if !(c.id === ms.selComp && c.kind !== 'brush' && ms.tool === null)}
                  {@const P = px(pinOf(c))}
                  <circle
                    class="pin"
                    class:on={c.id === ms.selComp}
                    onpointerenter={() => (ms.hoverMask = m.id)}
                    onpointerleave={() => (ms.hoverMask = null)}
                    cx={P.x}
                    cy={P.y}
                    r="6"
                    role="presentation"
                    onpointerdown={(e) => {
                      e.stopPropagation();
                      ms.select(m.id, c.id);
                    }}
                  />
                {/if}
              {/each}
            {:else if m.comps[0]}
              {@const P = px(pinOf(m.comps[0]))}
              <circle
                class="pin other"
                cx={P.x}
                cy={P.y}
                r="6"
                role="presentation"
                onpointerenter={() => (ms.hoverMask = m.id)}
                onpointerleave={() => (ms.hoverMask = null)}
                onpointerdown={(e) => {
                  e.stopPropagation();
                  ms.hoverMask = null;
                  ms.select(m.id);
                }}
              />
            {/if}
          {/each}
        {/if}

        {#if ms.tool === 'brush' && cursor}
          {@const P = px(cursor)}
          <g class="brush-cursor" transform={`translate(${P.x} ${P.y})`}>
            <circle r={cursorR} />
            <circle r={cursorR * (1 - ms.settings.feather / 100)} class="inner" />
            <line x1="-4" x2="4" y1="0" y2="0" />
            {#if !ms.erasing}<line x1="0" x2="0" y1="-4" y2="4" />{/if}
          </g>
        {/if}
      </svg>
    {/if}
  </div>
</div>

<style>
  .stage {
    position: absolute;
    inset: 28px;
    pointer-events: none;
  }
  .frame {
    position: absolute;
    overflow: hidden;
  }
  .hit {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    overflow: hidden;
    touch-action: none;
  }
  .hit.painting {
    cursor: none;
  }
  .hit.drawing {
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
    fill: var(--accent, #e0533d);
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
