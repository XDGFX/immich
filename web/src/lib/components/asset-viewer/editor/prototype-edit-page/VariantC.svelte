<script lang="ts">
  // PROTOTYPE, throwaway. Round 2, variant C, "Frosted": the edited photo, blurred, is the
  // room's light; translucent rounded panels float over it with big touch-sized targets
  // that would carry over to the phone.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import Slider from './Slider.svelte';
  import { previewUrl, thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const thumb = $derived(thumbUrl(asset));
  const preview = $derived(previewUrl(asset));
  let open = $state<Record<string, boolean>>({ film: true, light: true });
  let historyOpen = $state(false);
  const FRAMES = Array.from({ length: 9 }, (_, i) => i);
</script>

<div class="frost">
  <img class="ambient" src={preview} alt="" style:filter={`${protoEdit.filter()} blur(70px) saturate(1.3)`} />
  <div class="veil"></div>

  <header class="bar">
    <button type="button" class="pill" onclick={onClose}>Close</button>
    <div class="seg pill-group">
      {#each [['single', 'Edit'], ['split', 'Split'], ['side', 'Side by side']] as [m, label] (m)}
        <button
          type="button"
          class:on={protoEdit.compare === m}
          onclick={() => (protoEdit.compare = m as typeof protoEdit.compare)}>{label}</button
        >
      {/each}
    </div>
    <span class="grow"></span>
    <button type="button" class="pill round" onclick={() => protoEdit.undo()} aria-label="Undo">↶</button>
    <button type="button" class="pill round" onclick={() => protoEdit.redo()} aria-label="Redo">↷</button>
    <button type="button" class="pill solid" onclick={onClose}>Save</button>
  </header>

  <div class="stage">
    {#if !protoEdit.panelsHidden}
      <aside class="glass left">
        <h3>Presets</h3>
        <div class="presets">
          {#each PRESETS as p (p.name)}
            <button
              type="button"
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
              <span>{p.name}</span>
              {#if p.name === DEFAULT_PRESET}<span class="badge">Default</span>{/if}
            </button>
          {/each}
        </div>
        <button type="button" class="row-btn" onclick={() => (historyOpen = !historyOpen)}>
          <span>History</span><span class="dim">{protoEdit.cursor + 1} {historyOpen ? '▴' : '▾'}</span>
        </button>
        {#if historyOpen}
          {#each protoEdit.history as h, i (i)}
            <button
              type="button"
              class={['hist', i === protoEdit.cursor && 'on', i > protoEdit.cursor && 'future']}
              onclick={() => protoEdit.jump(i)}>{h.label}</button
            >
          {/each}
        {/if}
      </aside>
    {/if}

    <main class="photo">
      <Photo
        {asset}
        labelClass="rounded-full bg-black/40 px-3 py-1 text-xs text-white backdrop-blur"
        handleClass="bg-white"
      />
      {#if protoEdit.mode === 'crop'}
        <div class="crop" aria-hidden="true"></div>
      {/if}
    </main>

    {#if !protoEdit.panelsHidden}
      <aside class="glass right">
        <div class="seg wide">
          <button type="button" class:on={protoEdit.mode === 'develop'} onclick={() => (protoEdit.mode = 'develop')}
            >Develop</button
          >
          <button type="button" class:on={protoEdit.mode === 'crop'} onclick={() => (protoEdit.mode = 'crop')}
            >Crop</button
          >
          <button type="button" class:on={protoEdit.mode === 'mask'} onclick={() => (protoEdit.mode = 'mask')}
            >Masks</button
          >
        </div>
        {#if protoEdit.mode === 'crop'}
          <div class="chips">
            {#each ['Original', '1:1', '4:5', '3:2', '16:9'] as r (r)}<button type="button">{r}</button>{/each}
          </div>
          <Slider skin="frosted" control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
        {:else if protoEdit.mode === 'mask'}
          <div class="chips">
            <button type="button" onclick={() => protoEdit.addMask('Brush')}>Brush</button>
            <button type="button" onclick={() => protoEdit.addMask('Linear gradient')}>Linear</button>
            <button type="button" onclick={() => protoEdit.addMask('Radial gradient')}>Radial</button>
          </div>
          {#each protoEdit.current.masks as m (m.id)}
            <div class="row-btn">
              <span>{m.name}</span><button type="button" class="dim" onclick={() => protoEdit.removeMask(m.id)}
                >Remove</button
              >
            </div>
            <input
              type="range"
              min="-3"
              max="3"
              step="0.1"
              bind:value={m.exposure}
              class="w-full accent-white"
              aria-label="Mask exposure"
            />
          {:else}
            <p class="dim">Add a mask, then paint or drag on the photo.</p>
          {/each}
        {:else}
          {#each GROUPS as g (g.key)}
            <section class:off={protoEdit.off[g.key]}>
              <div class="row-btn">
                <button type="button" class="title" onclick={() => (open[g.key] = !open[g.key])}>{g.label}</button>
                <button
                  type="button"
                  class="toggle"
                  class:on={!protoEdit.off[g.key]}
                  role="switch"
                  aria-checked={!protoEdit.off[g.key]}
                  aria-label={`${g.label} on`}
                  onclick={() => protoEdit.toggleGroup(g.key)}><span></span></button
                >
              </div>
              {#if open[g.key]}
                {#if g.key === 'film'}
                  <div class="stocks">
                    {#each FILMS as f (f.name)}
                      <button
                        type="button"
                        class:on={protoEdit.current.film === f.name}
                        onclick={() => protoEdit.setFilm(f.name)}
                      >
                        <img
                          src={thumb}
                          alt=""
                          style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
                        />
                        <span>{f.name}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
                {#each g.controls as c (c.key)}<Slider
                    skin="frosted"
                    control={c}
                    disabled={protoEdit.off[g.key]}
                  />{/each}
              {/if}
            </section>
          {/each}
        {/if}
      </aside>
    {/if}
  </div>

  {#if protoEdit.filmstrip && !protoEdit.panelsHidden}
    <div class="glass strip">
      {#each FRAMES as i (i)}<img src={thumb} alt="" class:current={i === 4} />{/each}
      <button type="button" class="dim" onclick={() => (protoEdit.filmstrip = false)} aria-label="Hide shoot">✕</button>
    </div>
  {/if}
</div>

<style>
  .frost {
    position: relative;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: #1d2128;
    color: #fff;
    font-family: Manrope, sans-serif;
    font-size: 14px;
  }
  button {
    color: inherit;
  }
  .ambient {
    position: absolute;
    inset: -10%;
    width: 120%;
    height: 120%;
    object-fit: cover;
    opacity: 0.85;
  }
  .veil {
    position: absolute;
    inset: 0;
    background: rgb(15 18 24 / 0.45);
  }
  .glass {
    position: relative;
    background: rgb(255 255 255 / 0.09);
    backdrop-filter: blur(28px) saturate(1.4);
    border: 1px solid rgb(255 255 255 / 0.14);
    border-radius: 26px;
  }
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 18px 0;
  }
  .grow {
    flex: 1;
  }
  .pill {
    height: 40px;
    padding: 0 18px;
    border-radius: 20px;
    background: rgb(255 255 255 / 0.1);
    backdrop-filter: blur(20px);
    font-weight: 500;
  }
  .pill.round {
    width: 40px;
    padding: 0;
  }
  .pill.solid {
    background: #fff;
    color: #111;
  }
  .seg {
    display: flex;
    padding: 4px;
    border-radius: 22px;
    background: rgb(0 0 0 / 0.22);
  }
  .seg button {
    height: 32px;
    padding: 0 14px;
    border-radius: 16px;
    font-weight: 500;
    color: rgb(255 255 255 / 0.7);
  }
  .seg button.on {
    background: rgb(255 255 255 / 0.9);
    color: #111;
  }
  .seg.wide {
    margin-bottom: 14px;
  }
  .seg.wide button {
    flex: 1;
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 16px;
    padding: 16px 18px 96px;
  }
  .left {
    width: 232px;
    padding: 16px;
    overflow-y: auto;
    scrollbar-width: none;
  }
  h3 {
    font-weight: 600;
    font-size: 15px;
    margin: 0 0 10px;
  }
  .presets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .presets button {
    position: relative;
    text-align: left;
    font-size: 12px;
    font-weight: 500;
  }
  .presets img {
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    border-radius: 14px;
    margin-bottom: 4px;
  }
  .presets button:hover img {
    box-shadow: 0 0 0 2px #fff;
  }
  .badge {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 1px 7px;
    border-radius: 10px;
    background: rgb(0 0 0 / 0.5);
    font-size: 10px;
  }
  .row-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 44px;
  }
  .dim {
    color: rgb(255 255 255 / 0.6);
  }
  .hist {
    display: block;
    width: 100%;
    padding: 6px 10px;
    border-radius: 10px;
    text-align: left;
    font-size: 12px;
    color: rgb(255 255 255 / 0.7);
  }
  .hist.on {
    background: rgb(255 255 255 / 0.14);
    color: #fff;
  }
  .hist.future {
    opacity: 0.45;
  }
  .photo {
    position: relative;
    flex: 1;
    min-width: 0;
  }
  .crop {
    position: absolute;
    inset: 12%;
    border-radius: 4px;
    outline: 2px solid #fff;
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.4);
    pointer-events: none;
  }
  .right {
    width: 320px;
    padding: 16px 18px;
    overflow-y: auto;
    scrollbar-width: none;
  }
  section {
    padding: 2px 0 8px;
  }
  .title {
    font-weight: 600;
    font-size: 15px;
    min-height: 44px;
    flex: 1;
    text-align: left;
  }
  section.off .title {
    color: rgb(255 255 255 / 0.45);
  }
  .toggle {
    position: relative;
    width: 44px;
    height: 26px;
    border-radius: 13px;
    background: rgb(255 255 255 / 0.18);
    transition: background 0.2s;
  }
  .toggle span {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    transition: transform 0.2s;
  }
  .toggle.on {
    background: rgb(120 200 140 / 0.85);
  }
  .toggle.on span {
    transform: translateX(18px);
  }
  @media (prefers-reduced-motion: reduce) {
    .toggle,
    .toggle span {
      transition: none;
    }
  }
  .stocks {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding: 2px 2px 10px;
    scrollbar-width: none;
  }
  .stocks button {
    flex: 0 0 72px;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.25;
    text-align: left;
    color: rgb(255 255 255 / 0.75);
  }
  .stocks img {
    width: 72px;
    height: 72px;
    border-radius: 16px;
    object-fit: cover;
    margin-bottom: 4px;
  }
  .stocks button.on {
    color: #fff;
  }
  .stocks button.on img {
    box-shadow: 0 0 0 2px #fff;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .chips button {
    height: 36px;
    padding: 0 14px;
    border-radius: 18px;
    background: rgb(255 255 255 / 0.12);
  }
  .strip {
    position: absolute;
    left: 50%;
    bottom: 62px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 18px;
  }
  .strip img {
    width: 44px;
    height: 30px;
    border-radius: 8px;
    object-fit: cover;
    opacity: 0.6;
  }
  .strip img.current {
    opacity: 1;
    box-shadow: 0 0 0 2px #fff;
  }
  button:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
</style>
