<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#22). The masks: one row of tools that always work on the
  // selected mask, then the masks with their components. Photoshop's modifiers pick what a new
  // component does (Alt subtracts, Shift+Alt intersects); the mark beside a component cycles it.
  // Floating over the photo (A), at the top of the right panel (B), or a strip under the photo (C).
  import MaskCanvas from './MaskCanvas.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import { KIND_NAME, maskState as ms, OP_NAME, type BrushName, type Kind, type Op } from './mask-state.svelte.ts';

  let { layout }: { layout: 'float' | 'panel' | 'strip' } = $props();

  type Tool = { kind: Kind; brush?: BrushName; icon: 'brush' | 'eraser' | 'linear' | 'radial'; name: string; key: string };
  const TOOLS: Tool[] = [
    { kind: 'brush', brush: 'paint', icon: 'brush', name: 'Brush', key: 'K' },
    { kind: 'brush', brush: 'erase', icon: 'eraser', name: 'Eraser', key: 'E' },
    { kind: 'linear', icon: 'linear', name: 'Linear gradient', key: 'M' },
    { kind: 'radial', icon: 'radial', name: 'Radial gradient', key: '⇧M' },
  ];
  const OP_MARK: Record<Op, string> = { add: '+', subtract: '−', intersect: '∩' };
  const on = (t: Tool) => ms.tool === t.kind && (t.kind !== 'brush' || ms.erasing === (t.brush === 'erase'));

  let collapsed = $state(false);
  let renaming = $state<number | null>(null);
  let menu = $state<number | null>(null);
  const tw = $derived(layout === 'strip' ? 52 : 36);
  const th = $derived(layout === 'strip' ? 36 : 26);
</script>

