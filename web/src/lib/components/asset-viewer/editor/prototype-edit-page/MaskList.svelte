<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#22). The list of masks and their components, in one of
  // three places: floating over the photo (A, Lightroom's way), at the top of the right panel (B),
  // or as a strip under the photo where the filmstrip was (C). Same content, same actions.
  import StudioIcon from './StudioIcon.svelte';
  import MaskCanvas from './MaskCanvas.svelte';
  import { KIND_NAME, maskState as ms, OP_NAME, type Kind, type Op } from './mask-state.svelte.ts';

  let { layout }: { layout: 'float' | 'panel' | 'strip' } = $props();

  const KINDS: { k: Kind; icon: 'brush' | 'linear' | 'radial'; name: string; key: string }[] = [
    { k: 'brush', icon: 'brush', name: 'Brush', key: 'K' },
    { k: 'linear', icon: 'linear', name: 'Linear', key: 'M' },
    { k: 'radial', icon: 'radial', name: 'Radial', key: '⇧M' },
  ];
  const OP_MARK: Record<Op, string> = { add: '+', subtract: '−', intersect: '∩' };

  let collapsed = $state(false);
  let opening = $state<Op | null>(null);
  let renaming = $state<number | null>(null);
  let menu = $state<number | null>(null);
  const tw = $derived(layout === 'strip' ? 52 : 36);
  const th = $derived(layout === 'strip' ? 36 : 26);

  const armed = (k: Kind, op: Op | 'new') => ms.tool === k && ms.pendingOp === op;
</script>

