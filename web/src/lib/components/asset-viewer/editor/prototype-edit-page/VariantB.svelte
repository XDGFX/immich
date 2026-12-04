<script lang="ts">
  // PROTOTYPE, throwaway. Round 2, variant B, "Darkroom": warm dark grey, small capitals,
  // instrument sliders with a zero tick, film stocks as the ends of film boxes, and the
  // shoot as a strip of negative with edge numbers.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import Slider from './Slider.svelte';
  import { thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit, type FilmStock } from './prototype-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const thumb = $derived(thumbUrl(asset));
  let open = $state<Record<string, boolean>>({ film: true, light: true });
  let shelf = $state(false);
  let historyOpen = $state(false);
  const stock = $derived(FILMS.find((f) => f.name === protoEdit.current.film) ?? FILMS[0]);
  const band: Record<FilmStock['kind'], string> = {
    colour: 'linear-gradient(90deg,#d9a426 0 60%,#b23a26 60%)',
    slide: 'linear-gradient(90deg,#2f6fa6 0 70%,#d7c9a8 70%)',
    mono: 'linear-gradient(90deg,#1c1c1c 0 55%,#d8d2c4 55%)',
    tungsten: 'linear-gradient(90deg,#3d7f86 0 65%,#c8b37a 65%)',
  };
  const FRAMES = Array.from({ length: 14 }, (_, i) => i);
  const CURRENT_FRAME = 5;
</script>

