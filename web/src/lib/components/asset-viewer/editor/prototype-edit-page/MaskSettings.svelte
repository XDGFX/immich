<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#22). The right panel in masking mode, the same in every
  // layout: the selected component's settings (brush A, B and Erase; a gradient's feather and
  // invert), the overlay, then the mask's amount and Lightroom's local sliders.
  import CuratedSlider from './CuratedSlider.svelte';
  import {
    ADJ_GROUPS,
    KIND_NAME,
    maskState as ms,
    OVERLAY_COLOURS,
    type BrushName,
    type OverlayMode,
  } from './mask-state.svelte.ts';

  const BRUSHES: { k: BrushName; label: string }[] = [
    { k: 'A', label: 'A' },
    { k: 'B', label: 'B' },
    { k: 'erase', label: 'Erase' },
  ];
  const OVERLAYS: { k: OverlayMode; label: string }[] = [
    { k: 'colour', label: 'Colour' },
    { k: 'black', label: 'On black' },
    { k: 'white', label: 'On white' },
    { k: 'off', label: 'Off' },
  ];
  const ctl = (key: string, label: string, min: number, max: number, step?: number) => ({ key, label, min, max, step });
  let open = $state<Record<string, boolean>>({ Light: true, Colour: true, Effects: false, Detail: false });

  const brushing = $derived(ms.tool === 'brush' || ms.comp?.kind === 'brush');
  const settings = $derived(ms.brushes[ms.brush]);
</script>