{#snippet tools()}
  <div class="tools" role="toolbar" aria-label="Mask tools">
    {#each TOOLS as t (t.name)}
      <button type="button" class="tool" class:on={on(t)} title={t.name} aria-label={t.name} onclick={() => ms.pick(t.kind, t.brush)}>
        <StudioIcon name={t.icon} size={16} />
        <kbd>{t.key}</kbd>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet toolSlider(label: string, value: number, min: number, max: number, set: (v: number) => void, done?: () => void)}
  <label class="ts">
    <span class="ts-name">{label}</span>
    <input
      type="range"
      {min}
      {max}
      step="1"
      {value}
      style:--at={`${((value - min) / (max - min)) * 100}%`}
      oninput={(e) => set(Number(e.currentTarget.value))}
      onchange={() => done?.()}
    />
    <span class="ts-val">{Math.round(value)}</span>
  </label>
{/snippet}

<!-- The picked tool's own settings, kept with the tools so they never read as develop sliders. -->
{#snippet toolSettings()}
  {#if ms.tool === 'brush' || (ms.tool === null && ms.comp?.kind === 'brush')}
    {@const s = ms.settings}
    <div class="settings">
      {@render toolSlider('Size', s.size, 1, 100, (v) => (s.size = v))}
      {@render toolSlider('Feather', s.feather, 0, 100, (v) => (s.feather = v))}
      {@render toolSlider('Flow', s.flow, 1, 100, (v) => (s.flow = v))}
      {@render toolSlider('Density', s.density, 1, 100, (v) => (s.density = v))}
    </div>
  {:else if ms.tool === null && (ms.comp?.kind === 'radial' || ms.comp?.kind === 'linear')}
    {@const c = ms.comp}
    <div class="settings">
      {#if c.kind === 'radial'}
        {@render toolSlider(
          'Feather',
          c.feather,
          0,
          100,
          (v) => (c.feather = v),
          () => ms.commit('Radial feather'),
        )}
      {/if}
      <label class="ts check">
        <span class="ts-name">Invert</span>
        <input
          type="checkbox"
          checked={c.invert}
          onchange={() => {
            c.invert = !c.invert;
            ms.commit('Invert component');
          }}
        />
      </label>
    </div>
  {/if}
{/snippet}

{#snippet newButton()}
  <button type="button" class="new" title="New mask" aria-label="New mask" onclick={() => ms.newMask()}>
    <StudioIcon name="plus" size={14} /><kbd>N</kbd>
  </button>
{/snippet}

{#snippet comps()}
  {@const m = ms.mask!}
  {#if m.comps.length}
    <ul class="comps">
      {#each m.comps as c, i (c.id)}
        <li class:on={c.id === ms.selComp}>
          {#if i === 0}
            <span class="op first">{OP_MARK.add}</span>
          {:else}
            <button type="button" class="op" title={OP_NAME[c.op]} aria-label={OP_NAME[c.op]} onclick={() => ms.cycleOp(c.id)}
              >{OP_MARK[c.op]}</button
            >
          {/if}
          <button type="button" class="comp" onclick={() => ms.select(m.id, c.id)}>
            <StudioIcon name={c.kind} size={14} />
            <span class="cname">{KIND_NAME[c.kind]}</span>
            {#if c.invert}<span class="inv" title="Inverted">⊘</span>{/if}
          </button>
          <button type="button" class="x" title="Delete" aria-label="Delete component" onclick={() => ms.deleteComp(c.id)}
            >×</button
          >
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet row(id: number)}
  {@const m = ms.masks.find((x) => x.id === id)!}
  <div class="mask" class:on={m.id === ms.selMask}>
    <button type="button" class="pick" onclick={() => ms.select(m.id)}>
      <span
        class="thumb"
        style:width={`${tw}px`}
        style:height={`${th}px`}
        role="presentation"
        onpointerenter={() => (ms.hoverMask = m.id)}
        onpointerleave={() => (ms.hoverMask = null)}><MaskCanvas mask={m} kind="thumb" width={tw} height={th} /></span
      >
      {#if renaming === m.id}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="rename"
          autofocus
          value={m.name}
          onclick={(e) => e.stopPropagation()}
          onkeydown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' || e.key === 'Escape') (e.currentTarget as HTMLInputElement).blur();
          }}
          onblur={(e) => {
            m.name = e.currentTarget.value || m.name;
            renaming = null;
            ms.commit('Rename mask');
          }}
        />
      {:else}
        <span class="name" role="presentation" ondblclick={() => (renaming = m.id)}>{m.name}</span>
      {/if}
    </button>
    <button
      type="button"
      class="icon"
      class:off={!m.visible}
      title={m.visible ? 'Hide' : 'Show'}
      aria-label="Toggle mask"
      onclick={() => (m.visible = !m.visible)}
    >
      <StudioIcon name={m.visible ? 'eye' : 'eye-off'} size={14} />
    </button>
    <button type="button" class="icon" title="More" aria-label="Mask menu" onclick={() => (menu = menu === m.id ? null : m.id)}
      >⋯</button
    >
    {#if menu === m.id}
      <div class="menu" role="menu">
        <button type="button" role="menuitem" onclick={() => ((renaming = m.id), (menu = null))}>Rename</button>
        <button type="button" role="menuitem" onclick={() => (ms.duplicate(m.id), (menu = null))}>Duplicate</button>
        <button type="button" role="menuitem" onclick={() => (ms.invertMask(m.id), (menu = null))}>Invert</button>
        <button type="button" role="menuitem" class="danger" onclick={() => (ms.deleteMask(m.id), (menu = null))}
          >Delete</button
        >
      </div>
    {/if}
  </div>
{/snippet}

{#snippet showOverlay()}
  <!-- Follows the overlay as it comes and goes; flipping it shows or hides it now. -->
  <button
    type="button"
    class="overlay-check"
    role="switch"
    aria-checked={ms.overlayOn}
    onclick={() => (ms.overlayOn = !ms.overlayOn)}
  >
    <span>Show overlay</span>
    <kbd>O</kbd>
    <span class="sw" class:on={ms.overlayOn}><span class="knob"></span></span>
  </button>
{/snippet}

{#if layout === 'float'}
  <div class="float" class:collapsed>
    <header>
      <span class="title">Masks</span>
      <span class="head-actions">
        {@render newButton()}
        <button type="button" class="icon" onclick={() => (collapsed = !collapsed)} aria-label="Collapse"
          ><span class="chev" class:open={!collapsed}><StudioIcon name="chevron" size={12} /></span></button
        >
      </span>
    </header>
    {#if !collapsed}
      {@render tools()}
      {@render toolSettings()}
      {#if ms.masks.length}
        <div class="list">
          {#each ms.masks as m (m.id)}
            {@render row(m.id)}
            {#if m.id === ms.selMask}{@render comps()}{/if}
          {/each}
        </div>
      {/if}
      {@render showOverlay()}
    {/if}
  </div>
{:else if layout === 'panel'}
  <section class="panel">
    <header>
      <span class="title">Masks</span>
      {@render newButton()}
    </header>
    {@render tools()}
    {@render toolSettings()}
    {#if ms.masks.length}
      <div class="list">
        {#each ms.masks as m (m.id)}
          {@render row(m.id)}
          {#if m.id === ms.selMask}{@render comps()}{/if}
        {/each}
      </div>
    {/if}
    {@render showOverlay()}
  </section>
{:else}
  <div class="strip">
    <div class="strip-tools">
      {@render tools()}
      {@render toolSettings()}
      {@render showOverlay()}
    </div>
    <div class="cards">
      {#each ms.masks as m (m.id)}
        <div class="card" class:on={m.id === ms.selMask}>
          {@render row(m.id)}
          {#if m.id === ms.selMask}<div class="card-comps">{@render comps()}</div>{/if}
        </div>
      {/each}
      {@render newButton()}
    </div>
  </div>
{/if}

<style>
  button {
    color: inherit;
    font: inherit;
  }
  .title {
    font-size: var(--title-size, 14px);
    font-weight: var(--title-weight, 600);
    color: var(--ink);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  /* Blender-style key labels: quiet, in the button's corner. */
  kbd {
    font: inherit;
    font-size: 10px;
    line-height: 1;
    color: var(--muted);
    opacity: 0.7;
  }

  .tools {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .tool {
    position: relative;
    display: grid;
    place-items: center;
    height: 36px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm, 4px);
    color: var(--muted);
    transition:
      color 120ms,
      border-color 120ms;
  }
  .tool kbd {
    position: absolute;
    right: 4px;
    bottom: 3px;
  }
  .tool:hover {
    color: var(--ink);
  }
  .tool.on {
    color: var(--ink);
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  /* Tool settings: one line each, a bare hairline, nothing like the develop sliders. */
  .settings {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 8px;
    padding: 6px 8px;
    border-radius: var(--r-sm, 4px);
    background: rgb(255 255 255 / 0.04);
  }
  .ts {
    display: grid;
    grid-template-columns: 56px 1fr 26px;
    align-items: center;
    gap: 8px;
    height: 22px;
    font-size: 12px;
    color: var(--muted);
  }
  .ts.check {
    grid-template-columns: 56px auto;
  }
  .ts-val {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
  }
  .ts input[type='range'] {
    appearance: none;
    width: 100%;
    height: 14px;
    margin: 0;
    background: linear-gradient(
        90deg,
        var(--ink) 0 var(--at),
        rgb(255 255 255 / 0.18) var(--at) 100%
      )
      center / 100% 1px no-repeat;
    cursor: ew-resize;
  }
  .ts input[type='range']::-webkit-slider-thumb {
    appearance: none;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--ink);
  }
  .ts input[type='range']::-moz-range-thumb {
    width: 9px;
    height: 9px;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
  }
  .ts input[type='checkbox'] {
    accent-color: var(--accent);
  }
  .new {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 6px;
    color: var(--muted);
    border-radius: var(--r-xs, 3px);
  }
  .new:hover {
    color: var(--ink);
    background: rgb(255 255 255 / 0.06);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 10px;
  }
  .mask {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border-radius: var(--r-sm, 4px);
  }
  .mask.on {
    background: var(--raised, #161616);
  }
  .pick {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 10px;
    text-align: left;
  }
  .thumb {
    position: relative;
    flex: none;
    overflow: hidden;
    border-radius: 2px;
    background: #000;
    outline: 1px solid var(--line-strong);
  }
  .mask.on .thumb {
    outline-color: var(--accent);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink);
  }
  .rename {
    width: 100%;
    padding: 1px 4px;
    background: #000;
    border: 1px solid var(--line-strong);
    color: var(--ink);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    color: var(--muted);
    border-radius: var(--r-xs, 3px);
  }
  .icon:hover {
    color: var(--ink);
  }
  .icon.off {
    opacity: 0.45;
  }
  .chev {
    display: inline-flex;
    transition: transform var(--t-fold, 340ms) var(--ease-out, ease);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .menu {
    position: absolute;
    top: 100%;
    right: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    min-width: 130px;
    padding: 4px;
    background: var(--raised, #161616);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md, 6px);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.6);
  }
  .menu button {
    padding: 6px 10px;
    text-align: left;
    border-radius: var(--r-xs, 3px);
  }
  .menu button:hover {
    background: rgb(255 255 255 / 0.06);
  }
  .menu .danger {
    color: var(--accent);
  }
  .comps {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 2px 0 4px 22px;
    padding-left: 6px;
    border-left: 1px solid var(--line-strong);
  }
  .comps li {
    display: flex;
    align-items: center;
    border-radius: var(--r-xs, 3px);
  }
  .comps li.on {
    background: rgb(255 255 255 / 0.05);
  }
  .op {
    width: 20px;
    height: 22px;
    text-align: center;
    color: var(--accent);
    border-radius: var(--r-xs, 3px);
  }
  button.op:hover {
    background: rgb(255 255 255 / 0.08);
  }
  .op.first {
    display: grid;
    place-items: center;
    opacity: 0.5;
  }
  .comp {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    padding: 4px 4px;
    color: var(--muted);
  }
  li.on .comp {
    color: var(--ink);
  }
  .inv {
    color: var(--muted);
  }
  .x {
    width: 22px;
    color: var(--muted);
    opacity: 0;
  }
  .comps li:hover .x {
    opacity: 1;
  }
  .overlay-check {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    color: var(--muted);
    font-size: 12px;
  }
  .overlay-check kbd {
    margin-left: auto;
  }
  /* Studio's panel switch, Safelight look. */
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
  .sw.on {
    background: color-mix(in srgb, var(--accent) 22%, #0c0c0c);
  }
  .sw.on .knob {
    transform: translateX(14px);
    background: radial-gradient(circle at 50% 40%, #ff8a72, var(--accent) 60%, #9e2f1f);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.3),
      0 0 8px color-mix(in srgb, var(--accent) 60%, transparent),
      0 1px 2px rgb(0 0 0 / 0.8);
  }

  /* --- A: floating over the photo, Lightroom's way --------------------------------------------- */
  .float {
    position: absolute;
    top: 40px;
    right: 40px;
    z-index: 3;
    width: 262px;
    max-height: calc(100% - 80px);
    overflow: auto;
    padding: 12px;
    background: rgb(10 10 10 / 0.82);
    backdrop-filter: blur(14px);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg, 8px);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.55);
  }
  .float.collapsed header {
    margin: 0;
  }

  /* --- B: in the right panel ------------------------------------------------------------------- */
  .panel {
    padding: 4px var(--pad, 22px) 18px;
    border-bottom: 1px solid var(--line);
  }

  /* --- C: a strip under the photo ---------------------------------------------------------- */
  .strip {
    display: flex;
    align-items: flex-start;
    gap: 18px;
    padding: 12px var(--pad, 22px) 14px;
    border-top: 1px solid var(--line);
  }
  .strip-tools {
    flex: none;
    width: 190px;
  }
  .strip .overlay-check {
    border-top: 0;
  }
  .cards {
    display: flex;
    flex: 1;
    gap: 10px;
    overflow-x: auto;
    align-items: flex-start;
    padding-bottom: 4px;
  }
  .card {
    flex: none;
    width: 200px;
    border: 1px solid var(--line);
    border-radius: var(--r-md, 6px);
    padding: 4px;
  }
  .card.on {
    width: 300px;
    border-color: var(--line-strong);
  }
  .card .mask.on {
    background: none;
  }
  .card-comps .comps {
    margin-left: 14px;
  }
</style>