{#snippet filmBox(f: FilmStock, size: 'big' | 'small')}
  <span class={['box', size]}>
    {#if f.name === 'None'}
      <span class="box-none">no film</span>
    {:else}
      <span class="box-band" style:background={band[f.kind]}></span>
      <span class="box-iso">{f.iso}</span>
      <span class="box-name">{f.name.replace(/ \d+$/, '').toLowerCase()}</span>
    {/if}
  </span>
{/snippet}

<div class="room">
  <header class="top">
    <button type="button" class="ghost" onclick={onClose} aria-label="Close editor">✕</button>
    <span class="file">{asset.originalFileName}</span>
    <span class="spacer"></span>
    <div class="seg" role="group" aria-label="Compare">
      <button type="button" class:on={protoEdit.compare === 'single'} onclick={() => (protoEdit.compare = 'single')}
        >edit</button
      >
      <button type="button" class:on={protoEdit.compare === 'split'} onclick={() => (protoEdit.compare = 'split')}
        >split</button
      >
      <button
        type="button"
        class:on={protoEdit.compare === 'side'}
        onclick={() => (protoEdit.compare = 'side')}
        title="Y">side by side</button
      >
    </div>
    <button
      type="button"
      class="ghost"
      class:lit={protoEdit.showBefore}
      onclick={() => (protoEdit.showBefore = !protoEdit.showBefore)}
      title="\">before</button
    >
    <button type="button" class="ghost" onclick={() => protoEdit.undo()} title="⌘Z" aria-label="Undo">↶</button>
    <button type="button" class="ghost" onclick={() => protoEdit.redo()} title="⇧⌘Z" aria-label="Redo">↷</button>
    <button type="button" class="save" onclick={onClose}>save</button>
  </header>

  <div class="body">
    {#if !protoEdit.panelsHidden}
      <aside class="left">
        <h3>presets</h3>
        <div class="presets">
          {#each PRESETS as p (p.name)}
            <button
              type="button"
              class="preset"
              onmouseenter={() => (protoEdit.hoverPreset = p.name)}
              onmouseleave={() => (protoEdit.hoverPreset = null)}
              onfocus={() => (protoEdit.hoverPreset = p.name)}
              onblur={() => (protoEdit.hoverPreset = null)}
              onclick={() => protoEdit.applyPreset(p.name)}
            >
              <img
                src={thumb}
                alt=""
                style:filter={protoEdit.filter(protoEdit.withPreset(protoEdit.current, p.name), false)}
              />
              <span class="preset-name">
                {p.name.toLowerCase()}
                {#if p.name === DEFAULT_PRESET}<span class="mark" title="Default preset: applied to unedited photos"
                    >default</span
                  >{/if}
                {#if p.partial}<span class="mark dim" title="Sets only some controls">part</span>{/if}
              </span>
            </button>
          {/each}
        </div>
        <button type="button" class="link">save current as preset…</button>

        <button type="button" class="hist-head" onclick={() => (historyOpen = !historyOpen)}>
          <h3>history</h3>
          <span class="count">{protoEdit.cursor + 1}</span><span class="chev">{historyOpen ? '▾' : '▸'}</span>
        </button>
        {#if historyOpen}
          <ol class="hist">
            {#each protoEdit.history as h, i (i)}
              <li>
                <button
                  type="button"
                  class:on={i === protoEdit.cursor}
                  class:future={i > protoEdit.cursor}
                  onclick={() => protoEdit.jump(i)}>{h.label}</button
                >
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    {/if}

    <main class="centre">
      <div class="photo">
        <Photo {asset} labelClass="tag" handleClass="bg-[#c0392b]" />
        {#if protoEdit.mode === 'crop'}
          <div class="crop-frame" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        {:else if protoEdit.mode === 'mask'}
          <div class="mask-hint">paint or drag on the photo · not wired up in this prototype</div>
        {/if}
      </div>
      {#if protoEdit.filmstrip && !protoEdit.panelsHidden}
        <div class="strip">
          <button
            type="button"
            class="strip-toggle"
            onclick={() => (protoEdit.filmstrip = false)}
            aria-label="Hide filmstrip">▾</button
          >
          <div class="edge">
            {#each FRAMES as i (i)}<span class="edge-no">{i + 12}{i % 2 ? 'A' : ''}</span>{/each}
          </div>
          <div class="frames">
            {#each FRAMES as i (i)}
              <span class={['frame', i === CURRENT_FRAME && 'current']}
                ><img
                  src={thumb}
                  alt=""
                  style:filter={i === CURRENT_FRAME ? protoEdit.filter(protoEdit.current, false) : 'none'}
                /></span
              >
            {/each}
          </div>
          <div class="edge sprockets"></div>
        </div>
      {:else if !protoEdit.panelsHidden}
        <button type="button" class="strip-show" onclick={() => (protoEdit.filmstrip = true)}>show shoot</button>
      {/if}
    </main>

    {#if !protoEdit.panelsHidden}
      <aside class="right">
        <div class="modes" role="group" aria-label="Mode">
          <button type="button" class:on={protoEdit.mode === 'develop'} onclick={() => (protoEdit.mode = 'develop')}
            >develop</button
          >
          <button type="button" class:on={protoEdit.mode === 'crop'} onclick={() => (protoEdit.mode = 'crop')} title="R"
            >crop <kbd>r</kbd></button
          >
          <button
            type="button"
            class:on={protoEdit.mode === 'mask'}
            onclick={() => (protoEdit.mode = 'mask')}
            title="K / M">masks <kbd>k</kbd></button
          >
        </div>

        {#if protoEdit.mode === 'crop'}
          <section class="mode-body">
            <div class="ratios">
              {#each ['original', '1:1', '4:5', '3:2', '16:9'] as r (r)}<button type="button">{r}</button>{/each}
            </div>
            <Slider skin="darkroom" control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
            <p class="note">drag the corners on the photo · enter or r to finish</p>
          </section>
        {:else if protoEdit.mode === 'mask'}
          <section class="mode-body">
            <div class="ratios">
              <button type="button" onclick={() => protoEdit.addMask('Brush')}>+ brush</button>
              <button type="button" onclick={() => protoEdit.addMask('Linear gradient')}>+ linear</button>
              <button type="button" onclick={() => protoEdit.addMask('Radial gradient')}>+ radial</button>
            </div>
            {#each protoEdit.current.masks as m (m.id)}
              <div class="mask">
                <span class="row"
                  ><span class="mask-name">{m.name.toLowerCase()}</span><button
                    type="button"
                    class="ghost"
                    onclick={() => protoEdit.removeMask(m.id)}
                    aria-label="Delete mask">✕</button
                  ></span
                >
                <input type="range" min="-3" max="3" step="0.1" bind:value={m.exposure} aria-label="Mask exposure" />
              </div>
            {:else}
              <p class="note">no masks yet. each mask adjusts the scene before the film.</p>
            {/each}
          </section>
        {:else}
          {#each GROUPS as g (g.key)}
            {@const n = protoEdit.changedCount(g)}
            <section class="panel" class:off={protoEdit.off[g.key]}>
              <div class="panel-head">
                <button
                  type="button"
                  class="panel-title"
                  onclick={() => (open[g.key] = !open[g.key])}
                  aria-expanded={!!open[g.key]}
                >
                  <span class="chev">{open[g.key] ? '▾' : '▸'}</span>
                  {g.label.toLowerCase()}
                  {#if g.key === 'film' && !open.film}<span class="count">{stock.name.toLowerCase()}</span
                    >{:else if n}<span class="count">{n}</span>{/if}
                </button>
                <button
                  type="button"
                  class="lamp"
                  class:lit={!protoEdit.off[g.key]}
                  onclick={() => protoEdit.toggleGroup(g.key)}
                  aria-pressed={!protoEdit.off[g.key]}
                  title={protoEdit.off[g.key] ? `Turn ${g.label} on` : `Turn ${g.label} off to compare`}
                ></button>
              </div>
              {#if open[g.key]}
                <div class="panel-body">
                  {#if g.key === 'film'}
                    <button type="button" class="current-stock" onclick={() => (shelf = !shelf)} aria-expanded={shelf}>
                      {@render filmBox(stock, 'big')}
                      <span class="stock-meta"
                        ><span class="stock-name">{stock.name.toLowerCase()}</span><span class="stock-hint"
                          >{shelf ? 'close the shelf' : 'choose a stock'}</span
                        ></span
                      >
                    </button>
                    {#if shelf}
                      <div class="shelf">
                        {#each FILMS as f (f.name)}
                          <button
                            type="button"
                            class="shelf-item"
                            class:on={f.name === stock.name}
                            onclick={() => protoEdit.setFilm(f.name)}
                          >
                            <img
                              src={thumb}
                              alt=""
                              style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
                            />
                            {@render filmBox(f, 'small')}
                          </button>
                        {/each}
                      </div>
                    {/if}
                  {/if}
                  {#each g.controls as c (c.key)}<Slider
                      skin="darkroom"
                      control={c}
                      disabled={protoEdit.off[g.key]}
                    />{/each}
                </div>
              {/if}
            </section>
          {/each}
          <div class="foot">
            <button type="button" class="link" onclick={() => protoEdit.copy()}
              >{protoEdit.copied ? 'edit copied' : 'copy edit ⇧⌘C'}</button
            >
            <button type="button" class="link" onclick={() => protoEdit.resetAll()}>reset all</button>
          </div>
        {/if}
      </aside>
    {/if}
  </div>
</div>

<style>
  .room {
    --wall: #221f1c;
    --bench: #1a1816;
    --line: #34302b;
    --ink: #efe6d8;
    --muted: #8d8174;
    --safe: #c0392b;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--wall);
    color: var(--ink);
    font-family: 'Barlow Semi Condensed', sans-serif;
  }
  button {
    color: inherit;
  }
  :global(.room .tag) {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 13px;
    color: var(--ink);
    background: rgb(26 24 22 / 0.8);
    padding: 1px 8px;
    text-transform: lowercase;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 46px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
  }
  .file {
    font-family: 'Barlow Semi Condensed', sans-serif;
    color: var(--muted);
    font-size: 14px;
  }
  .spacer {
    flex: 1;
  }
  .ghost {
    padding: 2px 8px;
    color: var(--muted);
  }
  .ghost:hover,
  .ghost.lit {
    color: var(--ink);
  }
  .seg {
    display: flex;
    border: 1px solid var(--line);
  }
  .seg button {
    padding: 1px 10px;
    color: var(--muted);
  }
  .seg button.on {
    color: var(--ink);
    background: var(--line);
  }
  .save {
    padding: 2px 16px;
    background: var(--ink);
    color: var(--bench);
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  h3 {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-weight: 500;
    font-size: 15px;
    color: var(--muted);
    margin: 0;
  }
  .left {
    width: 232px;
    padding: 14px;
    overflow-y: auto;
    background: var(--bench);
    border-right: 1px solid var(--line);
  }
  .presets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 8px;
    margin: 10px 0;
  }
  .preset {
    text-align: left;
  }
  .preset img {
    width: 100%;
    aspect-ratio: 3 / 2;
    object-fit: cover;
    outline: 1px solid var(--line);
  }
  .preset:hover img,
  .preset:focus-visible img {
    outline: 1px solid var(--ink);
  }
  .preset-name {
    display: block;
    margin-top: 3px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 13px;
    line-height: 1.2;
  }
  .mark {
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 11px;
    color: var(--safe);
    margin-left: 2px;
  }
  .mark.dim {
    color: var(--muted);
  }
  .link {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    color: var(--muted);
  }
  .link:hover {
    color: var(--ink);
  }
  .hist-head {
    display: flex;
    align-items: baseline;
    gap: 6px;
    width: 100%;
    margin-top: 22px;
  }
  .count {
    font-size: 12px;
    color: var(--muted);
  }
  .chev {
    margin-left: auto;
    font-size: 10px;
    color: var(--muted);
  }
  .hist {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
    font-size: 13px;
  }
  .hist button {
    display: block;
    width: 100%;
    text-align: left;
    padding: 1px 6px;
    color: var(--muted);
  }
  .hist button.on {
    color: var(--ink);
    box-shadow: inset 2px 0 var(--safe);
  }
  .hist button.future {
    opacity: 0.45;
  }
  .centre {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .photo {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 22px;
  }
  .crop-frame {
    position: absolute;
    inset: 12%;
    border: 1px solid rgb(239 230 216 / 0.8);
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.45);
    pointer-events: none;
    background:
      linear-gradient(
        90deg,
        transparent 33.2%,
        rgb(239 230 216 / 0.3) 33.3% 33.5%,
        transparent 33.6% 66.5%,
        rgb(239 230 216 / 0.3) 66.6% 66.8%,
        transparent 66.9%
      ),
      linear-gradient(
        transparent 33.2%,
        rgb(239 230 216 / 0.3) 33.3% 33.5%,
        transparent 33.6% 66.5%,
        rgb(239 230 216 / 0.3) 66.6% 66.8%,
        transparent 66.9%
      );
  }
  .mask-hint {
    position: absolute;
    bottom: 34px;
    left: 50%;
    transform: translateX(-50%);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    padding: 2px 10px;
    background: rgb(26 24 22 / 0.85);
    color: var(--muted);
  }
  /* The shoot as a strip of negative: edge numbers above, sprockets below. */
  .strip {
    position: relative;
    background: #120f0c;
    padding: 0 28px;
    border-top: 1px solid var(--line);
  }
  .strip-toggle {
    position: absolute;
    right: 8px;
    top: 4px;
    font-size: 10px;
    color: var(--muted);
  }
  .edge {
    display: flex;
    gap: 6px;
    height: 14px;
    font-size: 10px;
    color: #b8862e;
    opacity: 0.8;
  }
  .edge-no {
    flex: 0 0 96px;
    padding-left: 4px;
  }
  .sprockets {
    background-image: linear-gradient(90deg, #2a241e 0 8px, transparent 8px 16px);
    background-size: 16px 6px;
    background-repeat: repeat-x;
    background-position: 0 4px;
  }
  .frames {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .frame {
    flex: 0 0 96px;
    height: 64px;
    opacity: 0.55;
  }
  .frame.current {
    opacity: 1;
    outline: 1px solid var(--ink);
  }
  .frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .strip-show {
    align-self: center;
    margin-bottom: 6px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
    color: var(--muted);
  }
  .right {
    width: 320px;
    overflow-y: auto;
    background: var(--bench);
    border-left: 1px solid var(--line);
  }
  .modes {
    display: flex;
    border-bottom: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
  }
  .modes button {
    flex: 1;
    padding: 9px 0 7px;
    color: var(--muted);
  }
  .modes button.on {
    color: var(--ink);
    box-shadow: inset 0 -2px var(--safe);
  }
  kbd {
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 11px;
    color: var(--muted);
  }
  .panel {
    border-bottom: 1px solid var(--line);
  }
  .panel-head {
    display: flex;
    align-items: center;
    padding: 0 14px 0 8px;
  }
  .panel-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex: 1;
    padding: 9px 0;
    text-align: left;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
    font-weight: 500;
  }
  .panel-title .chev {
    margin: 0;
    width: 10px;
  }
  .panel.off .panel-title {
    color: var(--muted);
  }
  /* The on/off switch is a pilot lamp. */
  .lamp {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    border: 1px solid var(--muted);
  }
  .lamp.lit {
    border-color: var(--safe);
    background: var(--safe);
    box-shadow: 0 0 6px rgb(192 57 43 / 0.6);
  }
  .panel-body {
    padding: 0 16px 12px 26px;
  }
  .current-stock {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    margin-bottom: 8px;
    text-align: left;
  }
  .stock-meta {
    display: flex;
    flex-direction: column;
  }
  .stock-name {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .stock-hint {
    font-size: 12px;
    color: var(--muted);
  }
  /* A stock is the end flap of its box: a coloured band, the speed, the name. */
  .box {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    background: #e9e1d2;
    color: #1a1816;
    overflow: hidden;
  }
  .box.big {
    width: 74px;
    height: 50px;
    padding: 0 6px 4px;
  }
  .box.small {
    width: 100%;
    height: 30px;
    padding: 0 4px 2px;
  }
  .box-band {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 38%;
  }
  .box-iso {
    font-weight: 500;
    line-height: 1;
  }
  .big .box-iso {
    font-size: 20px;
  }
  .small .box-iso {
    font-size: 12px;
  }
  .box-name {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 10px;
    line-height: 1.1;
    white-space: nowrap;
  }
  .small .box-name {
    display: none;
  }
  .box-none {
    margin: auto;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 12px;
    color: #6b6158;
  }
  .shelf {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px 6px;
    margin: 4px 0 12px;
  }
  .shelf-item img {
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    display: block;
  }
  .shelf-item {
    opacity: 0.7;
  }
  .shelf-item:hover,
  .shelf-item.on {
    opacity: 1;
  }
  .shelf-item.on {
    outline: 2px solid var(--safe);
  }
  .foot {
    display: flex;
    justify-content: space-between;
    padding: 12px 16px;
  }
  .mode-body {
    padding: 14px 16px;
  }
  .ratios {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 14px;
  }
  .ratios button {
    padding: 1px 8px;
    border: 1px solid var(--line);
    color: var(--muted);
  }
  .ratios button:hover {
    color: var(--ink);
  }
  .note {
    font-size: 13px;
    color: var(--muted);
  }
  .mask {
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }
  .mask .row {
    display: flex;
    justify-content: space-between;
  }
  .mask-name {
    font-family: 'Alegreya Sans SC', sans-serif;
  }
  .mask input {
    width: 100%;
    accent-color: var(--safe);
  }
  button:focus-visible {
    outline: 1px solid var(--safe);
    outline-offset: 2px;
  }
</style>
