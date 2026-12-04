<script lang="ts">
  // PROTOTYPE, throwaway. Round 3 (XDGFX/immich#17): round 2's phone layout (variant P) in the
  // three looks. One tool at a time, tools along the bottom, presets and films as thumbnail
  // rows, hold the photo to see the original. 412×915 frame on desktop; full screen under 600 px.
  import type { AssetResponseDto } from '@immich/sdk';
  import AccentPicker from './AccentPicker.svelte';
  import FilmCanister from './FilmCanister.svelte';
  import Photo from './Photo.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import StudioSlider from './StudioSlider.svelte';
  import { ACCENTS, accentUi } from './accent.svelte.ts';
  import './looks.css';
  import type { StudioLook as Look } from './looks.ts';
  import { thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';

  let { asset, onClose, look }: { asset: AssetResponseDto; onClose: () => void; look: Look } = $props();

  const thumb = $derived(thumbUrl(asset));
  const TOOLS = [
    { key: 'presets', label: 'Presets' },
    { key: 'film', label: 'Film' },
    { key: 'crop', label: 'Crop' },
    { key: 'light', label: 'Light' },
    { key: 'colour', label: 'Colour' },
    { key: 'masks', label: 'Masks' },
    { key: 'detail', label: 'Detail' },
    { key: 'grade', label: 'Grade' },
    { key: 'geometry', label: 'Lens' },
  ];
  let tool = $state('presets');
  const group = $derived(GROUPS.find((g) => g.key === tool));
  const stockName = (name: string) => (name === 'None' ? 'No film' : name.replace(/ \d+$/, ''));
  const sl = $derived(look === 'gallery-safelight');

  function hold(on: boolean) {
    protoEdit.showBefore = on;
  }
</script>

<svelte:head>
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400&family=Source+Sans+3:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500&family=IBM+Plex+Mono:wght@400;500&family=Hanken+Grotesk:wght@400;500;600&family=Inter:wght@400;500;600&display=swap"
  />
</svelte:head>

<div class="desk">
  {#if look === 'gallery-black'}<AccentPicker />{/if}
  <div
    class="phone"
    data-look={look}
    style:--accent={look === 'gallery-black' ? ACCENTS[accentUi.accent].colour : undefined}
  >
    <header class="top">
      <button type="button" class="icon" onclick={onClose} aria-label="Close editor"
        ><StudioIcon name="close" size={20} /></button
      >
      <span class="grow"></span>
      <button type="button" class="icon" onclick={() => protoEdit.undo()} aria-label="Undo"
        ><StudioIcon name="undo" size={20} /></button
      >
      <button type="button" class="icon" onclick={() => protoEdit.redo()} aria-label="Redo"
        ><StudioIcon name="redo" size={20} /></button
      >
      <button
        type="button"
        class="text"
        class:lit={protoEdit.compare === 'split'}
        onclick={() => (protoEdit.compare = protoEdit.compare === 'split' ? 'single' : 'split')}>Split</button
      >
      <button type="button" class="done" onclick={onClose}>Done</button>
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
      <Photo {asset} labelClass="tag" handleClass="handle" />
      {#if tool === 'crop'}<div class="crop" aria-hidden="true"></div>{/if}
    </div>

    <section class="tool">
      <div class="tool-head">
        <span class="tool-name">{TOOLS.find((t) => t.key === tool)?.label}</span>
        {#if tool === 'film'}<span class="tool-sub">{stockName(protoEdit.current.film)}</span>{/if}
        <span class="grow"></span>
        {#if group}
          <button
            type="button"
            class="sw"
            class:on={!protoEdit.off[group.key]}
            role="switch"
            aria-checked={!protoEdit.off[group.key]}
            aria-label={`${group.label} on`}
            onclick={() => protoEdit.toggleGroup(group.key)}><span class="knob"></span></button
          >
        {/if}
      </div>

      {#if tool === 'presets' && sl}
        <div class="row prints">
          {#each PRESETS as p (p.name)}
            <button type="button" class="print" aria-label={p.name} onclick={() => protoEdit.applyPreset(p.name)}>
              <img
                src={thumb}
                alt=""
                style:filter={protoEdit.filter(protoEdit.withPreset(protoEdit.current, p.name), false)}
              />
              {#if p.name === DEFAULT_PRESET}<span class="default-dot"></span>{/if}
              <span class="print-cap">{p.name}</span>
            </button>
          {/each}
        </div>
      {:else if tool === 'film' && sl}
        <div class="row cans">
          {#each FILMS as f (f.name)}
            <button
              type="button"
              class="can-btn"
              class:on={protoEdit.current.film === f.name}
              aria-label={f.name === 'None' ? 'No film' : f.name}
              aria-pressed={protoEdit.current.film === f.name}
              onclick={() => protoEdit.setFilm(f.name)}><FilmCanister stock={f} size={0.95} /></button
            >
          {/each}
        </div>
        <div class="sliders">
          {#each group!.controls as c (c.key)}<StudioSlider {look} control={c} disabled={protoEdit.off.film} />{/each}
        </div>
      {:else if tool === 'presets'}
        <div class="row">
          {#each PRESETS as p (p.name)}
            <button type="button" class="thumb" onclick={() => protoEdit.applyPreset(p.name)}>
              <img
                src={thumb}
                alt=""
                style:filter={protoEdit.filter(protoEdit.withPreset(protoEdit.current, p.name), false)}
              />
              <span class="thumb-name">{p.name}</span>
              {#if p.name === DEFAULT_PRESET}<span class="thumb-sub accent">Default</span>{/if}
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
              <span class="thumb-name">{stockName(f.name)}</span>
              {#if f.iso}<span class="thumb-sub">{f.iso}</span>{/if}
            </button>
          {/each}
        </div>
        <div class="sliders">
          {#each group!.controls as c (c.key)}<StudioSlider {look} control={c} disabled={protoEdit.off.film} />{/each}
        </div>
      {:else if tool === 'crop'}
        <div class="chips">
          {#each ['Original', '1:1', '4:5', '3:2', '16:9'] as r (r)}<button type="button" class:on={r === 'Original'}
              >{r}</button
            >{/each}
        </div>
        <div class="sliders">
          <StudioSlider {look} control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
        </div>
      {:else if tool === 'masks'}
        <div class="chips">
          <button type="button" onclick={() => protoEdit.addMask('Brush')}>Brush</button>
          <button type="button" onclick={() => protoEdit.addMask('Linear gradient')}>Linear</button>
          <button type="button" onclick={() => protoEdit.addMask('Radial gradient')}>Radial</button>
        </div>
        <div class="sliders">
          {#each protoEdit.current.masks as m (m.id)}
            <p class="mask">
              {m.name} <button type="button" onclick={() => protoEdit.removeMask(m.id)}>Remove</button>
            </p>
            <input type="range" min="-3" max="3" step="0.1" bind:value={m.exposure} aria-label="Mask exposure" />
          {/each}
        </div>
      {:else if group}
        <div class="sliders">
          {#each group.controls as c (c.key)}<StudioSlider
              {look}
              control={c}
              disabled={protoEdit.off[group.key]}
            />{/each}
        </div>
      {/if}
    </section>

    <nav class="tools">
      {#each TOOLS as t (t.key)}
        <button type="button" class:on={tool === t.key} onclick={() => (tool = t.key)}>{t.label}</button>
      {/each}
    </nav>
  </div>
</div>

<style>
  .desk {
    height: 100%;
    display: grid;
    place-items: center;
    background: #0f0e0d;
  }
  .phone {
    width: 412px;
    height: min(915px, calc(100vh - 90px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: 36px;
    box-shadow:
      0 0 0 10px #050403,
      0 30px 80px rgb(0 0 0 / 0.6);
    background: var(--bg);
    color: var(--ink);
    font-family: var(--sans);
    font-size: calc(var(--body-size) + 1px);
    -webkit-font-smoothing: antialiased;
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
  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }
  :global(.phone .tag) {
    font-size: 12px;
    padding: 2px 8px;
    border-radius: 3px;
    background: rgb(0 0 0 / 0.55);
  }
  :global(.phone .handle) {
    background: var(--ink);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 60px;
    padding: 12px 12px 0;
  }
  .top .icon {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    color: var(--muted);
  }
  .top .text {
    height: 40px;
    padding: 0 12px;
    color: var(--muted);
  }
  .top .text.lit {
    color: var(--ink);
  }
  .top .done {
    height: 34px;
    margin-left: 6px;
    padding: 0 16px;
    border-radius: 17px;
    background: var(--ink);
    color: var(--bg);
    font-weight: 500;
  }
  .grow {
    flex: 1;
  }
  .photo {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: 8px 0;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  .crop {
    position: absolute;
    inset: 14% 8%;
    border: 1px solid rgb(255 255 255 / 0.85);
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.5);
    pointer-events: none;
  }
  .tool {
    height: 252px;
    flex: none;
    background: var(--panel);
    border-top: 1px solid var(--line);
    overflow-y: auto;
  }
  .tool-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 14px var(--pad) 8px;
  }
  .tool-name {
    font-family: var(--head);
    font-size: calc(var(--title-size) + 2px);
    font-weight: var(--title-weight);
  }
  .tool-sub {
    color: var(--muted);
  }
  .sw {
    position: relative;
    align-self: center;
    width: 36px;
    height: 20px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--muted);
    transition: transform 0.15s;
  }
  .sw.on {
    border-color: var(--accent);
  }
  .sw.on .knob {
    transform: translateX(16px);
    background: var(--accent);
  }
  .row {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding: 2px var(--pad) 12px;
    scrollbar-width: none;
  }
  .thumb {
    flex: 0 0 76px;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    text-align: left;
    line-height: 1.2;
    color: var(--muted);
    font-size: 12.5px;
  }
  .thumb img {
    width: 76px;
    height: 76px;
    object-fit: cover;
    display: block;
    margin-bottom: 6px;
    border-radius: 4px;
  }
  .thumb.on {
    color: var(--ink);
  }
  .thumb.on img {
    outline: 1.5px solid var(--accent);
    outline-offset: 2px;
  }
  .thumb-name {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .thumb-sub {
    display: block;
    font-size: 11.5px;
    font-family: var(--mono);
    opacity: 0.8;
  }
  .accent {
    color: var(--accent);
  }
  .sliders {
    padding: 0 var(--pad) 14px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 2px var(--pad) 12px;
  }
  .chips button {
    height: 36px;
    padding: 0 14px;
    border-radius: 18px;
    border: 1px solid var(--line-strong);
    color: var(--muted);
  }
  .chips button.on {
    color: var(--ink);
    border-color: var(--ink);
  }
  .mask {
    display: flex;
    justify-content: space-between;
    margin: 6px 0;
  }
  .mask + input {
    width: 100%;
    accent-color: var(--accent);
  }
  .tools {
    display: flex;
    flex: none;
    overflow-x: auto;
    padding: 4px 8px 22px;
    background: var(--panel);
    border-top: 1px solid var(--line);
    scrollbar-width: none;
  }
  .tools button {
    flex: 0 0 auto;
    height: 48px;
    padding: 0 12px;
    color: var(--muted);
    position: relative;
  }
  .tools button.on {
    color: var(--ink);
  }
  .tools button.on::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 6px;
    width: 4px;
    height: 4px;
    margin-left: -2px;
    border-radius: 50%;
    background: var(--accent);
  }

  /* ---------- per look ---------- */
  [data-look='print'] .tool-name {
    font-style: normal;
  }
  [data-look='print'] .tool-sub {
    font-family: var(--head);
    font-style: italic;
  }
  [data-look='print'] .done {
    background: var(--accent);
    color: var(--on-accent);
  }
  [data-look='instrument'] .thumb img,
  [data-look='instrument'] .chips button,
  [data-look='instrument'] .done {
    border-radius: 0;
  }
  [data-look='instrument'] .sw {
    width: 18px;
    height: 18px;
    border-radius: 0;
    border-color: var(--muted);
  }
  [data-look='instrument'] .knob {
    top: 4px;
    left: 4px;
    width: 8px;
    height: 8px;
    border-radius: 0;
    background: transparent;
  }
  [data-look='instrument'] .sw.on {
    border-color: var(--accent);
  }
  [data-look='instrument'] .sw.on .knob {
    transform: none;
    background: var(--accent);
  }
  [data-look='instrument'] .tools button.on::after {
    left: 12px;
    right: 12px;
    bottom: 8px;
    width: auto;
    height: 2px;
    margin: 0;
    border-radius: 0;
  }
  [data-look^='gallery'] .sw {
    border: 0;
    background: var(--line-strong);
  }
  [data-look^='gallery'] .sw.on {
    background: var(--accent);
  }
  [data-look^='gallery'] .sw.on .knob {
    background: var(--on-accent);
  }
  [data-look^='gallery'] .thumb {
    flex-basis: 96px;
  }
  [data-look^='gallery'] .thumb img {
    width: 96px;
    height: 64px;
    border-radius: 5px;
  }

  [data-look='resolve'] .tool-head {
    align-items: center;
    padding: 8px var(--pad);
    margin-bottom: 8px;
    background: var(--head-bar);
    border-bottom: 1px solid var(--line);
  }
  [data-look='resolve'] .thumb img {
    width: 84px;
    height: 56px;
    border-radius: 2px;
  }
  [data-look='resolve'] .thumb {
    flex-basis: 84px;
    font-size: 12px;
  }
  [data-look='resolve'] .chips button {
    border-radius: 3px;
  }
  [data-look='resolve'] .done {
    border-radius: 4px;
  }
  [data-look='resolve'] .sw {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border-color: var(--muted);
  }
  [data-look='resolve'] .knob {
    top: 4px;
    left: 4px;
    width: 8px;
    height: 8px;
    background: transparent;
  }
  [data-look='resolve'] .sw.on .knob {
    transform: none;
    background: var(--accent);
  }

  /* ---------- safelight (round 6) ---------- */
  .prints {
    gap: 8px;
    padding-top: 4px;
  }
  .print {
    position: relative;
    flex: 0 0 96px;
    height: 120px;
    overflow: hidden;
    border-radius: 6px;
    box-shadow:
      0 0 0 1px var(--line),
      0 6px 14px rgb(0 0 0 / 0.5);
  }
  .print img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  /* No hover on a phone: the name sits small on the print itself. */
  .print-cap {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 18px 7px 6px;
    font-size: 11.5px;
    font-weight: 500;
    text-align: left;
    color: #fff;
    background: linear-gradient(transparent, rgb(0 0 0 / 0.8));
  }
  .default-dot {
    position: absolute;
    top: 7px;
    right: 7px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 6px var(--accent);
  }
  /* Same still tiles as desktop: the chosen one pressed in, the rest matte and dim. */
  .cans {
    gap: 8px;
    padding-top: 4px;
    padding-bottom: 12px;
  }
  .can-btn {
    flex: 0 0 76px;
    height: 100px;
    display: grid;
    place-items: center;
    border-radius: 12px;
    background: linear-gradient(180deg, #111, #0a0a0a);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.05),
      0 0 0 1px rgb(255 255 255 / 0.03),
      0 6px 14px rgb(0 0 0 / 0.7);
  }
  .can-btn :global(.can) {
    filter: contrast(0.86) brightness(0.8) saturate(0.82);
  }
  .can-btn.on {
    background: #070707;
    box-shadow:
      inset 0 2px 6px rgb(0 0 0 / 0.9),
      inset 0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent),
      0 1px 0 rgb(255 255 255 / 0.04);
  }
  .can-btn.on :global(.can) {
    filter: contrast(0.92) brightness(0.98) saturate(0.95);
  }
  [data-look='gallery-safelight'] .tool {
    height: 292px;
  }
  [data-look='gallery-safelight'] .sw {
    width: 36px;
    height: 20px;
    border: 0;
    background: #0c0c0c;
    box-shadow:
      inset 0 1px 2px rgb(0 0 0 / 0.9),
      inset 0 0 0 1px rgb(255 255 255 / 0.06);
  }
  [data-look='gallery-safelight'] .knob {
    width: 14px;
    height: 14px;
    background: linear-gradient(180deg, #4a4a4a, #262626);
  }
  [data-look='gallery-safelight'] .sw.on .knob {
    background: radial-gradient(circle at 50% 40%, #ff8a72, var(--accent) 60%, #9e2f1f);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  [data-look='gallery-safelight'] .done {
    background: var(--ink);
    color: #000;
  }
</style>