{#snippet thumb(id: number)}
  {@const m = ms.masks.find((x) => x.id === id)}
  <span class="thumb"
    >{#if m}<MaskCanvas mask={m} kind="thumb" width={tw} height={th} />{/if}</span
  >
{/snippet}

{#snippet newMask()}
  <div class="new" role="group" aria-label="New mask">
    {#each KINDS as t (t.k)}
      <button
        type="button"
        class="tool"
        class:on={armed(t.k, 'new')}
        title={`New mask: ${t.name} (${t.key})`}
        onclick={() => (armed(t.k, 'new') ? ms.disarm() : ms.arm(t.k, 'new'))}
      >
        <StudioIcon name={t.icon} size={16} />
        {#if layout !== 'strip'}<span>{t.name}</span>{/if}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet comps()}
  {@const m = ms.mask!}
  <ul class="comps">
    {#each m.comps as c, i (c.id)}
      <li class:on={c.id === ms.selComp}>
        <button type="button" class="comp" onclick={() => ms.select(m.id, c.id)}>
          <span class="op" title={OP_NAME[i === 0 ? 'add' : c.op]}>{OP_MARK[i === 0 ? 'add' : c.op]}</span>
          <StudioIcon name={c.kind} size={14} />
          <span class="cname">{KIND_NAME[c.kind]}</span>
          {#if c.invert}<span class="badge">inverted</span>{/if}
        </button>
        <button
          type="button"
          class="x"
          title="Delete component"
          aria-label="Delete component"
          onclick={() => ms.deleteComp(c.id)}>×</button
        >
      </li>
    {/each}
  </ul>
  <div class="ops">
    {#each ['add', 'subtract', 'intersect'] as const as op (op)}
      <button type="button" class="opbtn" class:on={opening === op} onclick={() => (opening = opening === op ? null : op)}
        >{OP_NAME[op]}</button
      >
    {/each}
  </div>
  {#if opening}
    <div class="new sub" role="group" aria-label={`${OP_NAME[opening]} to mask`}>
      {#each KINDS as t (t.k)}
        <button
          type="button"
          class="tool"
          class:on={armed(t.k, opening)}
          title={`${OP_NAME[opening]}: ${t.name}`}
          onclick={() => {
            ms.arm(t.k, opening!);
            opening = null;
          }}
        >
          <StudioIcon name={t.icon} size={14} /><span>{t.name}</span>
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet row(id: number)}
  {@const m = ms.masks.find((x) => x.id === id)!}
  <div
    class="mask"
    class:on={m.id === ms.selMask}
    role="presentation"
    onpointerenter={() => (ms.hoverMask = m.id === ms.selMask ? null : m.id)}
    onpointerleave={() => (ms.hoverMask = null)}
  >
    <button type="button" class="pick" onclick={() => ms.select(m.id)}>
      {@render thumb(m.id)}
      {#if renaming === m.id}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="rename"
          autofocus
          value={m.name}
          onclick={(e) => e.stopPropagation()}
          onkeydown={(e) => {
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
      title={m.visible ? 'Hide this mask’s effect' : 'Show this mask’s effect'}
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
  <!-- Lightroom's one overlay control. O toggles it, ⇧O changes its colour. -->
  <label class="overlay-check" title="Show overlay (O). ⇧O changes its colour.">
    <input type="checkbox" bind:checked={ms.showOverlay} />
    <span>Show overlay</span>
  </label>
{/snippet}

{#if layout === 'float'}
  <div class="float" class:collapsed>
    <header>
      <span class="title">Masks</span>
      <button type="button" class="icon" onclick={() => (collapsed = !collapsed)} title="Collapse (⇧W)"
        >{collapsed ? '▸' : '▾'}</button
      >
    </header>
    {#if !collapsed}
      {@render newMask()}
      <div class="list">
        {#each ms.masks as m (m.id)}
          {@render row(m.id)}
          {#if m.id === ms.selMask}{@render comps()}{/if}
        {/each}
      </div>
      {@render showOverlay()}
    {/if}
  </div>
{:else if layout === 'panel'}
  <section class="panel">
    <h3>Masks</h3>
    {@render newMask()}
    <div class="list">
      {#each ms.masks as m (m.id)}
        {@render row(m.id)}
        {#if m.id === ms.selMask}{@render comps()}{/if}
      {:else}
        <p class="note">No masks yet. Pick a tool and paint or drag on the photo.</p>
      {/each}
    </div>
    {@render showOverlay()}
  </section>
{:else}
  <div class="strip">
    <div class="strip-new">
      <span class="title">New</span>
      {@render newMask()}
      {@render showOverlay()}
    </div>
    <div class="cards">
      {#each ms.masks as m (m.id)}
        <div class="card" class:on={m.id === ms.selMask}>
          {@render row(m.id)}
          {#if m.id === ms.selMask}<div class="card-comps">{@render comps()}</div>{/if}
        </div>
      {:else}
        <p class="note">No masks yet. Pick a tool and paint or drag on the photo.</p>
      {/each}
    </div>
  </div>
{/if}

<style>
  button {
    color: inherit;
    font: inherit;
  }
  .title,
  h3 {
    font-size: var(--title-size, 14px);
    font-weight: var(--title-weight, 600);
    color: var(--ink);
  }
  .note {
    color: var(--muted);
  }

  /* --- shared rows ---------------------------------------------------------------------------- */
  .new {
    display: flex;
    gap: 6px;
  }
  .tool {
    display: inline-flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm, 4px);
    color: var(--muted);
    transition: color 120ms, border-color 120ms;
  }
  .tool:hover {
    color: var(--ink);
  }
  .tool.on {
    color: var(--ink);
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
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
    width: 36px;
    height: 26px;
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
    padding-left: 10px;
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
  .comp {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    padding: 4px 6px;
    color: var(--muted);
  }
  li.on .comp {
    color: var(--ink);
  }
  .op {
    width: 12px;
    text-align: center;
    color: var(--accent);
  }
  .badge {
    font-size: 11px;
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
  .ops {
    display: flex;
    gap: 4px;
    margin: 0 0 6px 32px;
  }
  .opbtn {
    padding: 3px 8px;
    color: var(--muted);
    border-radius: 999px;
    border: 1px solid transparent;
  }
  .opbtn:hover,
  .opbtn.on {
    color: var(--ink);
    border-color: var(--line-strong);
  }
  .sub {
    margin: 0 0 8px 32px;
  }
  .sub .tool {
    padding: 5px 6px;
    font-size: 12px;
  }

  .overlay-check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    color: var(--muted);
    font-size: 12px;
  }
  .overlay-check input {
    accent-color: var(--accent);
  }
  .strip .overlay-check {
    border-top: 0;
    margin-top: 0;
    padding-top: 0;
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
  .float header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }
  .float.collapsed header {
    margin: 0;
  }

  /* --- B: in the right panel ------------------------------------------------------------------- */
  .panel {
    padding: 4px var(--pad, 22px) 18px;
    border-bottom: 1px solid var(--line);
  }
  .panel h3 {
    margin-bottom: 12px;
  }

  /* --- C: a strip under the photo ---------------------------------------------------------- */
  .strip {
    display: flex;
    align-items: flex-start;
    gap: 18px;
    padding: 12px var(--pad, 22px) 14px;
    border-top: 1px solid var(--line);
  }
  .strip-new {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: none;
  }
  .strip .tool {
    flex: none;
    width: 38px;
    height: 34px;
    padding: 0;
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
  .card .thumb {
    width: 52px;
    height: 36px;
  }
  .card-comps .comps {
    margin-left: 14px;
  }
  .card-comps .ops,
  .card-comps .sub {
    margin-left: 24px;
  }
</style>
