<script lang="ts">
  // PROTOTYPE, throwaway. Round 3 (XDGFX/immich#17): the agreed darkroom layout (round 2's B)
  // in three looks that keep the darkroom as a feeling, not props. Same markup for all three;
  // `look` swaps type, colour, sliders, switches, film stocks and spacing.
  //   print      – a darkroom notebook: serif headings, hairline sliders, amber accent
  //   instrument – a light meter: one line per control, a scale and needle, safelight red
  //   gallery    – a print on the wall: one grotesk, larger type, soft bars, paper accent
  import type { AssetResponseDto } from '@immich/sdk';
  import { onMount } from 'svelte';
  import AccentPicker from './AccentPicker.svelte';
  import EditMenu from './EditMenu.svelte';
  import EditPrints from './EditPrints.svelte';
  import EditStatus from './EditStatus.svelte';
  import EditsList from './EditsList.svelte';
  import EditsPicker from './EditsPicker.svelte';
  import FilmBrowser from './FilmBrowser.svelte';
  import FilmCurrent from './FilmCurrent.svelte';
  import FilmPrints from './FilmPrints.svelte';
  import FilmSignature from './FilmSignature.svelte';
  import FlagMark from './FlagMark.svelte';
  import MaskList from './MaskList.svelte';
  import MaskStage from './MaskStage.svelte';
  import NoticeBar from './NoticeBar.svelte';
  import PrototypeSwitcher from '#lib/components/prototype/PrototypeSwitcher.svelte';
  import type { Snippet } from 'svelte';
  import {
    ADJ_GROUPS,
    KIND_NAME,
    MASK_VARIANTS,
    maskState as ms,
    maskUi,
    type BrushSettings,
  } from './mask-state.svelte.ts';
  import Photo from './Photo.svelte';
  import ProcessCompare from './ProcessCompare.svelte';
  import Scopes from './Scopes.svelte';
  import SegControl from './SegControl.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import StudioSlider from './StudioSlider.svelte';
  import ThisPhoto from './ThisPhoto.svelte';
  import { ACCENTS, accentUi } from './accent.svelte.ts';
  import { edits, editsUi } from './edits-state.svelte.ts';
  import { filmStyleUi } from './film-style.svelte.ts';
  import './looks.css';
  import type { StudioLook as Look } from './looks.ts';
  import { thumbUrl } from './media.ts';
  import {
    DEFAULT_PRESET,
    FILMS,
    GROUPS,
    PRESETS,
    PRESET_SECTIONS,
    protoEdit,
    type Preset,
  } from './prototype-state.svelte.ts';

  let { asset, onClose, look }: { asset: AssetResponseDto; onClose: () => void; look: Look } = $props();

  const thumb = $derived(thumbUrl(asset));
  let open = $state<Record<string, boolean>>({
    film: true,
    light: true,
    colour: true,
    'm-brush': true,
    'm-gradient': true,
    'm-mask': true,
    'm-Light': true,
    'm-Colour': true,
  });
  type IconName = Parameters<typeof StudioIcon>[1]['name'];
  const MASK_GROUP_ICON: Record<string, IconName> = { Light: 'light', Colour: 'colour', Effects: 'grade', Detail: 'detail' };
  const BRUSH_CONTROLS: { key: keyof BrushSettings; label: string; min: number; max: number }[] = [
    { key: 'size', label: 'Size', min: 1, max: 100 },
    { key: 'feather', label: 'Feather', min: 0, max: 100 },
    { key: 'flow', label: 'Flow', min: 1, max: 100 },
    { key: 'density', label: 'Density', min: 1, max: 100 },
  ];
  let historyOpen = $state(false);
  let browsing = $state(false);

  const suggestion = $derived(protoEdit.suggestedPreset());
  const samePreset = (a: Preset, b: Preset) =>
    (a.film ?? 'None') === (b.film ?? 'None') &&
    Object.keys({ ...a.apply, ...b.apply }).every((k) => (a.apply[k] ?? 0) === (b.apply[k] ?? 0));

  // Which way the mode content travels as it arrives: from the right when moving on through
  // Develop → Crop → Masks, from the left when going back. Works for clicks and shortcuts alike.
  const MODE_ORDER = ['develop', 'crop', 'mask'];
  let lastMode = protoEdit.mode;
  let modeDir = $state(1);
  $effect.pre(() => {
    const m = protoEdit.mode;
    modeDir = MODE_ORDER.indexOf(m) >= MODE_ORDER.indexOf(lastMode) ? 1 : -1;
    lastMode = m;
  });
  // Crop ratios, each drawn as a small frame of its shape (longest side 14 px).
  const RATIOS = [
    { label: 'Original', w: 0, h: 0 },
    { label: '1:1', w: 12, h: 12 },
    { label: '4:5', w: 11, h: 14 },
    { label: '3:2', w: 14, h: 9 },
    { label: '16:9', w: 14, h: 8 },
  ];
  let ratio = $state('Original');

  // History rows carry the icon of what they changed: the panel a slider belongs to, the film, a
  // preset, a mask, or a reset.
  type HistIcon = 'film' | 'geometry' | 'light' | 'colour' | 'detail' | 'grade' | 'preset' | 'mask' | 'reset';
  function histIcon(label: string): HistIcon {
    if (label.startsWith('Film:')) return 'film';
    if (label.startsWith('Preset:') || label.startsWith('Default preset')) return 'preset';
    if (label.startsWith('Add ') || label === 'Delete mask') return 'mask';
    if (label.startsWith('Reset')) return 'reset';
    const group = GROUPS.find((g) => g.controls.some((c) => label.startsWith(`${c.label} `)));
    return (group?.key as HistIcon) ?? 'light';
  }
  const stock = $derived(FILMS.find((f) => f.name === protoEdit.current.film) ?? FILMS[0]);
  const FRAMES = Array.from({ length: 16 }, (_, i) => i);
  const CURRENT_FRAME = 5;
  const stockName = (name: string) => (name === 'None' ? 'No film' : name.replace(/ \d+$/, ''));
  // Round 6 (safelight): big preset thumbnails, film canisters, scopes, panel icons.
  const sl = $derived(look === 'gallery-safelight');
  // XDGFX/immich#21: how an original's edits, process versions and flags appear (?edits=A|B|C).
  const es = $derived(sl ? editsUi.style : null);
  onMount(() => {
    if (sl) {
      edits.reset();
    }
  });
