<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#17): film stocks as a reel. Canisters lie on their side in one
  // column, so the labels read across. Collapsed, the chosen stock sits in the middle with the one
  // before and after fading in above and below; scrolling the reel steps through stocks and picks
  // the one that settles in the middle. Expanded, the reel takes the panel's height and is a plain
  // list: click to choose, and it closes on the choice.
  import FilmCanister from './FilmCanister.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import { FILMS, protoEdit } from './prototype-state.svelte.ts';

  const ITEM = 114;
  const PEEK = 46;
  let expanded = $state(false);
  let reel = $state<HTMLDivElement>();
  const index = $derived(
    Math.max(
      0,
      FILMS.findIndex((f) => f.name === protoEdit.current.film),
    ),
  );

  // Keep the chosen stock in the middle whenever the reel is collapsed.
  $effect(() => {
    const top = index * ITEM;
    if (reel && !expanded && Math.abs(reel.scrollTop - top) > 2) {
      reel.scrollTo({ top, behavior: 'smooth' });
    }
  });

  let settle: ReturnType<typeof setTimeout> | undefined;
  function onscroll() {
    if (expanded || !reel) {
      return;
    }
    clearTimeout(settle);
    settle = setTimeout(() => {
      const i = Math.min(FILMS.length - 1, Math.max(0, Math.round(reel!.scrollTop / ITEM)));
      if (FILMS[i].name !== protoEdit.current.film) {
        protoEdit.setFilm(FILMS[i].name);
      }
    }, 160);
  }

  function pick(name: string) {
    protoEdit.setFilm(name);
    protoEdit.hoverFilm = null;
    expanded = false;
  }
</script>

<div class="wrap" class:expanded style:--item={`${ITEM}px`} style:--peek={`${PEEK}px`}>
  <div class="reel" bind:this={reel} {onscroll} role="listbox" aria-label="Film stock">
    {#each FILMS as f, i (f.id)}
      <button
        type="button"
        role="option"
        class="item"
        class:on={i === index}
        aria-selected={i === index}
        onmouseenter={() => (protoEdit.hoverFilm = f.name)}
        onmouseleave={() => (protoEdit.hoverFilm = null)}
        onclick={() => pick(f.name)}
      >
        <span class="lie"><FilmCanister stock={f} size={1.6} /></span>
        <span class="cap">
          <span class="name">{f.name === 'None' ? 'No film' : f.name.replace(/ \d+\w?$/, '')}</span>
          {#if f.iso}<span class="iso">{f.name.match(/\d+\w?$/)?.[0]}</span>{/if}
        </span>
      </button>
    {/each}
  </div>
  <button
    type="button"
    class="toggle"
    onclick={() => (expanded = !expanded)}
    aria-expanded={expanded}
    title={expanded ? 'Back to the chosen stock' : 'Show every stock'}
    aria-label={expanded ? 'Collapse film stocks' : 'Expand film stocks'}
  >
    <StudioIcon name={expanded ? 'collapse' : 'expand'} size={14} />
  </button>
</div>

<style>
  .wrap {
    position: relative;
    margin: 0 calc(var(--pad) * -1) 10px;
  }
  .reel {
    height: calc(var(--item) + var(--peek) * 2);
    overflow-y: auto;
    padding-block: var(--peek);
    scroll-snap-type: y mandatory;
    scrollbar-width: none;
    /* The neighbours fade into the panel above and below. */
    mask-image: linear-gradient(transparent, #000 var(--peek), #000 calc(100% - var(--peek)), transparent);
    transition: height 0.32s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .expanded .reel {
    height: min(calc(100vh - 260px), calc(var(--item) * 8 + var(--peek) * 2));
    scroll-snap-type: none;
    padding-block: 12px;
    mask-image: linear-gradient(transparent, #000 16px, #000 calc(100% - 16px), transparent);
  }
  .item {
    position: relative;
    display: grid;
    grid-template-columns: 140px 1fr;
    align-items: center;
    column-gap: 14px;
    width: 100%;
    height: var(--item);
    padding: 0 var(--pad);
    text-align: left;
    scroll-snap-align: center;
  }
  /* The canister on its side: rotated a quarter turn so its label reads left to right. */
  .lie {
    position: relative;
    display: grid;
    place-items: center;
    width: 140px;
    height: 102px;
  }
  .lie :global(.can) {
    position: absolute;
    transform: rotate(-90deg);
    filter: brightness(0.62);
    transition: filter 0.2s ease-out;
  }
  .item:hover .lie :global(.can),
  .item.on .lie :global(.can) {
    filter: none;
  }
  .cap {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--muted);
    transition: color 0.2s ease-out;
  }
  .item:hover .cap,
  .item.on .cap {
    color: var(--ink);
  }
  .name {
    font-size: 14px;
    font-weight: 500;
  }
  .iso {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .item.on .iso {
    color: var(--accent);
  }
  .toggle {
    position: absolute;
    top: 4px;
    right: var(--pad);
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    color: var(--muted);
    background: rgb(0 0 0 / 0.6);
  }
  .toggle:hover {
    color: var(--ink);
    background: var(--raised);
  }
</style>
