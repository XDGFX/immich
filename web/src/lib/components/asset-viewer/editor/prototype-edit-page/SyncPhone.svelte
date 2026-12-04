<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Variant P, "Phone": round 2's phone layout (VariantP) with Lightroom-mobile sync.
  // ⋯ → Copy settings opens a bottom sheet of per-panel toggles; hold a frame in the
  // filmstrip to start selecting, "select shoot" takes the lot, then Paste.
  import type { AssetResponseDto } from '@immich/sdk';
  import Photo from './Photo.svelte';
  import ShootTile from './ShootTile.svelte';
  import Slider from './Slider.svelte';
  import SyncStatus from './SyncStatus.svelte';
  import { thumbUrl } from './media.ts';
  import { DEFAULT_PRESET, FILMS, GROUPS, PRESETS, protoEdit } from './prototype-state.svelte.ts';
  import {
    PART_TREE,
    clip,
    copyToClipboard,
    job,
    nodeState,
    selection,
    setAll,
    setNode,
    shoot,
    syncUi,
  } from './sync-state.svelte.ts';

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

  let menu = $state(false);
  let copySheet = $state(false);
  let multi = $state(false);
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressed = false;
  const targets = $derived(selection.targets);

  function press(id: string) {
    longPressed = false;
    pressTimer = setTimeout(() => {
      longPressed = true;
      multi = true;
      selection.ids.add(id);
    }, 450);
  }

  function tap(id: string) {
    clearTimeout(pressTimer);
    if (longPressed) {
      longPressed = false;
    } else if (multi && id !== shoot.sourceId) {
      if (selection.ids.has(id)) {
        selection.ids.delete(id);
      } else {
        selection.ids.add(id);
      }
    } else {
      selection.active = id;
    }
  }

  function paste() {
    if (clip.board) {
      job.start(targets, clip.board.snap, clip.board.parts);
      multi = false;
    }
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
      <button type="button" class:lit={menu} onclick={() => (menu = !menu)} aria-label="More" aria-expanded={menu}
        >⋯</button
      >
      <button type="button" class="done" onclick={onClose}>done</button>
    </header>
    {#if menu}
      <div class="pmenu">
        <button type="button" onclick={() => ((menu = false), (copySheet = true))}>copy settings…</button>
        <button type="button" disabled={!clip.board} onclick={() => ((menu = false), (multi = true))}
          >paste settings to…</button
        >
        <button type="button" onclick={() => ((menu = false), protoEdit.resetAll())}>reset all</button>
      </div>
    {/if}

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
    <p class="hint">hold the photo to see the original · hold a frame below to select</p>

    <div class="pstrip">
      {#if multi}
        <div class="mbar">
          <button
            type="button"
            onclick={() => ((multi = false), selection.set(shoot.assets.filter((a) => a.id === shoot.sourceId)))}
            aria-label="Stop selecting">✕</button
          >
          <span class="grow">{targets.length} selected</span>
          <button type="button" onclick={() => selection.set(shoot.assets)}>select shoot</button>
          <button
            type="button"
            class="paste"
            disabled={!clip.board || targets.length === 0 || job.status === 'running'}
            onclick={paste}>paste</button
          >
        </div>
        {#if clip.board}<p class="clip">{clip.board.label} from {clip.board.from}</p>{:else}<p class="clip">
            nothing copied yet: ⋯ → copy settings
          </p>{/if}
      {/if}
      <div class="pframes">
        {#each shoot.assets as a (a.id)}
          <ShootTile
            asset={a}
            width="54px"
            height="54px"
            selected={multi && selection.ids.has(a.id)}
            active={selection.active === a.id}
            onpointerdown={() => press(a.id)}
            onclick={() => tap(a.id)}
          />
        {/each}
      </div>
    </div>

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

    {#if copySheet}
      <div class="scrim" role="presentation" onclick={() => (copySheet = false)}></div>
      <div class="bsheet" role="dialog" aria-label="Copy settings">
        <div class="bhead">
          <button type="button" onclick={() => (copySheet = false)}>cancel</button>
          <span class="grow">copy settings</span>
          <button
            type="button"
            class="paste"
            onclick={() => {
              copyToClipboard(syncUi.parts);
              copySheet = false;
            }}>copy</button
          >
        </div>
        <div class="ball">
          <button type="button" onclick={() => setAll(syncUi.parts, true)}>all</button>
          <button type="button" onclick={() => setAll(syncUi.parts, false)}>none</button>
        </div>
        {#each PART_TREE as node (node.key)}
          {@const s = nodeState(syncUi.parts, node)}
          <label class="toggle">
            <span
              >{node.label}{#if s === 'some'}<em> part</em>{/if}</span
            >
            <input
              type="checkbox"
              role="switch"
              checked={s !== 'none'}
              onchange={(e) => setNode(syncUi.parts, node, e.currentTarget.checked)}
            />
          </label>
        {/each}
      </div>
    {/if}
    <SyncStatus phone />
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
    position: relative;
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
    height: 176px;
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
  .pmenu {
    position: absolute;
    right: 70px;
    top: 56px;
    z-index: 30;
    display: flex;
    flex-direction: column;
    padding: 6px 0;
    background: var(--bench);
    border: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
  .pmenu button {
    padding: 8px 18px;
    text-align: left;
  }
  .pmenu button:disabled,
  .mbar button:disabled {
    opacity: 0.35;
  }
  .pstrip {
    background: #120f0c;
    border-top: 1px solid var(--line);
  }
  .mbar {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 40px;
    padding: 0 12px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
  }
  .mbar .paste,
  .bhead .paste {
    padding: 2px 14px;
    background: var(--ink);
    color: var(--bench);
  }
  .clip {
    margin: -4px 0 0;
    padding: 0 12px;
    font-size: 12px;
    color: var(--muted);
  }
  .pframes {
    display: flex;
    gap: 4px;
    padding: 6px 10px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-touch-callout: none;
    user-select: none;
  }
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 40;
    background: rgb(0 0 0 / 0.5);
  }
  .bsheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 41;
    padding: 8px 18px 26px;
    background: var(--bench);
    border-top: 1px solid var(--line);
    border-radius: 18px 18px 0 0;
  }
  .bhead {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 44px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 17px;
  }
  .bhead button:first-child {
    color: var(--muted);
  }
  .ball {
    display: flex;
    gap: 14px;
    margin-bottom: 6px;
    font-family: 'Alegreya Sans SC', sans-serif;
    color: var(--muted);
  }
  .toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 40px;
    border-bottom: 1px solid var(--line);
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .toggle input {
    appearance: none;
    width: 38px;
    height: 22px;
    border-radius: 11px;
    background: var(--line);
    position: relative;
    transition: background 0.15s;
  }
  .toggle input::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--ink);
    transition: transform 0.15s;
  }
  .toggle input:checked {
    background: var(--safe);
  }
  .toggle input:checked::after {
    transform: translateX(16px);
  }
  button:focus-visible {
    outline: 1px solid var(--safe);
    outline-offset: 2px;
  }
</style>
