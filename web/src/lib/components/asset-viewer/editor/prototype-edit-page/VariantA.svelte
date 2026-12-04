<script lang="ts">
  // PROTOTYPE, throwaway. Round 2, variant A, "Quiet": the photo fills the screen; the
  // panels have no surfaces or borders and stay faint until the pointer reaches them.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import Slider from './Slider.svelte';
  import { thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const thumb = $derived(thumbUrl(asset));
  let open = $state<Record<string, boolean>>({ film: true, light: true });
  let historyOpen = $state(false);
  const FRAMES = Array.from({ length: 16 }, (_, i) => i);
</script>

<div class="quiet">
  <header class="top fade">
    <button type="button" onclick={onClose}>Close</button>
    <span class="file">{asset.originalFileName}</span>
    <span class="grow"></span>
    {#each [['single', 'Edit'], ['split', 'Split'], ['side', 'Side by side']] as [m, label] (m)}
      <button
        type="button"
        class:on={protoEdit.compare === m}
        onclick={() => (protoEdit.compare = m as typeof protoEdit.compare)}>{label}</button
      >
    {/each}
    <button type="button" class:on={protoEdit.showBefore} onclick={() => (protoEdit.showBefore = !protoEdit.showBefore)}
      >Before</button
    >
    <button type="button" onclick={() => protoEdit.undo()}>Undo</button>
    <button type="button" class="save" onclick={onClose}>Save</button>
  </header>

  <div class="stage">
    {#if !protoEdit.panelsHidden}
      <aside class="left fade">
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
            <span
              >{p.name}{#if p.name === DEFAULT_PRESET}<em> · default</em>{/if}{#if p.partial}<em>
                  · partial</em
                >{/if}</span
            >
          </button>
        {/each}
        <button type="button" class="small" onclick={() => (historyOpen = !historyOpen)}
          >History ({protoEdit.cursor + 1})</button
        >
        {#if historyOpen}
          {#each protoEdit.history as h, i (i)}
            <button
              type="button"
              class={['small hist', i === protoEdit.cursor && 'on', i > protoEdit.cursor && 'future']}
              onclick={() => protoEdit.jump(i)}>{h.label}</button
            >
          {/each}
        {/if}
      </aside>
    {/if}

    <main class="photo">
      <Photo {asset} labelClass="label" handleClass="bg-white/80" />
      {#if protoEdit.mode === 'crop'}
        <div class="crop" aria-hidden="true"></div>
      {:else if protoEdit.mode === 'mask'}
        <p class="hint">Paint or drag on the photo (not wired up in this prototype)</p>
      {/if}
    </main>

    {#if !protoEdit.panelsHidden}
      <aside class="right fade">
        <div class="modes">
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
          <Slider skin="quiet" control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
          <p class="small">Original · 1:1 · 4:5 · 3:2 · 16:9</p>
        {:else if protoEdit.mode === 'mask'}
          <div class="modes">
            <button type="button" onclick={() => protoEdit.addMask('Brush')}>+ Brush</button>
            <button type="button" onclick={() => protoEdit.addMask('Linear gradient')}>+ Linear</button>
            <button type="button" onclick={() => protoEdit.addMask('Radial gradient')}>+ Radial</button>
          </div>
          {#each protoEdit.current.masks as m (m.id)}
            <p class="small">
              {m.name} <button type="button" onclick={() => protoEdit.removeMask(m.id)}>remove</button>
            </p>
            <input
              type="range"
              min="-3"
              max="3"
              step="0.1"
              bind:value={m.exposure}
              class="w-full accent-white"
              aria-label="Mask exposure"
            />
          {/each}
        {:else}
          {#each GROUPS as g (g.key)}
            <section class:off={protoEdit.off[g.key]}>
              <div class="head">
                <button type="button" class="title" onclick={() => (open[g.key] = !open[g.key])}>{g.label}</button>
                <button
                  type="button"
                  class="switch"
                  onclick={() => protoEdit.toggleGroup(g.key)}
                  aria-pressed={!protoEdit.off[g.key]}>{protoEdit.off[g.key] ? 'off' : 'on'}</button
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
                    skin="quiet"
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
    <footer class="strip fade">
      {#each FRAMES as i (i)}<img src={thumb} alt="" class:current={i === 6} />{/each}
    </footer>
  {/if}
</div>

<style>
  .quiet {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: #050505;
    color: #d6d6d6;
    font-family: Jost, sans-serif;
    font-weight: 300;
  }
  button {
    color: inherit;
  }
  :global(.quiet .label) {
    font-size: 12px;
    color: rgb(255 255 255 / 0.7);
  }
  /* Everything but the photo waits at low opacity until reached for. */
  .fade {
    opacity: 0.22;
    transition: opacity 0.35s ease;
  }
  .fade:hover,
  .fade:focus-within {
    opacity: 1;
  }
  @media (prefers-reduced-motion: reduce) {
    .fade {
      transition: none;
    }
  }
  .top {
    display: flex;
    align-items: center;
    gap: 22px;
    height: 52px;
    padding: 0 28px;
    font-size: 14px;
  }
  .top .on {
    color: #fff;
    text-decoration: underline;
    text-underline-offset: 6px;
    text-decoration-thickness: 1px;
  }
  .file {
    color: #777;
  }
  .grow {
    flex: 1;
  }
  .save {
    color: #fff;
    font-weight: 400;
  }
  .stage {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .left {
    width: 150px;
    padding: 8px 0 16px 28px;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .preset {
    display: block;
    width: 100%;
    margin-bottom: 16px;
    text-align: left;
    font-size: 13px;
  }
  .preset img {
    width: 100%;
    aspect-ratio: 3 / 2;
    object-fit: cover;
    margin-bottom: 4px;
  }
  em {
    font-style: normal;
    color: #777;
  }
  .small {
    display: block;
    font-size: 12px;
    color: #888;
    text-align: left;
    margin-top: 6px;
  }
  .hist.on {
    color: #fff;
  }
  .hist.future {
    opacity: 0.4;
  }
  .photo {
    position: relative;
    flex: 1;
    min-width: 0;
    padding: 8px 32px 24px;
  }
  .crop {
    position: absolute;
    inset: 14%;
    outline: 1px solid rgb(255 255 255 / 0.7);
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.55);
    pointer-events: none;
  }
  .hint {
    position: absolute;
    bottom: 36px;
    width: 100%;
    text-align: center;
    font-size: 13px;
    color: #999;
  }
  .right {
    width: 280px;
    padding: 8px 28px 24px 4px;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .modes {
    display: flex;
    gap: 18px;
    margin-bottom: 18px;
    font-size: 14px;
    color: #888;
  }
  .modes .on {
    color: #fff;
  }
  section {
    margin-bottom: 14px;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .title {
    font-size: 22px;
    font-weight: 200;
    color: #f2f2f2;
    letter-spacing: 0.01em;
  }
  section.off .title {
    color: #555;
    text-decoration: line-through;
    text-decoration-thickness: 1px;
  }
  .switch {
    font-size: 11px;
    color: #777;
  }
  .stocks {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding: 6px 0 10px;
    scrollbar-width: none;
  }
  .stocks button {
    flex: 0 0 64px;
    text-align: left;
    font-size: 11px;
    line-height: 1.2;
    color: #888;
  }
  .stocks button.on {
    color: #fff;
  }
  .stocks img {
    width: 64px;
    height: 64px;
    object-fit: cover;
    margin-bottom: 4px;
  }
  .stocks button.on img {
    outline: 1px solid #fff;
    outline-offset: 2px;
  }
  .strip {
    display: flex;
    justify-content: center;
    gap: 4px;
    padding: 0 28px 14px;
    overflow: hidden;
  }
  .strip img {
    width: 54px;
    height: 36px;
    object-fit: cover;
    opacity: 0.5;
  }
  .strip img.current {
    opacity: 1;
    outline: 1px solid #fff;
  }
  button:focus-visible {
    outline: 1px solid #fff;
    outline-offset: 3px;
  }
</style>
