<script lang="ts">
  // PROTOTYPE, throwaway. Round 2, variant P, "Phone": the darkroom style in a
  // Lightroom-mobile layout. One tool at a time, a row of tools along the bottom, presets
  // and films as thumbnail rows, hold the photo to see the original. Inside a 412×915
  // frame on desktop; full-screen under 600 px wide.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import Slider from './Slider.svelte';
  import { thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';

  let { asset, onClose }: { asset: AssetResponseDto; onClose: () => void } = $props();

  const thumb = $derived(thumbUrl(asset));
  const TOOLS = [
    { key: 'presets', label: 'presets', glyph: '▦' },
    { key: 'film', label: 'film', glyph: '◫' },
    { key: 'crop', label: 'crop', glyph: '⌗' },
    { key: 'light', label: 'light', glyph: '☼' },
    { key: 'colour', label: 'colour', glyph: '◑' },
    { key: 'masks', label: 'masks', glyph: '◎' },
    { key: 'detail', label: 'detail', glyph: '⁘' },
    { key: 'grade', label: 'grade', glyph: '◒' },
    { key: 'geometry', label: 'lens', glyph: '◯' },
  ];
  let tool = $state('presets');
  const group = $derived(GROUPS.find((g) => g.key === tool));

  function hold(on: boolean) {
    protoEdit.showBefore = on;
  }
</script>

<div class="desk">
  <div class="phone">
    <header class="top">
      <button type="button" onclick={onClose} aria-label="Close editor">✕</button>
      <span class="grow"></span>
      <button type="button" onclick={() => protoEdit.undo()} aria-label="Undo">↶</button>
      <button type="button" onclick={() => protoEdit.redo()} aria-label="Redo">↷</button>
      <button
        type="button"
        class:lit={protoEdit.compare === 'split'}
        onclick={() => (protoEdit.compare = protoEdit.compare === 'split' ? 'single' : 'split')}>split</button
      >
      <button type="button" class="done" onclick={onClose}>done</button>
    </header>

    <div
      class="photo"
      role="presentation"
      onpointerdown={() => protoEdit.compare !== 'split' && hold(true)}
      onpointerup={() => hold(false)}
      onpointercancel={() => hold(false)}
      onpointerleave={() => hold(false)}
      oncontextmenu={(e) => e.preventDefault()}
    >
      <Photo {asset} labelClass="tag" handleClass="bg-[#c0392b]" />
      {#if protoEdit.mode === 'crop' || tool === 'crop'}
        <div class="crop" aria-hidden="true"></div>
      {/if}
    </div>
    <p class="hint">hold the photo to see the original</p>

    <section class="tool">
      <div class="tool-head">
        <span class="tool-name">{TOOLS.find((t) => t.key === tool)?.label}</span>
        {#if group}
          <button
            type="button"
            class="lamp"
            class:lit={!protoEdit.off[group.key]}
            aria-pressed={!protoEdit.off[group.key]}
            aria-label={`${group.label} on`}
            onclick={() => protoEdit.toggleGroup(group.key)}
          ></button>
        {/if}
      </div>

      {#if tool === 'presets'}
        <div class="row">
          {#each PRESETS as p (p.name)}
            <button type="button" class="thumb" onclick={() => protoEdit.applyPreset(p.name)}>
              <img
                src={thumb}
                alt=""
                style:filter={protoEdit.filter(protoEdit.withPreset(protoEdit.current, p.name), false)}
              />
              <span
                >{p.name.toLowerCase()}{#if p.name === DEFAULT_PRESET}<em> default</em>{/if}</span
              >
            </button>
          {/each}
        </div>
      {:else if tool === 'film'}
        <div class="row">
          {#each FILMS as f (f.name)}
            <button
              type="button"
              class="thumb"
              class:on={protoEdit.current.film === f.name}
              onclick={() => protoEdit.setFilm(f.name)}
            >
              <img src={thumb} alt="" style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)} />
              <span class="iso">{f.iso || '—'}</span>
              <span>{f.name.replace(/ \d+$/, '').toLowerCase()}</span>
            </button>
          {/each}
        </div>
        <div class="sliders">
          {#each group!.controls as c (c.key)}<Slider
              skin="darkroom"
              control={c}
              disabled={protoEdit.off.film}
            />{/each}
        </div>
      {:else if tool === 'crop'}
        <div class="chips">
          {#each ['original', '1:1', '4:5', '3:2', '16:9'] as r (r)}<button type="button">{r}</button>{/each}
        </div>
        <div class="sliders">
          <Slider skin="darkroom" control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
        </div>
      {:else if tool === 'masks'}
        <div class="chips">
          <button type="button" onclick={() => protoEdit.addMask('Brush')}>+ brush</button>
          <button type="button" onclick={() => protoEdit.addMask('Linear gradient')}>+ linear</button>
          <button type="button" onclick={() => protoEdit.addMask('Radial gradient')}>+ radial</button>
        </div>
        <div class="sliders">
          {#each protoEdit.current.masks as m (m.id)}
            <p class="mask">
              {m.name.toLowerCase()} <button type="button" onclick={() => protoEdit.removeMask(m.id)}>remove</button>
            </p>
            <input
              type="range"
              min="-3"
              max="3"
              step="0.1"
              bind:value={m.exposure}
              class="w-full accent-[#c0392b]"
              aria-label="Mask exposure"
            />
          {/each}
        </div>
      {:else if group}
        <div class="sliders">
          {#each group.controls as c (c.key)}<Slider
              skin="darkroom"
              control={c}
              disabled={protoEdit.off[group.key]}
            />{/each}
        </div>
      {/if}
    </section>

    <nav class="tools">
      {#each TOOLS as t (t.key)}
        <button type="button" class:on={tool === t.key} onclick={() => (tool = t.key)}>
          <span class="glyph">{t.glyph}</span>{t.label}
        </button>
      {/each}
    </nav>
  </div>
</div>

<style>
  .desk {
    height: 100%;
    display: grid;
    place-items: center;
    background: #141210;
  }
  .phone {
    --wall: #221f1c;
    --bench: #1a1816;
    --line: #34302b;
    --ink: #efe6d8;
    --muted: #8d8174;
    --safe: #c0392b;
    width: 412px;
    height: min(915px, calc(100vh - 90px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: 36px;
    box-shadow:
      0 0 0 10px #050403,
      0 30px 80px rgb(0 0 0 / 0.6);
    background: var(--wall);
    color: var(--ink);
    font-family: 'Barlow Semi Condensed', sans-serif;
  }
  @media (max-width: 600px) {
    .phone {
      width: 100vw;
      height: 100dvh;
      border-radius: 0;
      box-shadow: none;
    }
  }
  button {
    color: inherit;
  }
  :global(.phone .tag) {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 13px;
    padding: 1px 8px;
    background: rgb(26 24 22 / 0.8);
    text-transform: lowercase;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 56px;
    padding: 8px 10px 0;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .top button {
    min-width: 40px;
    height: 40px;
    color: var(--muted);
  }
  .top button.lit {
    color: var(--ink);
  }
  .top .done {
    padding: 0 14px;
    color: var(--bench);
    background: var(--ink);
  }
  .grow {
    flex: 1;
  }
  .photo {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 6px 0;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  .crop {
    position: absolute;
    inset: 14% 8%;
    border: 1px solid rgb(239 230 216 / 0.85);
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.45);
    pointer-events: none;
  }
  .hint {
    text-align: center;
    font-size: 11px;
    color: var(--muted);
    margin: 0 0 4px;
  }
  .tool {
    height: 236px;
    background: var(--bench);
    border-top: 1px solid var(--line);
    overflow-y: auto;
  }
  .tool-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 18px 4px;
  }
  .tool-name {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 17px;
    font-weight: 500;
  }
  .lamp {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1px solid var(--muted);
    background-clip: content-box;
    padding: 5px;
  }
  .lamp.lit {
    border-color: var(--safe);
    background-color: var(--safe);
    box-shadow: 0 0 8px rgb(192 57 43 / 0.6);
  }
  .row {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding: 6px 18px 10px;
    scrollbar-width: none;
  }
  .thumb {
    flex: 0 0 76px;
    text-align: left;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 13px;
    line-height: 1.15;
    color: var(--muted);
  }
  .thumb img {
    width: 76px;
    height: 76px;
    object-fit: cover;
    display: block;
    margin-bottom: 4px;
  }
  .thumb.on {
    color: var(--ink);
  }
  .thumb.on img {
    outline: 2px solid var(--safe);
  }
  .iso {
    display: block;
    font-family: 'Barlow Semi Condensed', sans-serif;
    font-size: 15px;
    font-weight: 500;
    color: var(--ink);
  }
  em {
    font-style: normal;
    color: var(--safe);
  }
  .sliders {
    padding: 0 18px 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 6px 18px 10px;
    font-family: 'Alegreya Sans SC', sans-serif;
  }
  .chips button {
    height: 36px;
    padding: 0 12px;
    border: 1px solid var(--line);
    color: var(--muted);
  }
  .mask {
    display: flex;
    justify-content: space-between;
    font-family: 'Alegreya Sans SC', sans-serif;
  }
  .tools {
    display: flex;
    overflow-x: auto;
    padding: 6px 6px 18px;
    background: var(--bench);
    border-top: 1px solid var(--line);
    scrollbar-width: none;
  }
  .tools button {
    flex: 0 0 62px;
    height: 56px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 13px;
    color: var(--muted);
  }
  .tools button.on {
    color: var(--ink);
    box-shadow: inset 0 2px var(--safe);
  }
  .glyph {
    font-size: 18px;
    line-height: 1;
  }
  button:focus-visible {
    outline: 1px solid var(--safe);
    outline-offset: 2px;
  }
</style>