</script>

<svelte:head>
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400&family=Source+Sans+3:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500&family=IBM+Plex+Mono:wght@400;500&family=Hanken+Grotesk:wght@400;500;600&family=Inter:wght@400;500;600&display=swap"
  />
</svelte:head>

{#snippet maskPanel(key: string, label: string, icon: IconName, n: number, body: Snippet)}
  <!-- The develop panels' markup, so masks fold, animate and read the same. -->
  <section class="panel">
    <div class="panel-head">
      <button type="button" class="panel-title" onclick={() => (open[key] = !open[key])} aria-expanded={!!open[key]}>
        <span class="chev" class:open={open[key]}><StudioIcon name="chevron" size={12} /></span>
        <span class="gicon"><StudioIcon name={icon} /></span>
        <span class="title">{label}</span>
        {#if n}<span class="count">{n}</span>{/if}
      </button>
    </div>
    <div class="fold" class:open={open[key]} inert={!open[key]}>
      <div class="fold-inner">
        <div class="panel-body">{@render body()}</div>
      </div>
    </div>
  </section>
{/snippet}

{#snippet invertSwitch()}
  {@const c = ms.comp!}
  <button
    type="button"
    class="constrain"
    role="switch"
    aria-checked={c.invert}
    onclick={() => {
      c.invert = !c.invert;
      ms.commit('Invert component');
    }}
  >
    <span class="constrain-icon"><StudioIcon name={c.kind} size={14} /></span>
    <span class="constrain-text">
      <span>Invert</span>
      <span class="note">Affects everything outside the {c.kind === 'radial' ? 'ellipse' : 'gradient'}.</span>
    </span>
    <span class="sw" class:on={c.invert}><span class="knob"></span></span>
  </button>
{/snippet}

{#snippet toggle(key: string, label: string)}
  <button
    type="button"
    class="sw"
    class:on={!protoEdit.off[key]}
    role="switch"
    aria-checked={!protoEdit.off[key]}
    aria-label={`${label} on`}
    title={protoEdit.off[key] ? `Turn ${label} on` : `Turn ${label} off to compare`}
    onclick={() => protoEdit.toggleGroup(key)}><span class="knob"></span></button
  >
{/snippet}

{#if look === 'gallery-black'}<AccentPicker />{/if}
{#if sl}<EditsPicker />{/if}
<div
  class="studio"
  data-look={look}
  style:--accent={look === 'gallery-black' ? ACCENTS[accentUi.accent].colour : undefined}
>
  <header class="top">
    <button type="button" class="ghost" onclick={onClose} aria-label="Close editor"><StudioIcon name="close" /></button>
    <span class="file">{asset.originalFileName}</span>
    {#if es === 'B'}<EditMenu />{/if}
    <span class="spacer"></span>
    <span class="top-seg">
      <SegControl
        label="Compare"
        size="sm"
        value={protoEdit.compare}
        onchange={(v) => (protoEdit.compare = v)}
        options={[
          { value: 'single', label: 'Edit', icon: 'single' },
          { value: 'split', label: 'Split', icon: 'split' },
          { value: 'side', label: 'Side by side', icon: 'side', title: 'Side by side (Y)' },
        ]}
      />
    </span>
    <button
      type="button"
      class="ghost icon toggle"
      class:lit={protoEdit.showBefore}
      aria-pressed={protoEdit.showBefore}
      onclick={() => (protoEdit.showBefore = !protoEdit.showBefore)}
      title="Show the original (\)"
      aria-label="Show the original"><StudioIcon name="before" /></button
    >
    {#if es === 'B'}<EditStatus />{/if}
    <span class="divider"></span>
    <button type="button" class="ghost icon" onclick={() => protoEdit.undo()} title="⌘Z" aria-label="Undo"
      ><StudioIcon name="undo" /></button
    >
    <button type="button" class="ghost icon" onclick={() => protoEdit.redo()} title="⇧⌘Z" aria-label="Redo"
      ><StudioIcon name="redo" /></button
    >
    <button type="button" class="save" onclick={onClose}>Save</button>
  </header>

  <div class="body">
    <aside class="left" class:gone={protoEdit.panelsHidden} inert={protoEdit.panelsHidden}>
      <div class="pane">
        {#if es === 'A'}<EditsList />{/if}
        <h3 class="section">Presets</h3>
        {#if sl}
          <!-- Same thumbnails and captions as the film browser, sorted under the film's kind. Names are
               worked out from the settings (preset-naming.ts): the light it evokes, then the film. -->
          <div class="shelf">
            {#each PRESET_SECTIONS as sec (sec.title)}
              <section>
                <h4 class="shelf-head">{sec.title}</h4>
                <div class="shelf-grid">
                  {#each sec.items as p (p.name)}
                    <button
                      type="button"
                      class="pitem"
                      aria-label={p.name}
                      title={p.detail.join(' · ')}
                      onmouseenter={() => (protoEdit.hoverPreset = p.name)}
                      onmouseleave={() => (protoEdit.hoverPreset = null)}
                      onfocus={() => (protoEdit.hoverPreset = p.name)}
                      onblur={() => (protoEdit.hoverPreset = null)}
                      onclick={() => protoEdit.applyPreset(p.name)}
                    >
                      <span class="pthumb">
                        <img
                          src={thumb}
                          alt=""
                          style:filter={protoEdit.filter(protoEdit.withPreset(protoEdit.current, p.name), false)}
                        />
                      </span>
                      <span class="ptitle"
                        >{p.mood}{#if p.name === DEFAULT_PRESET}<i
                            class="default-mark"
                            title="Default: applied to unedited photos"
                          ></i>{/if}</span
                      >
                      <span class="psub"
                        >{p.filmLabel ||
                          p.detail.filter((d) => d !== p.mood.toLowerCase()).join(', ') ||
                          'Partial'}</span
                      >
                    </button>
                  {/each}
                </div>
              </section>
            {/each}
          </div>
        {/if}
        <div class="presets" hidden={sl}>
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
              <span class="cap">
                <span class="cap-name">{p.name}</span>
                {#if p.name === DEFAULT_PRESET}<span class="tagline accent" title="Applied to unedited photos"
                    >Default</span
                  >{:else if p.partial}<span class="tagline" title="Sets only some controls">Partial</span>{/if}
              </span>
            </button>
          {/each}
        </div>
        {#if sl}
          <!-- Saving needs no name: it shows what this edit would be called, or that it already exists. -->
          {@const match = PRESETS.find((p) => !p.partial && samePreset(p, suggestion))}
          <button type="button" class="link save-as" disabled={!!match} title={suggestion.detail.join(' · ')}>
            {#if match}Matches {match.name}{:else}Save as <span class="ink">{suggestion.name}</span>{/if}
          </button>
        {:else}
          <button type="button" class="link">Save current as preset…</button>
        {/if}

        <button
          type="button"
          class="hist-head"
          onclick={() => (historyOpen = !historyOpen)}
          aria-expanded={historyOpen}
        >
          <h3 class="section">History</h3>
          <span class="count">{protoEdit.cursor + 1}</span>
          <span class="chev" class:open={historyOpen}><StudioIcon name="chevron" size={12} /></span>
        </button>
        <div class="fold" class:open={historyOpen} inert={!historyOpen}>
          <div class="fold-inner">
            <ol class="hist">
              {#each protoEdit.history as h, i (i)}
                <li>
                  <button
                    type="button"
                    class:on={i === protoEdit.cursor}
                    class:future={i > protoEdit.cursor}
                    onclick={() => protoEdit.jump(i)}
                    ><span class="hicon"><StudioIcon name={histIcon(h.label)} size={13} /></span>{h.label}</button
                  >
                </li>
              {/each}
            </ol>
          </div>
        </div>
      </div>
    </aside>

    <main class="centre">
      {#if es === 'A'}<NoticeBar />{/if}
      <div class="photo">
        <Photo {asset} labelClass="tag" handleClass="handle" />
        {#if es && edits.comparing}
          <ProcessCompare {asset} />
        {:else if es && edits.holding}
          <ProcessCompare {asset} mode="hold" showNew={edits.holding === 'new'} />
        {/if}
        {#if protoEdit.mode === 'crop'}
          <div class="crop-frame" aria-hidden="true"></div>
        {/if}
        {#if protoEdit.compare === "single" && !(es && (edits.comparing || edits.holding))}
          <MaskStage {asset} interactive={protoEdit.mode === "mask"} />
        {/if}
        {#if protoEdit.mode === "mask" && maskUi.variant === "A"}<MaskList layout="float" />{/if}
      </div>
      {#if protoEdit.mode === "mask" && maskUi.variant === "C"}<MaskList layout="strip" />{/if}
      {#if es === 'C'}<EditPrints {asset} />{/if}
      <div
        class="fold strip-fold"
        class:open={protoEdit.filmstrip && !protoEdit.panelsHidden}
        inert={!protoEdit.filmstrip || protoEdit.panelsHidden}
      >
        <div class="fold-inner">
          <div class="strip">
            <div class="frames">
              {#each FRAMES as i (i)}
                <span class={['frame', i === CURRENT_FRAME && 'current']}>
                  <img
                    src={thumb}
                    alt=""
                    style:filter={i === CURRENT_FRAME ? protoEdit.filter(protoEdit.current, false) : 'none'}
                  />
                </span>
              {/each}
            </div>
            <button type="button" class="ghost strip-toggle" onclick={() => (protoEdit.filmstrip = false)}>Hide</button>
          </div>
        </div>
      </div>
      {#if !protoEdit.filmstrip && !protoEdit.panelsHidden}
        <button type="button" class="ghost strip-show" onclick={() => (protoEdit.filmstrip = true)}>Show shoot</button>
      {/if}
    </main>

    <aside class="right" class:gone={protoEdit.panelsHidden} inert={protoEdit.panelsHidden}>
      <div class="pane">
        {#if es === 'C'}<ThisPhoto />{/if}
        {#if sl}<Scopes {asset} />{/if}
        <div class="modes">
          <SegControl
            label="Mode"
            value={protoEdit.mode}
            onchange={(v) => (protoEdit.mode = v)}
            options={[
              { value: 'develop', label: 'Develop', icon: 'develop' },
              { value: 'crop', label: 'Crop', icon: 'crop', title: 'Crop (R)' },
              { value: 'mask', label: 'Masks', icon: 'mask', title: 'Masks (K)' },
            ]}
          />
        </div>

        {#key protoEdit.mode}
          <div class="mode-view" style:--dir={modeDir}>
            {#if protoEdit.mode === 'crop'}
              <section class="mode-body">
                <!-- Ratios: a small frame of each shape with its name. -->
                <div class="ratios" role="group" aria-label="Aspect ratio">
                  {#each RATIOS as r (r.label)}
                    <button type="button" class="ratio" class:on={ratio === r.label} onclick={() => (ratio = r.label)}>
                      {#if r.w}
                        <span class="shape"><i style:width={`${r.w}px`} style:height={`${r.h}px`}></i></span>
                      {:else}
                        <span class="shape"><StudioIcon name="original" /></span>
                      {/if}
                      <span class="ratio-name">{r.label}</span>
                    </button>
                  {/each}
                </div>
                <StudioSlider {look} control={GROUPS.find((g) => g.key === 'geometry')!.controls[0]} />
                <button
                  type="button"
                  class="constrain"
                  role="switch"
                  aria-checked={protoEdit.constrainCrop}
                  onclick={() => (protoEdit.constrainCrop = !protoEdit.constrainCrop)}
                >
                  <span class="constrain-icon"><StudioIcon name="lock" size={14} /></span>
                  <span class="constrain-text">
                    <span>Keep photo in frame</span>
                    <span class="note">Zooms in as you rotate, and back out as you straighten.</span>
                  </span>
                  <span class="sw" class:on={protoEdit.constrainCrop}><span class="knob"></span></span>
                </button>
                <p class="note">Drag the corners on the photo. Enter or R to finish.</p>
              </section>
            {:else if protoEdit.mode === 'mask'}
              {#if maskUi.variant === 'B'}<MaskList layout="panel" />{/if}
              {#if ms.tool && ms.tool !== 'brush'}
                <p class="note mask-cue">
                  Drag on the photo to place the {KIND_NAME[ms.tool].toLowerCase()}. Esc cancels.
                </p>
              {/if}
              {#if ms.tool === 'brush' || ms.comp?.kind === 'brush'}
                {@const s = ms.brushes[ms.brush]}
                {#snippet brushBody()}
                  <SegControl
                    label="Brush"
                    value={ms.altErase ? 'erase' : ms.brush}
                    onchange={(v) => {
                      ms.brush = v;
                      ms.tool = 'brush';
                    }}
                    options={[
                      { value: 'A', label: 'A', title: 'Brush A' },
                      { value: 'B', label: 'B', title: 'Brush B' },
                      { value: 'erase', label: 'Erase', title: 'Erase (hold Alt)' },
                    ]}
                  />
                  <div class="sliders">
                    {#each BRUSH_CONTROLS as c (c.key)}
                      <StudioSlider {look} control={c} value={s[c.key]} onset={(v) => (s[c.key] = v)} />
                    {/each}
                  </div>
                  <p class="note">Alt erases. Scroll or [ ] for size, with ⇧ for feather.</p>
                {/snippet}
                {@render maskPanel('m-brush', 'Brush', 'brush', 0, brushBody)}
              {:else if ms.comp?.kind === 'radial'}
                {@const c = ms.comp}
                {#snippet radialBody()}
                  <div class="sliders">
                    <StudioSlider
                      {look}
                      control={{ key: 'feather', label: 'Feather', min: 0, max: 100 }}
                      value={c.feather}
                      onset={(v) => (c.feather = v)}
                      ondone={() => ms.commit('Radial feather')}
                    />
                  </div>
                  {@render invertSwitch()}
                {/snippet}
                {@render maskPanel('m-gradient', 'Radial gradient', 'radial', 0, radialBody)}
              {:else if ms.comp?.kind === 'linear'}
                {#snippet linearBody()}{@render invertSwitch()}{/snippet}
                {@render maskPanel('m-gradient', 'Linear gradient', 'linear', 0, linearBody)}
              {/if}
              {#if ms.mask}
                {@const m = ms.mask}
                {#snippet amountBody()}
                  <div class="sliders">
                    <StudioSlider
                      {look}
                      control={{ key: 'amount', label: 'Amount', min: -100, max: 100 }}
                      value={m.amount - 100}
                      onset={(v) => (m.amount = v + 100)}
                      ondone={() => ms.commit('Mask amount')}
                    />
                  </div>
                {/snippet}
                {@render maskPanel('m-mask', m.name, 'mask', 0, amountBody)}
                {#each ADJ_GROUPS as g (g.label)}
                  {#snippet adjBody()}
                    <div class="sliders">
                      {#each g.controls as c (c.key)}
                        <StudioSlider
                          {look}
                          control={c}
                          value={m.adj[c.key]}
                          onset={(v) => ms.setAdj(c.key, v)}
                          ondone={() => ms.commit(`Mask ${c.label.toLowerCase()}`)}
                        />
                      {/each}
                    </div>
                  {/snippet}
                  {@render maskPanel(
                    `m-${g.label}`,
                    g.label,
                    MASK_GROUP_ICON[g.label],
                    g.controls.filter((c) => m.adj[c.key] !== 0).length,
                    adjBody,
                  )}
                {/each}
                <div class="foot">
                  <button type="button" class="link" onclick={() => ms.resetAdj()}>Reset mask</button>
                </div>
              {:else if !ms.tool}
                <p class="note mask-cue">Pick a tool to start a mask: K brush, M linear, ⇧M radial.</p>
              {/if}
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
                      <span class="chev" class:open={open[g.key]}><StudioIcon name="chevron" size={12} /></span>
                      {#if sl}<span class="gicon"><StudioIcon name={g.key as 'film'} /></span>{/if}
                      <span class="title">{g.label}</span>
                      {#if es === 'B'}<FlagMark flags={edits.flagsIn(g.key)} />{/if}
                      {#if g.key === 'film' && !open.film}<span class="count">{stockName(stock.name)}</span
                        >{:else if n}<span class="count">{n}</span>{/if}
                    </button>
                    {@render toggle(g.key, g.label)}
                  </div>
                  <div class="fold" class:open={open[g.key]} inert={!open[g.key]}>
                    <div class="fold-inner">
                      <div class="panel-body">
                        {#if g.key === 'film'}
                          <p class="stock-now" hidden={sl}>
                            <span class="stock-now-name">{stockName(stock.name)}</span>
                            {#if stock.iso}<span class="stock-now-iso">{stock.iso}</span>{/if}
                          </p>
                          {#if sl}
                            {#if filmStyleUi.style === 'edge'}
                              <!-- Only the chosen stock lives in the panel, as plain type and its
                                   signature; clicking it opens the browser with every stock. -->
                              <FilmCurrent {stock} onopen={() => (browsing = true)} />
                            {:else if filmStyleUi.style === 'signature'}
                              <FilmSignature />
                            {:else}
                              <FilmPrints {thumb} />
                            {/if}
                          {/if}
                          <div class="stocks" hidden={sl}>
                            {#each FILMS as f (f.name)}
                              <button
                                type="button"
                                class="stock"
                                class:on={f.name === stock.name}
                                onclick={() => protoEdit.setFilm(f.name)}
                                title={f.name}
                              >
                                <img
                                  src={thumb}
                                  alt=""
                                  style:filter={protoEdit.filter({ ...protoEdit.current, film: f.name }, false)}
                                />
                                <span class="stock-name">{stockName(f.name)}</span>
                                <span class="stock-iso">{f.iso || ''}</span>
                              </button>
                            {/each}
                          </div>
                        {/if}
                        <div class="sliders">
                          {#each g.controls as c (c.key)}
                            {@const flag = es === 'B' ? edits.flagFor(c.key) : undefined}
                            <div class="flag-wrap">
                              <StudioSlider {look} control={c} disabled={protoEdit.off[g.key]} />
                              {#if flag}<span class="slider-flag"><FlagMark flags={[flag]} /></span>{/if}
                            </div>
                          {/each}
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              {/each}
              <div class="foot">
                <button type="button" class="link" onclick={() => protoEdit.copy()}
                  >{protoEdit.copied ? 'Edit copied' : 'Copy edit'} <kbd>⇧⌘C</kbd></button
                >
                <button type="button" class="link" onclick={() => protoEdit.resetAll()}>Reset all</button>
              </div>
            {/if}
          </div>
        {/key}
      </div>
    </aside>
    {#if browsing && !protoEdit.panelsHidden}
      <div class="browser-slot">
        <FilmBrowser {thumb} onclose={() => (browsing = false)} />
      </div>
    {/if}
  </div>
</div>

{#if protoEdit.mode === 'mask'}
  <PrototypeSwitcher param="masks" raised variants={MASK_VARIANTS} bind:current={maskUi.variant} />
{/if}

<style>
  /* XDGFX/immich#21, variant B: an import mark sits in the gutter left of its slider. */
  .flag-wrap {
    position: relative;
  }
  .slider-flag {
    position: absolute;
    left: -13px;
    top: 9px;
    display: flex;
  }
  /* ---------- shared structure ---------- */
  .studio {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    font-family: var(--sans);
    font-size: var(--body-size);
    -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
    caret-color: var(--accent);
    scrollbar-color: var(--line-strong) transparent;
    /* Motion: one set of curves and durations for the whole editor. Arrivals decelerate long and
       soft; exits are shorter and symmetrical, so leaving never holds you up. */
    --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
    --t-fade: 180ms;
    --t-fade-exit: 120ms;
    --t-fold: 340ms;
    --t-fold-exit: 220ms;
    --t-layout: 420ms;
    --t-layout-exit: 280ms;
  }
  .studio ::selection {
    background: color-mix(in srgb, var(--accent) 35%, transparent);
    color: var(--ink);
  }
  button {
    color: inherit;
    transition:
      color 0.15s ease-out,
      background-color 0.15s ease-out;
  }
  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }
  kbd {
    font-family: var(--mono);
    font-size: 0.8em;
    color: var(--muted);
    margin-left: 4px;
  }
  :global(.studio .tag) {
    font-family: var(--sans);
    font-size: 12px;
    color: var(--ink);
    background: rgb(0 0 0 / 0.55);
    padding: 2px 8px;
    border-radius: var(--r-sm, 3px);
  }
  :global(.studio .handle) {
    background: var(--ink);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 48px;
    padding: 0 var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .file {
    margin-left: 8px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .spacer {
    flex: 1;
  }
  .divider {
    width: 1px;
    height: 18px;
    margin: 0 6px;
    background: var(--line-strong);
  }
  .ghost {
    padding: 4px 8px;
    color: var(--muted);
    border-radius: 4px;
  }
  .ghost:hover,
  .ghost.lit {
    color: var(--ink);
  }
  .ghost.icon,
  .top > .ghost:first-child {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
  }
  .top-seg {
    margin-right: 6px;
  }
  .ghost.toggle.lit {
    color: var(--accent);
  }
  /* Crop ratios: a small frame of each shape over its name. */
  .ratios {
    display: flex;
    justify-content: center;
    gap: 4px;
    margin-bottom: 14px;
  }
  .ratio {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    width: 56px;
    height: 56px;
    border-radius: var(--r-md, 6px);
    color: var(--muted);
    transition:
      color 0.15s ease-out,
      background-color 0.15s ease-out;
  }
  .ratio:hover {
    color: var(--ink);
    background: color-mix(in srgb, var(--raised) 55%, transparent);
  }
  .ratio.on {
    color: var(--ink);
    background: var(--raised);
  }
  .shape {
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
  }
  .shape i {
    border: 1.5px solid currentColor;
    border-radius: 2px;
  }
  .ratio-name {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
  .constrain {
    display: grid;
    grid-template-columns: 16px 1fr auto;
    align-items: center;
    column-gap: 10px;
    width: 100%;
    margin-top: 10px;
    padding: 8px 0;
    text-align: left;
  }
  .constrain-icon {
    color: var(--muted);
  }
  .constrain-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .constrain-text .note {
    margin: 0;
    font-size: 12px;
  }
  .save {
    margin-left: 8px;
    padding: 5px 18px;
    border-radius: var(--r-md, 5px);
    background: var(--ink);
    color: var(--bg);
    font-weight: 500;
  }
  /* The film browser sits over the right-hand column only; the photo stays in view to preview on. */
  .browser-slot {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: var(--right-w);
    pointer-events: none;
  }
  .browser-slot > :global(*) {
    pointer-events: auto;
  }
  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .section {
    margin: 0;
    font-family: var(--head);
    font-size: var(--title-size);
    font-weight: var(--title-weight);
    color: var(--ink);
  }
  /* Side panels are shells that close to nothing on Tab; the pane inside keeps its width, so the
     content slides out of view whole instead of rewrapping as the shell narrows. */
  .left {
    width: var(--left-w);
    flex: none;
    overflow: hidden auto;
    background: var(--panel);
    border-right: 1px solid var(--line);
    transition:
      width var(--t-layout) var(--ease-out),
      opacity var(--t-fade) ease-out,
      border-color var(--t-fade) ease-out;
  }
  .left .pane {
    width: var(--left-w);
    padding: var(--pad);
  }
  .left.gone,
  .right.gone {
    width: 0;
    opacity: 0;
    border-color: transparent;
    transition:
      width var(--t-layout-exit) var(--ease-in-out),
      opacity var(--t-fade-exit) ease-in,
      border-color var(--t-fade-exit) ease-in;
  }
  .presets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 10px;
    margin: 12px 0 16px;
  }
  .preset {
    text-align: left;
  }
  .preset img {
    display: block;
    width: 100%;
    aspect-ratio: 3 / 2;
    object-fit: cover;
    border-radius: 3px;
    transition: transform 0.12s;
  }
  .preset:hover img,
  .preset:focus-visible img {
    outline: 1px solid var(--ink);
    outline-offset: 2px;
  }
  .cap {
    display: block;
    margin-top: 6px;
    line-height: 1.25;
  }
  .cap-name {
    display: block;
  }
  .tagline {
    display: block;
    font-size: 0.85em;
    color: var(--muted);
  }
  .tagline.accent {
    color: var(--accent);
  }
  .link {
    color: var(--muted);
  }
  .link:hover {
    color: var(--ink);
  }
  .hist-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    margin-top: 28px;
  }
  .count {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    font-family: var(--sans);
    font-size: var(--body-size);
    font-weight: 400;
  }
  .chev {
    display: inline-block;
    align-self: center;
    width: 12px;
    color: var(--muted);
    transition: transform var(--t-fold) var(--ease-out);
  }
  .hist-head .chev {
    margin-left: auto;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .hist {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  .hist button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 4px 8px;
    color: var(--muted);
    border-radius: var(--r-sm, 3px);
  }
  .hicon {
    flex: none;
    opacity: 0.75;
  }
  .hist button.on .hicon {
    opacity: 1;
    color: var(--accent);
  }
  .hist button.on {
    color: var(--ink);
    background: var(--line);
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
    padding: 28px;
    background: var(--stage, transparent);
  }
  .crop-frame {
    position: absolute;
    inset: 12%;
    border: 1px solid rgb(255 255 255 / 0.8);
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.5);
    pointer-events: none;
    background:
      linear-gradient(
        90deg,
        transparent calc(33.33% - 0.5px),
        rgb(255 255 255 / 0.25) 0 calc(33.33% + 0.5px),
        transparent 0 calc(66.67% - 0.5px),
        rgb(255 255 255 / 0.25) 0 calc(66.67% + 0.5px),
        transparent 0
      ),
      linear-gradient(
        transparent calc(33.33% - 0.5px),
        rgb(255 255 255 / 0.25) 0 calc(33.33% + 0.5px),
        transparent 0 calc(66.67% - 0.5px),
        rgb(255 255 255 / 0.25) 0 calc(66.67% + 0.5px),
        transparent 0
      );
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px var(--pad) 12px;
    border-top: 1px solid var(--line);
  }
  .frames {
    display: flex;
    flex: 1;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .frame {
    flex: 0 0 auto;
    height: 60px;
    aspect-ratio: 3 / 2;
    opacity: 0.5;
    transition: opacity 0.12s;
  }
  .frame:hover {
    opacity: 0.85;
  }
  .frame.current {
    opacity: 1;
    box-shadow: 0 2px 0 var(--accent);
  }
  .frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: var(--r-sm, 2px);
  }
  .strip-show {
    align-self: center;
    margin-bottom: 8px;
  }
  .right {
    width: var(--right-w);
    flex: none;
    overflow: hidden auto;
    background: var(--panel);
    border-left: 1px solid var(--line);
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
    transition:
      width var(--t-layout) var(--ease-out),
      opacity var(--t-fade) ease-out,
      border-color var(--t-fade) ease-out;
  }
  .right .pane {
    width: var(--right-w);
  }

  /* The fold: every part of the editor that opens and closes (panels, history, the filmstrip) moves
     the same way. Height eases open on a long deceleration and the contents settle in a beat behind;
     closing is quicker and the contents leave first. It is a CSS transition on grid rows, so a
     second click mid-way simply reverses from where it is. */
  .fold {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows var(--t-fold-exit) var(--ease-in-out);
  }
  .fold.open {
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--t-fold) var(--ease-out);
  }
  .fold-inner {
    min-height: 0;
    overflow: hidden;
  }
  .fold-inner > * {
    opacity: 0;
    transform: translateY(-6px);
    transition:
      opacity var(--t-fade-exit) ease-in,
      transform var(--t-fold-exit) var(--ease-in-out);
  }
  .fold.open .fold-inner > * {
    opacity: 1;
    transform: none;
    transition:
      opacity var(--t-fade) ease-out 60ms,
      transform var(--t-fold) var(--ease-out);
  }
  /* The filmstrip rises from below rather than dropping from above. */
  .strip-fold .fold-inner > * {
    transform: translateY(8px);
  }
  .strip-fold.open .fold-inner > * {
    transform: none;
  }
  /* Switching Develop, Crop and Masks: a short crossfade, nothing that travels. */
  /* The new mode's content arrives from the side you moved towards, on the arrival curve. */
  .mode-view {
    animation: mode-in var(--t-fold) var(--ease-out) both;
  }
  @keyframes mode-in {
    from {
      opacity: 0;
      transform: translateX(calc(var(--dir, 1) * 18px));
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .studio {
      --t-fold: 1ms;
      --t-fold-exit: 1ms;
      --t-layout: 1ms;
      --t-layout-exit: 1ms;
    }
    .fold-inner > *,
    .strip-fold .fold-inner > * {
      transform: none;
    }
    .mode-view {
      animation: mode-fade var(--t-fade) ease-out both;
    }
  }
  @keyframes mode-fade {
    from {
      opacity: 0;
    }
  }
  /* Rows of options sit centred in the panel. */
  .modes {
    display: flex;
    justify-content: center;
    padding: 12px var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .panel {
    border-bottom: 1px solid var(--line);
  }
  .panel-head {
    display: flex;
    align-items: center;
    padding: 0 var(--pad) 0 calc(var(--pad) - 14px);
  }
  .panel-title {
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex: 1;
    min-width: 0;
    padding: 12px 0 10px;
    text-align: left;
  }
  .title {
    font-family: var(--head);
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .panel-title .count {
    margin-left: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .panel.off .title {
    color: var(--muted);
  }
  .panel-body {
    padding: 0 var(--pad) 14px;
  }
  .sliders {
    display: flex;
    flex-direction: column;
  }

  /* The on/off switch: a small pill everywhere, styled per look below. */
  .sw {
    position: relative;
    flex: none;
    width: 26px;
    height: 14px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    transition:
      background 0.15s,
      border-color 0.15s;
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
    transition:
      transform 0.15s,
      background 0.15s;
  }
  .sw.on .knob {
    transform: translateX(12px);
    background: var(--ink);
  }

  .stock-now {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 10px;
  }
  .stock-now-name {
    font-family: var(--head);
    font-size: calc(var(--title-size) + 1px);
  }
  .stock-now-iso {
    color: var(--muted);
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
  }
  .stocks {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px 6px;
    margin-bottom: 12px;
  }
  .stock {
    display: flex;
    flex-direction: column;
    text-align: left;
    color: var(--muted);
    line-height: 1.2;
  }
  .stock img {
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    border-radius: 2px;
    margin-bottom: 4px;
    opacity: 0.85;
  }
  .stock:hover,
  .stock.on {
    color: var(--ink);
  }
  .stock:hover img,
  .stock.on img {
    opacity: 1;
  }
  .stock.on img {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }
  .stock-name {
    font-size: 11.5px;
  }
  .stock-iso {
    font-size: 11px;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }
  .mask-cue {
    padding: 14px var(--pad);
  }
  .foot {
    display: flex;
    justify-content: space-between;
    padding: 14px var(--pad);
  }
  .mode-body {
    padding: 14px var(--pad);
  }
  .note {
    color: var(--muted);
    margin: 10px 0 0;
  }

  /* ---------- print ---------- */
  [data-look='print'] .title,
  [data-look='print'] .section {
    letter-spacing: 0.005em;
  }
  [data-look='print'] .stock-now-name {
    font-style: italic;
  }
  [data-look='print'] .tagline {
    font-family: var(--head);
    font-style: italic;
    font-size: 12.5px;
  }
  [data-look='print'] .save {
    background: var(--accent);
    color: var(--on-accent);
  }
  [data-look='print'] .sw.on {
    border-color: var(--accent);
  }
  [data-look='print'] .sw.on .knob {
    background: var(--accent);
  }

  /* ---------- instrument ---------- */
  [data-look='instrument'] .seg,
  [data-look='instrument'] .seg button,
  [data-look='instrument'] .save,
  [data-look='instrument'] .modes button,
  [data-look='instrument'] .preset img,
  [data-look='instrument'] .stock img,
  [data-look='instrument'] .frame img {
    border-radius: 0;
  }
  [data-look='instrument'] .modes {
    padding: 0;
    gap: 0;
  }
  [data-look='instrument'] .modes button {
    padding: 10px 0 9px;
  }
  [data-look='instrument'] .modes button.on {
    background: none;
    box-shadow: inset 0 -2px var(--accent);
  }
  [data-look='instrument'] .panel-title {
    padding: 10px 0 8px;
  }
  [data-look='instrument'] .panel-body {
    padding-bottom: 10px;
  }
  /* A square switch: an empty frame when off, a filled safelight square when on. */
  [data-look='instrument'] .sw {
    width: 12px;
    height: 12px;
    border-radius: 0;
    border-color: var(--muted);
  }
  [data-look='instrument'] .knob {
    top: 2px;
    left: 2px;
    width: 6px;
    height: 6px;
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
  /* Stocks as a list: a small proof on this photo, the name, the speed in the margin. */
  [data-look='instrument'] .stock-now {
    display: none;
  }
  [data-look='instrument'] .stocks {
    grid-template-columns: 1fr;
    gap: 0;
    margin-bottom: 8px;
    border-top: 1px solid var(--line);
  }
  [data-look='instrument'] .stock {
    flex-direction: row;
    align-items: center;
    gap: 10px;
    height: 32px;
    padding: 0 6px 0 0;
    border-bottom: 1px solid var(--line);
  }
  [data-look='instrument'] .stock img {
    width: 36px;
    height: 24px;
    aspect-ratio: auto;
    margin: 0;
  }
  [data-look='instrument'] .stock.on {
    box-shadow: inset 2px 0 var(--accent);
    padding-left: 8px;
  }
  [data-look='instrument'] .stock.on img {
    outline: none;
  }
  [data-look='instrument'] .stock-name {
    flex: 1;
    font-size: 12.5px;
  }
  [data-look='instrument'] .stock-iso {
    font-size: 11.5px;
  }
  [data-look='instrument'] .frame.current {
    box-shadow: 0 0 0 1px var(--accent);
  }

  /* ---------- gallery ---------- */
  [data-look^='gallery'] .top {
    height: 56px;
  }
  [data-look^='gallery'] .presets {
    grid-template-columns: 1fr;
    gap: 14px;
  }
  [data-look^='gallery'] .preset {
    display: grid;
    grid-template-columns: 84px 1fr;
    align-items: center;
    gap: 12px;
  }
  [data-look^='gallery'] .preset .cap {
    margin: 0;
  }
  [data-look^='gallery'] .preset img {
    border-radius: 4px;
  }
  [data-look^='gallery'] .panel-title {
    padding: 16px 0 12px;
  }
  [data-look^='gallery'] .panel-body {
    padding-bottom: 18px;
  }
  [data-look^='gallery'] .stocks {
    grid-template-columns: repeat(3, 1fr);
    gap: 14px 10px;
  }
  [data-look^='gallery'] .stock img {
    aspect-ratio: 3 / 2;
    border-radius: 4px;
    margin-bottom: 6px;
  }
  /* Name on one line, speed beneath, so "Tri-X" and "Delta" read with their speeds and rows line up. */
  [data-look^='gallery'] .stock-name {
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  [data-look^='gallery'] .stock-iso {
    min-height: 1.2em;
    margin-top: 1px;
    font-size: 11.5px;
  }
  [data-look^='gallery'] .sw {
    width: 32px;
    height: 18px;
    border-radius: 9px;
    border: 0;
    background: var(--line-strong);
  }
  [data-look^='gallery'] .knob {
    top: 3px;
    left: 3px;
    width: 12px;
    height: 12px;
    background: var(--muted);
  }
  [data-look^='gallery'] .sw.on {
    background: var(--accent);
  }
  [data-look^='gallery'] .sw.on .knob {
    transform: translateX(14px);
    background: var(--on-accent);
  }
  [data-look^='gallery'] .frame {
    height: 68px;
  }
  [data-look^='gallery'] .frame img {
    border-radius: var(--r-sm, 3px);
  }

  /* ---------- gallery on black: one raised step for anything pressed or hovered ---------- */
  [data-look^='gallery-'] .modes button.on,
  [data-look^='gallery-'] .seg button.on,
  [data-look^='gallery-'] .hist button.on {
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  [data-look^='gallery-'] .ghost:hover,
  [data-look^='gallery-'] .modes button:hover:not(.on) {
    background: var(--raised);
  }
  [data-look^='gallery-'] .panel-head:hover .chev,
  [data-look^='gallery-'] .hist-head:hover .chev {
    color: var(--ink);
  }
  [data-look^='gallery-'] .save:hover {
    background: var(--accent);
  }
  [data-look^='gallery-'] .preset img,
  [data-look^='gallery-'] .stock img,
  [data-look^='gallery-'] .frame img {
    box-shadow: 0 0 0 1px var(--line);
  }

  /* ---------- safelight (round 6) ---------- */
  .studio [hidden] {
    display: none !important;
  }
  /* Presets as prints: big thumbnails, the name rises over the photo on hover. */
  /* Presets, laid out like the film browser: a 3:2 preview with a hairline edge, plain type below. */
  .shelf {
    margin: 12px 0 14px;
  }
  .shelf section + section {
    margin-top: 16px;
  }
  .shelf-head {
    margin: 0 0 8px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .shelf-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 10px;
  }
  .pitem {
    display: flex;
    flex-direction: column;
    min-width: 0;
    text-align: left;
  }
  .pthumb {
    display: block;
    margin-bottom: 6px;
    aspect-ratio: 3 / 2;
    overflow: hidden;
    border-radius: var(--r-sm, 4px);
    box-shadow: 0 0 0 1px var(--line);
    transition: box-shadow 0.15s ease-out;
  }
  .pthumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pitem:hover .pthumb,
  .pitem:focus-visible .pthumb {
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.4);
  }
  .ptitle,
  .psub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ptitle {
    font-size: 13px;
    line-height: 1.3;
    color: var(--muted);
    transition: color 0.15s ease-out;
  }
  .pitem:hover .ptitle,
  .pitem:focus-visible .ptitle {
    color: var(--ink);
  }
  .psub {
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--muted);
    opacity: 0.75;
  }
  .default-mark {
    display: inline-block;
    width: 5px;
    height: 5px;
    margin-left: 6px;
    vertical-align: 0.2em;
    border-radius: 50%;
    background: var(--accent);
  }
  .save-as {
    max-width: 100%;
    overflow: hidden;
    text-align: left;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .save-as .ink {
    color: var(--ink);
  }
  .save-as:disabled {
    cursor: default;
  }
  .save-as:disabled:hover {
    color: var(--muted);
  }
  .gicon {
    align-self: center;
    margin-right: 2px;
    color: var(--muted);
  }
  .panel:not(.off) .panel-title:hover .gicon {
    color: var(--ink);
  }
  [data-look='gallery-safelight'] .panel-head {
    padding-left: var(--pad);
  }
  [data-look='gallery-safelight'] .panel-title .chev {
    display: none;
  }
  [data-look='gallery-safelight'] .panel-title {
    gap: 9px;
  }
  /* The switch as a small recessed toggle; on, its knob carries the safelight. */
  [data-look='gallery-safelight'] .sw {
    width: 30px;
    height: 16px;
    border: 0;
    border-radius: 8px;
    background: #0c0c0c;
    box-shadow:
      inset 0 1px 2px rgb(0 0 0 / 0.9),
      inset 0 0 0 1px rgb(255 255 255 / 0.06);
  }
  [data-look='gallery-safelight'] .knob {
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    background: linear-gradient(180deg, #4a4a4a, #262626);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.15),
      0 1px 2px rgb(0 0 0 / 0.8);
  }
  [data-look='gallery-safelight'] .sw.on {
    background: color-mix(in srgb, var(--accent) 22%, #0c0c0c);
  }
  [data-look='gallery-safelight'] .sw.on .knob {
    transform: translateX(14px);
    background: radial-gradient(circle at 50% 40%, #ff8a72, var(--accent) 60%, #9e2f1f);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.3),
      0 0 8px color-mix(in srgb, var(--accent) 60%, transparent),
      0 1px 2px rgb(0 0 0 / 0.8);
  }
  [data-look='gallery-safelight'] .save {
    background: var(--ink);
  }

  /* ---------- resolve ---------- */
  [data-look='resolve'] .top {
    height: 40px;
    background: var(--panel);
  }
  [data-look='resolve'] .save {
    border-radius: 3px;
    padding: 3px 14px;
  }
  [data-look='resolve'] .seg,
  [data-look='resolve'] .seg button,
  [data-look='resolve'] .preset img,
  [data-look='resolve'] .stock img,
  [data-look='resolve'] .frame img {
    border-radius: 2px;
  }
  [data-look='resolve'] .left,
  [data-look='resolve'] .right {
    padding: 0;
  }
  [data-look='resolve'] .left .section,
  [data-look='resolve'] .hist-head {
    margin: 0;
    padding: 7px var(--pad);
    background: var(--head-bar);
    border-bottom: 1px solid var(--line);
  }
  [data-look='resolve'] .hist-head {
    margin-top: 16px;
    border-top: 1px solid var(--line);
  }
  [data-look='resolve'] .hist-head .section {
    padding: 0;
    background: none;
    border: 0;
  }
  [data-look='resolve'] .presets {
    margin: 10px var(--pad) 12px;
    gap: 10px 8px;
  }
  [data-look='resolve'] .hist {
    padding: 0 var(--pad);
  }
  [data-look='resolve'] .modes {
    padding: 6px var(--pad);
    gap: 2px;
  }
  [data-look='resolve'] .modes button {
    padding: 3px 0;
    border-radius: 3px;
  }
  [data-look='resolve'] .modes button.on {
    background: var(--line-strong);
  }
  /* Each panel opens with a darker header bar, as Resolve's palettes do. */
  [data-look='resolve'] .panel-head {
    background: var(--head-bar);
    border-bottom: 1px solid var(--line);
  }
  [data-look='resolve'] .panel-title {
    padding: 7px 0 6px;
  }
  [data-look='resolve'] .panel-body {
    padding: 10px var(--pad) 10px;
  }
  [data-look='resolve'] .stock-now {
    display: none;
  }
  [data-look='resolve'] .stocks {
    gap: 8px 6px;
    margin-bottom: 10px;
  }
  [data-look='resolve'] .stock img {
    aspect-ratio: 3 / 2;
  }
  [data-look='resolve'] .stock-name {
    font-size: 11px;
  }
  [data-look='resolve'] .stock-iso {
    display: none;
  }
  [data-look='resolve'] .stock.on img {
    outline-width: 2px;
    outline-offset: 1px;
  }
  /* The switch is Resolve's small enable dot: hollow when off, orange when on. */
  [data-look='resolve'] .sw {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border-color: var(--muted);
  }
  [data-look='resolve'] .knob {
    top: 2px;
    left: 2px;
    width: 6px;
    height: 6px;
    background: transparent;
  }
  [data-look='resolve'] .sw.on {
    border-color: var(--accent);
  }
  [data-look='resolve'] .sw.on .knob {
    transform: none;
    background: var(--accent);
  }
  [data-look='resolve'] .strip {
    padding: 6px var(--pad) 8px;
    background: var(--panel);
  }
  [data-look='resolve'] .frame {
    height: 52px;
  }
  [data-look='resolve'] .frame.current {
    box-shadow: 0 0 0 1px var(--accent);
  }
</style>
