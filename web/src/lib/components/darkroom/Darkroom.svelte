<script lang="ts">
  // Immich fork: the editor, in the Safelight style. Presets and history on the left, the photo and
  // its shoot's filmstrip in the centre, scopes and the develop panels in engine order on the right.
  // It replaces Immich's crop/rotate/mirror editor (AssetViewer.svelte).
  import { PANELS, type Control } from '#lib/darkroom/controls.ts';
  import { applyCull, cullForKey } from '#lib/darkroom/culling.ts';
  import { Darkroom, type CompareMode, type StepKind } from '#lib/darkroom/darkroom.svelte.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import { loadEngine } from '#lib/engine/engine.ts';
  import '@fontsource-variable/hanken-grotesk';
  import { editName, newEdit, type Edit, type PartName } from '@immich/edit-model';
  import { getFotufilmEdits, saveFotufilmEdit, type AssetResponseDto } from '@immich/sdk';
  import {
    mdiClose,
    mdiCompare,
    mdiFilmstrip,
    mdiGrain,
    mdiImageFilterBlackWhite,
    mdiImageOutline,
    mdiPalette,
    mdiRestore,
    mdiStar,
    mdiToggleSwitchOutline,
    mdiTune,
    mdiTuneVertical,
    mdiViewSplitVertical,
    mdiWhiteBalanceSunny,
  } from '@mdi/js';
  import { onMount } from 'svelte';
  import CuratedSlider from './CuratedSlider.svelte';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import DarkroomPreview from './DarkroomPreview.svelte';
  import Filmstrip from './Filmstrip.svelte';
  import PanelSection from './PanelSection.svelte';
  import Scopes from './Scopes.svelte';
  import SegControl from './SegControl.svelte';

  let {
    asset: opened,
    onClose,
  }: { asset: AssetResponseDto; onClose: (photo: AssetResponseDto, saved: boolean) => void } = $props();

  // svelte-ignore state_referenced_locally
  let asset = $state(opened);
  let frames = $state<AssetResponseDto[]>([]);
  let darkroom = $state<Darkroom>();
  let sessionId = $state(crypto.randomUUID());
  let savedOnce = $state(false);
  let savedAny = $state(false);
  let saving = $state(false);
  let unreadable = $state<string | null>(null);
  let frame = $state.raw<Pixels>();
  let historyOpen = $state(false);
  let stocks = $state<{ id: string; name: string }[]>([]);

  const ICONS: Record<PartName, string> = {
    film: mdiFilmstrip,
    light: mdiWhiteBalanceSunny,
    colour: mdiPalette,
    grade: mdiImageFilterBlackWhite,
    grain: mdiGrain,
  };
  const STEP_ICONS: Record<StepKind, string> = {
    slider: mdiTuneVertical,
    switch: mdiToggleSwitchOutline,
    film: mdiFilmstrip,
    reset: mdiRestore,
    cull: mdiStar,
  };

  /** Opens a photo: its current edit, as a new edit of this session, or a fresh one. */
  const open = async (photo: AssetResponseDto) => {
    asset = photo;
    darkroom = undefined;
    frame = undefined;
    sessionId = crypto.randomUUID();
    savedOnce = false;
    const { edits, currentId, unreadableReason } = await getFotufilmEdits({ id: photo.id });
    unreadable = unreadableReason;
    const current = (edits as Edit[]).find((edit) => edit.id === currentId);
    const start = newEdit({ id: sessionId, name: current?.name ?? '', parts: current?.parts });
    if (photo.id === asset.id) {
      darkroom = new Darkroom(start);
    }
  };

  onMount(() => {
    void open(asset);
    void loadEngine()
      .then((engine) => engine.stocks())
      .then((list) => (stocks = list))
      .catch(() => {});
  });

  const stockName = (id: string | null) => (id ? (stocks.find((stock) => stock.id === id)?.name ?? id) : undefined);
  const speed = (name: string | undefined) => name?.match(/(\d+)\D*$/)?.[1];

  const save = async () => {
    if (!darkroom || saving) {
      return;
    }
    saving = true;
    try {
      const edit = $state.snapshot(darkroom.edit) as Edit;
      if (!savedOnce) {
        const film = edit.parts.film.enabled ? stockName(edit.parts.film.stock) : undefined;
        edit.name = editName({ film, date: new Date() });
        darkroom.edit.name = edit.name;
      }
      await saveFotufilmEdit({ id: asset.id, fotufilmEditSaveDto: { edit: edit as never } });
      savedOnce = true;
      savedAny = true;
      unreadable = null;
    } finally {
      saving = false;
    }
  };

  const close = () => onClose(asset, savedAny);

  const select = (photo: AssetResponseDto) => {
    if (photo.id !== asset.id) {
      void open(photo);
    }
  };

  const step = (offset: number) => {
    const index = frames.findIndex((photo) => photo.id === asset.id);
    const next = frames[index + offset];
    if (next) {
      select(next);
    }
  };

  const cull = async (key: string) => {
    const action = cullForKey(key);
    if (!action || !darkroom) {
      return;
    }
    const target = frames.find((photo) => photo.id === asset.id) ?? asset;
    const id = target.id;
    const result = await applyCull(target, action, (change) => {
      frames = frames.map((photo) =>
        photo.id === id
          ? {
              ...photo,
              isFavorite: change.isFavorite ?? photo.isFavorite,
              isTrashed: change.isTrashed ?? photo.isTrashed,
              exifInfo: 'rating' in change ? { ...photo.exifInfo, rating: change.rating ?? null } : photo.exifInfo,
            }
          : photo,
      );
    });
    darkroom.recordCull(`${result.label} · ${target.originalFileName}`, result.undo, result.redo);
  };

  const setCompare = (mode: CompareMode) => {
    if (darkroom) {
      darkroom.compare = mode;
      darkroom.showingBefore = false;
    }
  };

  const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type !== 'range'));

  const toggleCompare = (shift: boolean) => {
    if (!darkroom) {
      return;
    }
    if (shift) {
      setCompare(darkroom.compare === 'split' ? 'edit' : 'split');
    } else {
      setCompare(darkroom.compare === 'side' ? 'edit' : 'side');
    }
  };

  /** What a key does in the editor, or undefined when it does nothing here. */
  const actionFor = (event: KeyboardEvent): (() => void) | undefined => {
    const room = darkroom!;
    const key = event.key;
    const inInput = event.target instanceof HTMLInputElement;
    if (event.metaKey || event.ctrlKey) {
      switch (key.toLowerCase()) {
        case 'z': {
          return () => void (event.shiftKey ? room.redo() : room.undo());
        }
        case 's': {
          return () => void save();
        }
      }
      return;
    }
    if (event.altKey) {
      return;
    }
    switch (key) {
      case 'Escape': {
        return () => {
          if (!room.leaveMode()) {
            close();
          }
        };
      }
      case '\\': {
        return () => {
          room.compare = 'edit';
          room.showingBefore = !room.showingBefore;
        };
      }
      case 'y':
      case 'Y': {
        return () => toggleCompare(event.shiftKey);
      }
      case 'Tab': {
        return () => (room.panelsHidden = !room.panelsHidden);
      }
      case 'F6': {
        return () => (room.filmstripHidden = !room.filmstripHidden);
      }
      case 'ArrowLeft':
      case 'ArrowRight': {
        return inInput ? undefined : () => step(key === 'ArrowLeft' ? -1 : 1);
      }
    }
    if (cullForKey(key) && !inInput) {
      return () => void cull(key);
    }
  };

  /** Lightroom's shortcuts. Every key stops here, so the viewer behind the editor never acts on one. */
  const onkeydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (isTyping(event.target)) {
      return;
    }
    // While the next photo loads, only moving on and closing work.
    if (!darkroom) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        step(event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
      return;
    }
    const action = actionFor(event);
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const goTo = async (index: number) => {
    while (darkroom && darkroom.steps.length > index + 1) {
      await darkroom.undo();
    }
  };

  const changedIn = (part: PartName) =>
    darkroom
      ? PANELS.find((panel) => panel.part === part)!
          .groups.flatMap((group) => group.controls)
          .filter((control) => (darkroom!.edit.parts[part] as Record<string, unknown>)[control.key] !== control.default)
          .length
      : 0;

  const valueOf = (control: Control) =>
    (darkroom!.edit.parts[control.part] as Record<string, unknown>)[control.key] as number;