<div class="ms">
  {#if ms.tool && ms.tool !== 'brush'}
    <p class="hint">
      Drag on the photo to place the {KIND_NAME[ms.tool].toLowerCase()}{#if ms.pendingOp && ms.pendingOp !== 'new' && ms.mask}
        , {ms.pendingOp === 'add' ? 'adding to' : ms.pendingOp === 'subtract' ? 'subtracting from' : 'intersecting with'}
        {ms.mask.name}{/if}. Esc cancels.
    </p>
  {/if}

  {#if brushing}
    <section>
      <div class="head"><span class="title">Brush</span></div>
      <div class="seg" role="radiogroup" aria-label="Brush">
        {#each BRUSHES as b (b.k)}
          <button
            type="button"
            role="radio"
            aria-checked={ms.brush === b.k}
            class:on={ms.brush === b.k || (b.k === 'erase' && ms.altErase)}
            onclick={() => {
              ms.brush = b.k;
              ms.tool = 'brush';
            }}>{b.label}</button
          >
        {/each}
      </div>
      <CuratedSlider control={ctl('size', 'Size', 1, 100)} value={settings.size} onset={(v) => (settings.size = v)} />
      <CuratedSlider control={ctl('feather', 'Feather', 0, 100)} value={settings.feather} onset={(v) => (settings.feather = v)} />
      <CuratedSlider control={ctl('flow', 'Flow', 1, 100)} value={settings.flow} onset={(v) => (settings.flow = v)} />
      <CuratedSlider control={ctl('density', 'Density', 1, 100)} value={settings.density} onset={(v) => (settings.density = v)} />
      <p class="note">Alt to erase. Scroll or [ ] for size, ⇧ for feather.</p>
    </section>
  {:else if ms.comp?.kind === 'radial'}
    {@const c = ms.comp}
    <section>
      <div class="head"><span class="title">Radial gradient</span></div>
      <CuratedSlider
        control={ctl('feather', 'Feather', 0, 100)}
        value={c.feather}
        onset={(v) => (c.feather = v)}
        ondone={() => ms.commit('Radial feather')}
      />
    </section>
  {/if}

  {#if ms.comp}
    {@const c = ms.comp}
    <button
      type="button"
      class="switch"
      role="switch"
      aria-checked={c.invert}
      onclick={() => {
        c.invert = !c.invert;
        ms.commit('Invert component');
      }}
    >
      <span>Invert {KIND_NAME[c.kind].toLowerCase()}</span>
      <span class="sw" class:on={c.invert}><span class="knob"></span></span>
    </button>
  {/if}

  <section>
    <div class="head"><span class="title">Overlay</span><span class="note">O, ⇧O colour</span></div>
    <div class="seg" role="radiogroup" aria-label="Overlay">
      {#each OVERLAYS as o (o.k)}
        <button type="button" role="radio" aria-checked={ms.overlay === o.k} class:on={ms.overlay === o.k} onclick={() => (ms.overlay = o.k)}
          >{o.label}</button
        >
      {/each}
    </div>
    <div class="row">
      {#each OVERLAY_COLOURS as col, i (col)}
        <button
          type="button"
          class="dot"
          class:on={ms.overlayColour === i}
          style:background={col}
          aria-label={`Overlay colour ${i + 1}`}
          onclick={() => {
            ms.overlayColour = i;
            ms.overlay = 'colour';
          }}
        ></button>
      {/each}
      <span class="spacer"></span>
      <label class="check"><input type="checkbox" bind:checked={ms.autoOverlay} /> Only while drawing</label>
      <label class="check"><input type="checkbox" bind:checked={ms.pins} /> Pins (H)</label>
    </div>
    <CuratedSlider
      control={ctl('opacity', 'Overlay opacity', 0, 100)}
      value={ms.overlayOpacity}
      onset={(v) => (ms.overlayOpacity = v)}
    />
  </section>

  {#if ms.mask}
    {@const m = ms.mask}
    <section>
      <div class="head">
        <span class="title">{m.name}</span>
        <button type="button" class="ghost" onclick={() => ms.resetAdj()}>Reset</button>
      </div>
      <CuratedSlider
        control={ctl('amount', 'Amount', 0, 200)}
        value={m.amount - 100}
        onset={(v) => (m.amount = v + 100)}
        ondone={() => ms.commit('Mask amount')}
      />
    </section>
    {#each ADJ_GROUPS as g (g.label)}
      <section>
        <button type="button" class="head fold" onclick={() => (open[g.label] = !open[g.label])}>
          <span class="title">{g.label}</span><span class="chev" class:open={open[g.label]}>▸</span>
        </button>
        {#if open[g.label]}
          {#each g.controls as c (c.key)}
            <CuratedSlider
              control={c}
              value={m.adj[c.key]}
              onset={(v) => ms.setAdj(c.key, v)}
              ondone={() => ms.commit(`Mask ${c.label.toLowerCase()}`)}
            />
          {/each}
        {/if}
      </section>
    {/each}
  {:else if !ms.tool}
    <p class="note pad">Pick a tool to start a mask. K brush, M linear, ⇧M radial.</p>
  {/if}
</div>

<style>
  .ms {
    display: flex;
    flex-direction: column;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px var(--pad, 22px);
    border-bottom: 1px solid var(--line);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }
  .title {
    font-size: var(--title-size, 14px);
    font-weight: var(--title-weight, 600);
    color: var(--ink);
  }
  .note {
    color: var(--muted);
    font-size: 12px;
  }
  .pad {
    padding: 16px var(--pad, 22px);
  }
  .hint {
    margin: 12px var(--pad, 22px) 0;
    padding: 8px 10px;
    border-left: 2px solid var(--accent);
    background: var(--raised, #161616);
    color: var(--ink);
  }
  .seg {
    display: flex;
    padding: 2px;
    border-radius: var(--r-sm, 4px);
    background: var(--raised, #161616);
  }
  .seg button {
    flex: 1;
    padding: 5px 0;
    color: var(--muted);
    border-radius: var(--r-xs, 3px);
  }
  .seg button.on {
    color: var(--ink);
    background: #2a2a2a;
    box-shadow: inset 0 -1px 0 var(--accent);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .spacer {
    flex: 1;
  }
  .dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    outline: 1px solid rgb(255 255 255 / 0.2);
    outline-offset: 2px;
  }
  .dot.on {
    outline-color: var(--ink);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--muted);
    font-size: 12px;
  }
  .switch {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px var(--pad, 22px);
    border-bottom: 1px solid var(--line);
    color: var(--ink);
  }
  .sw {
    position: relative;
    width: 26px;
    height: 14px;
    border-radius: 999px;
    background: #333;
    transition: background 150ms;
  }
  .sw.on {
    background: var(--accent);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: #fff;
    transition: transform 150ms;
  }
  .sw.on .knob {
    transform: translateX(12px);
  }
  .ghost {
    color: var(--muted);
  }
  .ghost:hover {
    color: var(--ink);
  }
  .chev {
    color: var(--muted);
    transition: transform 150ms;
  }
  .chev.open {
    transform: rotate(90deg);
  }
</style>