</script>

<svelte:window onkeydowncapture={onkeydown} />

<div
  class="darkroom"
  data-testid="darkroom"
  data-ready={!!darkroom}
  role="dialog"
  aria-label="Editor"
  aria-modal="true"
>
  <header class="top">
    <button type="button" class="ghost icon" onclick={close} aria-label="Close editor"
      ><DarkroomIcon path={mdiClose} /></button
    >
    <span class="file">{asset.originalFileName}</span>
    {#if darkroom?.edit.name}<span class="edit-name">{darkroom.edit.name}</span>{/if}
    {#if unreadable}
      <span class="status" title={unreadable} data-testid="darkroom-unreadable">Sidecar unreadable</span>
    {/if}
    <span class="spacer"></span>
    {#if darkroom}
      <SegControl
        label="Compare"
        value={darkroom.compare}
        onchange={setCompare}
        options={[
          { value: 'edit', label: 'Edit', icon: mdiImageOutline },
          { value: 'split', label: 'Split', icon: mdiViewSplitVertical },
          { value: 'side', label: 'Side by side', icon: mdiCompare },
        ]}
      />
    {/if}
    <button type="button" class="save" onclick={save} disabled={!darkroom || saving}>Save</button>
  </header>

  <div class="body">
    <aside class="left" class:gone={darkroom?.panelsHidden} aria-label="Presets and history">
      <div class="pane">
        <h2 class="section">Presets</h2>
        <p class="note">No presets yet.</p>
        <button
          type="button"
          class="history-head"
          onclick={() => (historyOpen = !historyOpen)}
          aria-expanded={historyOpen}
        >
          <span class="section">History</span>
          {#if darkroom?.steps.length}<span class="count">{darkroom.steps.length}</span>{/if}
        </button>
        <div class="fold" class:open={historyOpen} inert={!historyOpen}>
          <div class="fold-inner">
            <ol class="history" data-testid="darkroom-history">
              <li>
                <button type="button" onclick={() => goTo(-1)}><DarkroomIcon path={mdiTune} size={14} />Opened</button>
              </li>
              {#each darkroom?.steps ?? [] as entry, index (index)}
                <li data-kind={entry.kind}>
                  <button type="button" onclick={() => goTo(index)}>
                    <DarkroomIcon path={STEP_ICONS[entry.kind]} size={14} />{entry.label}
                  </button>
                </li>
              {/each}
            </ol>
          </div>
        </div>
      </div>
    </aside>

    <main class="centre">
      {#if darkroom}
        {#key asset.id}
          <DarkroomPreview {asset} {darkroom} onframe={(pixels) => (frame = pixels)} />
        {/key}
      {:else}
        <div class="stage-placeholder"></div>
      {/if}
      <div class="strip-bar">
        <button
          type="button"
          class="ghost small"
          onclick={() => darkroom && (darkroom.filmstripHidden = !darkroom.filmstripHidden)}
          >{darkroom?.filmstripHidden ? 'Show filmstrip' : 'Hide filmstrip'}</button
        >
      </div>
      <div class="fold" class:open={!darkroom?.filmstripHidden} inert={darkroom?.filmstripHidden}>
        <div class="fold-inner">
          <Filmstrip {asset} bind:frames onselect={select} />
        </div>
      </div>
    </main>

    <aside class="right" class:gone={darkroom?.panelsHidden} aria-label="Develop">
      <div class="pane">
        <Scopes {frame} />
        {#if darkroom}
          {const room = darkroom}
          {#each PANELS as panel (panel.part)}
            {const part = room.edit.parts[panel.part]}
            {const changed = changedIn(panel.part)}
            <PanelSection
              name={panel.part}
              label={panel.label}
              icon={ICONS[panel.part]}
              open={room.open[panel.part]}
              enabled={part.enabled}
              summary={panel.part === 'film' && !room.open.film
                ? (stockName(room.edit.parts.film.stock) ?? 'No film')
                : changed
                  ? String(changed)
                  : undefined}
              onfold={() => (room.open[panel.part] = !room.open[panel.part])}
              ontoggle={() => room.toggle(panel.part, panel.label)}
            >
              {#if panel.part === 'film'}
                {const name = stockName(room.edit.parts.film.stock)}
                <div class="stock" data-testid="darkroom-stock">
                  <span class="stock-name">{name ?? 'No film'}</span>
                  {#if speed(name)}<span class="stock-speed">{speed(name)}</span>{/if}
                  {#if name}<span class="stock-maker">{name.split(' ', 1)[0]}</span>{/if}
                </div>
                {#if stocks.length > 0}
                  <label class="stock-pick">
                    <span class="note">Stock</span>
                    <select
                      value={room.edit.parts.film.stock ?? ''}
                      onchange={(event) => {
                        const stock = event.currentTarget.value || null;
                        room.change('film', 'stock', stock, `Film: ${stockName(stock) ?? 'none'}`, 'film');
                      }}
                    >
                      <option value="">No film</option>
                      {#each stocks as stock (stock.id)}<option value={stock.id}>{stock.name}</option>{/each}
                    </select>
                  </label>
                {/if}
              {/if}
              {#each panel.groups as group, index (index)}
                {#if group.label}<h3 class="group">{group.label}</h3>{/if}
                <div class={panel.part === 'grade' ? 'grade-band' : undefined}>
                  {#each group.controls as control (control.key)}
                    <CuratedSlider
                      {control}
                      value={valueOf(control)}
                      disabled={!part.enabled}
                      oninput={(value) => room.set(control.part, control.key as never, value as never)}
                      onchange={() =>
                        room.commit(
                          `${panel.label}: ${group.label ? `${group.label} ` : ''}${control.label.toLowerCase()}`,
                        )}
                    />
                  {/each}
                </div>
              {/each}
            </PanelSection>
          {/each}
        {/if}
      </div>
    </aside>
  </div>
</div>

<style>
  /* Safelight: true black, one red accent used only for state, Hanken Grotesk in sentence case. */
  .darkroom {
    --r-xs: 3px;
    --r-sm: 4px;
    --r-md: 6px;
    --r-lg: 8px;
    --bg: #000;
    --panel: #000;
    --stage: #000;
    --raised: #161616;
    --line: rgb(255 255 255 / 0.08);
    --line-strong: rgb(255 255 255 / 0.17);
    --ink: #ececec;
    --muted: #8e8e8e;
    --accent: #e0533d;
    --on-accent: #000;
    --pad: 22px;
    --title-size: 15px;
    --title-weight: 600;
    --body-size: 14px;
    --right-w: 340px;
    --left-w: 252px;
    /* Motion: arrivals decelerate long and soft; exits are shorter, so leaving never holds you up. */
    --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
    --t-fade: 180ms;
    --t-fade-exit: 120ms;
    --t-fold: 340ms;
    --t-fold-exit: 220ms;
    --t-layout: 420ms;
    --t-layout-exit: 280ms;

    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    font-family: 'Hanken Grotesk Variable', sans-serif;
    font-size: var(--body-size);
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
    caret-color: var(--accent);
  }
  @media (prefers-reduced-motion: reduce) {
    .darkroom {
      --t-fade: 1ms;
      --t-fade-exit: 1ms;
      --t-fold: 1ms;
      --t-fold-exit: 1ms;
      --t-layout: 1ms;
      --t-layout-exit: 1ms;
    }
  }
  .darkroom :global(button) {
    color: inherit;
  }
  .darkroom :global(button:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 48px;
    padding: 0 var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .file,
  .edit-name {
    color: var(--muted);
  }
  .edit-name::before {
    content: '·';
    margin-right: 8px;
  }
  .status {
    padding: 2px 8px;
    border-radius: var(--r-sm);
    color: var(--accent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 50%, transparent);
    font-size: 12px;
  }
  .spacer {
    flex: 1;
  }
  .ghost {
    padding: 4px 8px;
    color: var(--muted);
    border-radius: var(--r-sm);
  }
  .ghost:hover {
    color: var(--ink);
  }
  .ghost.icon {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
  }
  .ghost.small {
    font-size: 12px;
  }
  .save {
    margin-left: 8px;
    padding: 5px 18px;
    border-radius: var(--r-md);
    background: var(--ink);
    color: var(--bg) !important;
    font-weight: 500;
  }
  .save:disabled {
    opacity: 0.5;
  }
  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }
  /* Side panels close to nothing on Tab; the pane inside keeps its width, so the content slides out
     whole instead of rewrapping. */
  .left,
  .right {
    flex: none;
    overflow: hidden auto;
    background: var(--panel);
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
    transition:
      width var(--t-layout) var(--ease-out),
      opacity var(--t-fade) ease-out,
      border-color var(--t-fade) ease-out;
  }
  .left {
    width: var(--left-w);
    border-right: 1px solid var(--line);
  }
  .right {
    width: var(--right-w);
    border-left: 1px solid var(--line);
  }
  .left .pane {
    width: var(--left-w);
    padding: var(--pad);
  }
  .right .pane {
    width: var(--right-w);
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
  .centre {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .stage-placeholder {
    flex: 1;
  }
  .strip-bar {
    display: flex;
    justify-content: flex-end;
    padding: 0 var(--pad);
  }
  .section {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .note {
    margin: 8px 0 18px;
    color: var(--muted);
    font-size: 13px;
  }
  .count {
    color: var(--muted);
  }
  .history-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 8px 0;
    text-align: left;
  }
  .history {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .history button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 0;
    color: var(--muted);
    font-size: 13px;
    text-align: left;
  }
  .history button:hover {
    color: var(--ink);
  }
  .history li:last-child button {
    color: var(--ink);
  }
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
  .group {
    margin: 10px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .grade-band {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    column-gap: 10px;
  }
  .grade-band :global(.slider) {
    --knob: 12px;
  }
  .stock {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 0 8px;
  }
  .stock-name {
    font-size: 16px;
    font-weight: 500;
  }
  .stock-speed {
    color: var(--accent);
    font-weight: 600;
  }
  .stock-maker {
    margin-left: auto;
    color: var(--muted);
    font-size: 12.5px;
  }
  .stock-pick {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 10px;
    margin-bottom: 6px;
  }
  .stock-pick .note {
    margin: 0;
  }
  select {
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--line);
  }
</style>
